import type {AcquisitionMetadata} from '@/features/library/acquisitionMetadata'
import {listen} from '@tauri-apps/api/event'
import {nativeCall} from '@/platform/native'
import {toast} from 'vue-sonner'
import {listAcquisitionRuns} from './client'
import {createLandingScanner,type Landing} from './landingScan'
export async function startLandingScan(catalog:{scanning:boolean;scanFolder(sourceId:string,path:string,metadata?:AcquisitionMetadata):Promise<boolean|undefined>}){
 const scanner=createLandingScanner({
  list:()=>listAcquisitionRuns(100),resolve:id=>nativeCall<Landing>('boxplayer_request',{method:'resolveLanding',args:{id}}),
  handled:key=>nativeCall<boolean>('intelligence_value',{key:'ai_acquisition_scan:'+key,operation:'get',data:null}).then(value=>value===true),
  acknowledge:key=>nativeCall<void>('intelligence_value',{key:'ai_acquisition_scan:'+key,operation:'put',data:true}),
  scan:(sourceId,path,metadata)=>catalog.scanFolder(sourceId,path,metadata),busy:()=>catalog.scanning,
  failed:()=>toast.error('媒体获取完成后的入库扫描暂未成功，将自动重试；请检查目标账号和来源状态')
 })
 const stop=await listen('boxplayer:changed',()=>void scanner.tick());const timer=setInterval(()=>void scanner.tick(),10000);void scanner.tick()
 return ()=>{scanner.stop();clearInterval(timer);stop()}
}
