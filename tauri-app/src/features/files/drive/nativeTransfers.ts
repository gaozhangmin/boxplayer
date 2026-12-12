/** Native process owns task lifetimes; these adapters only project the original task DTOs. */
import type {UploadTaskController} from './taskPorts'
import type {UploadedTaskController} from './uploadedTaskPorts'
import type {IStateUploadTask} from './electron/down/uploadTaskModels'
import type {IUploadingModel} from './electron/down/UploadingStore'
import {baiduDirectoryLocation} from './baiduMetadata'
import {json} from '@/features/sources/transport'
import {inject,provide,type InjectionKey} from 'vue'
import {nativeCall} from '@/platform/native'
import type {IStateDownFile} from './electron/down/downloadTaskModels'
import type {DownloadingTaskController} from './downloadingTaskPorts'
import type {DownedTaskController} from './downedTaskPorts'
import {driver} from '@/features/sources/drivers'
import type {SourceEntry} from '@/features/sources/contracts'
import {chooseTransferPaths,type TransferEntryExecutor} from './transferEntry'
import {useFileSourcesStore} from '@/stores/fileSources'
export interface DownloadRecord{isDirectory?:boolean;id:string;accountId:string;sourceId:string;fileId:string;destination:string;size:number;offset:number;etag?:string;actualSha256?:string;status:'queued'|'running'|'paused'|'failed'|'committing'|'completed'|'cancelled';errorCode?:string}
export interface TransferConfig{schemaVersion:1;revision:number;downFileMax:number;downThreadMax:number;downGlobalSpeed:number;downTaskSpeed:number;uploadFileMax:number;uploadGlobalSpeed:number;uploadTaskSpeed:number;notify:boolean;preventSleep:boolean;shutdownWhenFinished:boolean}
export interface UploadRecord{id:string;taskId:number;groupId:number;accountId:string;providerId:string;parentId:string;parentJob?:string;source:string;name:string;size:number;mtime:number;isDirectory:boolean;status:DownloadRecord['status'];offset:number;fileId:string;rapid:boolean;errorCode?:string}
export interface TransferSnapshot{uploads:UploadRecord[];sequence:number;downloads:DownloadRecord[];config:TransferConfig;shutdownAt?:number|null}
let pendingSnapshot:Promise<TransferSnapshot>|undefined
let lastSnapshot:TransferSnapshot|undefined
export function snapshot(){
 if(!pendingSnapshot){
  const previous=lastSnapshot
  const request=(previous?nativeCall<TransferSnapshot|null>('transfer_snapshot_if_changed',{sequence:previous.sequence,revision:previous.config?.revision??0,shutdownAt:previous.shutdownAt??null}):nativeCall<TransferSnapshot>('transfer_snapshot')).then(value=>{
   if(value){lastSnapshot=value;return value}
   if(previous)return previous
   throw Error('传输快照响应无效')
  })
  pendingSnapshot=request
  void request.finally(()=>{if(pendingSnapshot===request)pendingSnapshot=undefined}).catch(()=>{})
 }
 return pendingSnapshot
}
async function readTransferSnapshot(fresh?:boolean) {
 // Never project a sample which started before a confirmed mutation or page entry.
 if(fresh)await pendingSnapshot?.catch(()=>{})
 return snapshot()
}
const size=(bytes:number)=>bytes>=1073741824?(bytes/1073741824).toFixed(2)+' GB':bytes>=1048576?(bytes/1048576).toFixed(2)+' MB':bytes>=1024?(bytes/1024).toFixed(2)+' KB':bytes+' B'
type RateSample = { time: number; offset: number; speed: number }
const rates = new Map<string, RateSample>()
function measuredRate(id:string,offset:number,running:boolean,samples=rates){const now=performance.now(),previous=samples.get(id);if(!running){samples.delete(id);return 0}if(previous&&now-previous.time<200)return previous.speed;const speed=previous?Math.max(0,(offset-previous.offset)*1000/(now-previous.time)):0;if(samples.size>=10000)samples.clear();samples.set(id,{time:now,offset,speed});return speed}
function downloadInfo(task: DownloadRecord): IStateDownFile['Info'] {
 const name=task.destination.split(/[\\/]/).at(-1)??task.fileId
 return {GID:task.id,user_id:task.accountId,DownSavePath:task.destination.replace(/[/\\][^/\\]+$/,''),ariaRemote:false,file_id:task.fileId,drive_id:task.sourceId,name,size:task.size,sizestr:size(task.size),icon:task.isDirectory?'iconfile-folder':'iconfile-file',isDir:task.isDirectory===true,encType:'',sha1:'',crc64:'',localFilePath:task.destination}
}
const isRunningDownload = (task: DownloadRecord) => task.status === 'running' || task.status === 'committing'
function downloadProgress(task: DownloadRecord, speed: number): IStateDownFile['Down'] {
 const done=task.status==='completed',running=isRunningDownload(task),percent=done?100:task.size?Math.min(100,task.offset/task.size*100):0
 return {DownState:done?'已完成':task.status==='failed'?'下载失败':running?'下载中':task.status==='queued'?'等待中':'已暂停',DownTime:0,DownSize:task.offset,DownSpeed:speed,DownSpeedStr:running?size(Math.round(speed))+'/s':'',DownProcess:percent,IsStop:!running,IsDowning:running,IsCompleted:done,IsFailed:task.status==='failed',FailedCode:task.status==='failed'?1:0,FailedMessage:task.errorCode||'',AutoTry:0,DownUrl:''}
}
export function downloadRow(task: DownloadRecord): IStateDownFile {
 return { DownID: task.id, Info: downloadInfo(task), Down: downloadProgress(task, measuredRate('download:' + task.id, task.offset, isRunningDownload(task))) }
}

function createDownloadingController(): DownloadingTaskController {
 type Projection = { task: DownloadRecord; row: IStateDownFile }
 const samples = new Map<string, RateSample>()
 let previous = new Map<string, Projection>()
 let rows: IStateDownFile[] = []
 let lastDownloads: DownloadRecord[] | undefined
 let hasRunning = false

 return {
  async read(fresh) {
   // A read already in flight may have sampled the queue before a command or page entry.
   const { downloads } = await readTransferSnapshot(fresh)
   if (downloads === lastDownloads && !hasRunning) return rows
   const next = new Map<string, Projection>()
   const nextRows: IStateDownFile[] = []
   hasRunning = false
   for (const task of downloads) {
    if (task.status === 'completed' || task.status === 'cancelled') continue
    const prior = previous.get(task.id)
    const before = prior?.task
    const lastRow = prior?.row
    const running = isRunningDownload(task)
    hasRunning ||= running
    const speed = running || (before && isRunningDownload(before))
     ? measuredRate(task.id, task.offset, running, samples)
     : 0
    const sameInfo = before && before.destination === task.destination && before.fileId === task.fileId
     && before.sourceId === task.sourceId && before.accountId === task.accountId
     && before.size === task.size && before.isDirectory === task.isDirectory
    const sameProgress = before && before.size === task.size && before.offset === task.offset
     && before.status === task.status && before.errorCode === task.errorCode && lastRow?.Down.DownSpeed === speed
    const row = lastRow && sameInfo && sameProgress ? lastRow : {
     DownID: task.id,
     Info: lastRow && sameInfo ? lastRow.Info : downloadInfo(task),
     Down: lastRow && sameProgress ? lastRow.Down : downloadProgress(task, speed)
    }
    next.set(task.id, prior && prior.row === row ? prior : { task, row })
    nextRows.push(row)
   }
   for (const id of samples.keys()) {
    if (!next.has(id)) samples.delete(id)
   }
   previous = next
   lastDownloads = downloads
   if (nextRows.length !== rows.length || nextRows.some((row, i) => row !== rows[i])) rows = nextRows
   return rows
  },
  command: (command, ids, all) => nativeCall('transfer_command', { command, ids, all })
 }
}
export interface NativeTransferControllers{downloading:DownloadingTaskController;downed:DownedTaskController;uploading:UploadTaskController;uploaded:UploadedTaskController;accounts:Array<{user_id:string;name:string}>}
const key:InjectionKey<NativeTransferControllers>=Symbol('native-transfer-controllers')
export const provideNativeTransfers=(controllers:NativeTransferControllers)=>provide(key,controllers)
export const useNativeTransfers=()=>inject(key,undefined)
export function uploadGroups(jobs:UploadRecord[]){return [...new Set(jobs.map(job=>job.groupId))].map(group=>{const children=jobs.filter(job=>job.groupId===group),root=children.find(job=>job.taskId===group);if(!root)throw Error('上传任务分组已变化，请刷新任务列表');return{children,root,complete:children.every(job=>job.status==='completed')}})}
function uploadRow(job:UploadRecord,groupId:number,progress=job.size?job.offset/job.size*100:job.status==='completed'?100:0):IUploadingModel{const speed=measuredRate('upload:'+job.taskId,job.offset,job.status==='running');return{UploadID:job.taskId,TaskID:groupId,localFilePath:job.source,name:job.name,sizeStr:size(job.size),icon:job.isDirectory?'iconfile-folder':'iconfile-file',isDir:job.isDirectory,uploadState:job.status==='failed'?'error':job.status==='running'?'running':job.status==='completed'?'success':job.status==='queued'?'等待中':'已暂停',speedStr:job.status==='running'?size(Math.round(speed))+'/s':'',Progress:progress,ProgressStr:progress.toFixed(1)+'%',errorMessage:job.errorCode||''}}
function uploadedGroup(root:UploadRecord,children:UploadRecord[]):IStateUploadTask{return{TaskID:root.groupId,TaskName:root.name,TaskFileID:root.fileId,user_id:root.accountId,parent_file_id:root.parentId,drive_id:root.accountId,check_name_mode:'',isDir:root.isDirectory,encType:'',localFilePath:root.source,Children:children.map(job=>({TaskID:job.groupId,UploadID:job.taskId,partPath:job.name,name:job.name,size:job.size,sizeStr:size(job.size),mtime:job.mtime,isDir:job.isDirectory,IsRoot:job.taskId===root.groupId,uploaded_is_rapid:job.rapid,uploaded_file_id:job.fileId})),ChildTotalCount:children.length,ChildFinishCount:children.length,ChildTotalSize:children.reduce((sum,job)=>sum+job.size,0),ChildFinishSize:children.reduce((sum,job)=>sum+job.size,0)}}
export function createNativeTransferControllers():NativeTransferControllers{return{
 get accounts(){return useFileSourcesStore().accounts.map(account=>({user_id:account.id,name:account.name}))},
 uploading:{async read(taskId,fresh){const groups=uploadGroups((await readTransferSnapshot(fresh)).uploads??[]);if(taskId){const group=groups.find(group=>group.root.groupId===taskId);return{taskId,name:group?.root.name??'',rows:group?.children.map(job=>uploadRow(job,taskId))??[],count:group?.children.length??0}}const rows=groups.filter(group=>!group.complete).map(({root,children})=>{const total=children.reduce((sum,job)=>sum+job.size,0),offset=children.reduce((sum,job)=>sum+job.offset,0),state=children.some(job=>job.status==='failed')?'failed':children.some(job=>job.status==='running')?'running':children.some(job=>job.status==='queued')?'queued':'paused';return uploadRow({...root,size:total,offset,status:state},root.groupId)});return{taskId:0,name:'',rows,count:rows.length}},command:(command,taskId,ids,all)=>nativeCall('transfer_upload_command',{command,taskId,ids,all})},
 uploaded:{async read(fresh){const rows=uploadGroups((await readTransferSnapshot(fresh)).uploads??[]).filter(group=>group.complete).map(({root,children})=>uploadedGroup(root,children));return{rows,count:rows.length}},async clear(ids,all){const groups=all?uploadGroups((await snapshot()).uploads??[]).filter(group=>group.complete).map(group=>group.root.groupId):ids;return groups.length?nativeCall('transfer_upload_command',{command:'clear',taskId:0,ids:groups,all:false}):true},open:(taskId,target)=>nativeCall('transfer_upload_open',{taskId,target})},
 downloading:createDownloadingController(),
 downed:{async read(fresh){const rows=(await readTransferSnapshot(fresh)).downloads.filter(task=>task.status==='completed').map(downloadRow);return{rows,count:rows.length}},remove:(id,removeFiles)=>nativeCall('transfer_remove_completed',{id,removeFiles}),open:(id,directory)=>nativeCall('transfer_open',{id,directory})}
}}
export function createNativeTransferExecutor():TransferEntryExecutor{return{async submit(intent,check){
 check();const identity=JSON.stringify(intent.account),validate=()=>{check();const current=useFileSourcesStore().accounts.find(a=>a.id===intent.account.id);if(JSON.stringify(current)!==identity)throw Error('传输来源账号已变化')};validate()
 if(intent.kind==='upload'){
  if(!intent.paths?.length)return false
  let parent=intent.parent
  if(intent.account.providerId==='baidu')parent=await baiduDirectoryLocation(intent.account,parent)
  if(intent.account.providerId==='dropbox'&&parent&&!parent.startsWith('/')){const metadata=await json<{'.tag':string;path_display?:string;path_lower?:string}>(intent.account,'POST','https://api.dropboxapi.com/2/files/get_metadata',{path:parent});if(metadata['.tag']!=='folder')throw Error('上传目标不是文件夹');parent=metadata.path_display||metadata.path_lower||'';if(!parent.startsWith('/'))throw Error('无法读取 Dropbox 上传目录路径')}
  validate();const ids=await nativeCall<string[]>('transfer_upload_create',{accountId:intent.account.id,parent,paths:[...intent.paths],conflict:intent.conflict||'refuse'});if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'||!id))throw Error('上传任务创建回执无效');return true
 }
 let destination=intent.destination
 if(!destination||!await nativeCall<boolean>('transfer_destination_allowed',{path:destination})){const paths=await chooseTransferPaths('destination',validate);destination=paths[0]}
 validate();if(!destination)return false
 if(intent.zip){if(!['dropbox','box'].includes(intent.account.providerId)||!intent.files?.length)throw Error('此来源不支持打包下载');if(intent.account.providerId==='dropbox'&&(intent.files.length!==1||!intent.files[0]!.isDirectory))throw Error('Dropbox 打包下载请选择单个文件夹');const name=(intent.files.length===1?intent.files[0]!.name:'BoxPlayer')+'.zip';validate();const ids=await nativeCall<string[]>('transfer_zip_create',{accountId:intent.account.id,destination,spec:{name,items:intent.files.map(file=>({id:file.id,isDirectory:file.isDirectory}))}});if(!Array.isArray(ids)||ids.length!==1)throw Error('ZIP 下载任务回执无效');return true}
 const files:Array<{id:string;path:string[];size:number;isDirectory?:boolean}>=[],seen=new Set<string>()
 async function visit(entry:SourceEntry,path:string[],depth:number){
  validate();if(depth>100||files.length>=10000)throw Error('下载目录过深或文件超过一万项，请分批下载')
  if(seen.has(entry.id))throw Error('下载目录出现重复或循环引用，请分别选择文件夹');seen.add(entry.id)
  if(!entry.name||entry.name==='.'||entry.name==='..'||/[\\/\u0000-\u001f]/.test(entry.name))throw Error('下载文件名无效')
  const nextPath=[...path,entry.name]
  if(!entry.isDirectory){if(!Number.isSafeInteger(entry.size)||entry.size<0)throw Error('下载文件长度无效');files.push({id:entry.id,path:nextPath,size:entry.size});return}
  let found=false;let cursor:string|undefined;const cursors=new Set<string>()
  do{const page=await driver(intent.account).list(intent.account,entry.id,cursor);validate();for(const child of page.entries){found=true;await visit(child,nextPath,depth+1)}cursor=page.nextCursor;if(cursor){if(cursors.has(cursor))throw Error('下载目录分页重复');cursors.add(cursor)}}while(cursor)
  if(!found)files.push({id:entry.id,path:nextPath,size:0,isDirectory:true})
 }
 for(const selected of intent.files??[])await visit({...selected,isDirectory:selected.isDirectory,size:selected.size??0,playable:false},[],0)
 validate();if(!files.length)throw Error('所选目录没有可下载的文件')
 const ids=await nativeCall<string[]>('transfer_download_create',{input:{accountId:intent.account.id,destination,files}})
 if(!Array.isArray(ids)||ids.length!==files.length||ids.some(id=>typeof id!=='string'||!id))throw Error('下载任务创建回执不完整，请检查任务列表')
 return true
}}}
