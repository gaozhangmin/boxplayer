import type {AcquisitionMetadata} from '@/features/library/acquisitionMetadata'
import type {MediaAcquisitionRunView} from './client'
export interface Landing{runId:string;sourceId:string;platform:string;driveId:string;folderId:string;finishedAt:number;metadata?:AcquisitionMetadata}
interface Ports{
 list():Promise<MediaAcquisitionRunView[]>;resolve(id:string):Promise<Landing>;handled(key:string):Promise<boolean>;acknowledge(key:string):Promise<void>
 scan(sourceId:string,root:string,metadata?:AcquisitionMetadata):Promise<boolean|undefined>;busy():boolean;failed(error:unknown):void;now?:()=>number
}
export function landingRoot(landing:Landing){
 if(!landing.sourceId||typeof landing.folderId!=='string')throw Error('媒体获取入库位置无效')
 if(['aliyun','ali','alipan','alipan-open'].includes(landing.platform)){if(!landing.driveId||!landing.folderId)throw Error('阿里云盘入库位置无效');return JSON.stringify({driveId:landing.driveId,fileId:landing.folderId})}
 if(!['115','drive115','cloud123','pikpak','quark','guangya'].includes(landing.platform))throw Error('此来源不支持媒体获取入库')
 return landing.folderId
}
/** Same completion -> target-folder scan flow as Electron's bridge, with durable
 * acknowledgements only after success. Failed scans remain retryable on restart. */
export function createLandingScanner(ports:Ports){
 let stopped=false,running=false;const retryAt=new Map<string,number>(),reported=new Set<string>();const now=ports.now||Date.now
 return {
  stop(){stopped=true},
  async tick(){
   if(stopped||running||ports.busy())return;running=true
   try{const runs=await ports.list();for(const run of runs){
    if(stopped||ports.busy())break
    if(!['completed','partial'].includes(run.status)||!run.finishedAt)continue
    const key=`${run.id}:${run.finishedAt}`;if((retryAt.get(key)||0)>now())continue
    try{
     if(await ports.handled(key))continue
     const target=await ports.resolve(run.id);if(stopped)break
     if(target.runId!==run.id||target.finishedAt!==run.finishedAt)throw Error('媒体获取任务已变化，请稍后重试')
     const root=landingRoot(target);const done=await ports.scan(target.sourceId,root,target.metadata)
     if(stopped)break;if(!done)throw Error('媒体获取入库扫描已取消')
     const current=await ports.resolve(run.id);if((['runId','sourceId','platform','driveId','folderId','finishedAt'] as const).some(key=>current[key]!==target[key])||JSON.stringify(current.metadata)!==JSON.stringify(target.metadata))throw Error('媒体获取目标已变化，未确认入库')
     if(stopped)break;await ports.acknowledge(key);retryAt.delete(key);reported.delete(key)
    }catch(error){retryAt.set(key,now()+60000);if(!reported.has(key)){reported.add(key);ports.failed(error)}}
   }}catch(error){ports.failed(error)}finally{running=false}
  }
 }
}
