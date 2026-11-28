import {knownAcquisitionError} from './publicErrors'
import {agentShareImport,ShareImportFailure} from './agentShareImportHost'
import * as views from './views'
import {createBoxPlayerRun,retryBoxPlayerRun,runBoxPlayerPatrol,resolveBoxPlayerLanding,submitBoxPlayerReplaceRequest,listBoxPlayerWorkMessages,listBoxPlayerRejectedResources,listBoxPlayerAgentMemories,deleteBoxPlayerAgentMemory,cleanBoxPlayerStaging,listBoxPlayerPlatformCapabilities} from './service'
import {executeDriveOperator,type DriveOpRequest} from './driveOperatorHost'
import {runtimeBound} from './runtimeBindings'

export const MAX_FRAME_BYTES=1024*1024
function object(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid request')
 return value as Record<string,unknown>
}
function id(value:unknown):string{
 if(typeof value!=='string'||!value||value.length>256)throw new Error('Invalid identity')
 return value
}
function limit(value:unknown,fallback:number,max:number):number{
 if(value===undefined)return fallback
 if(!Number.isSafeInteger(value)||Number(value)<1||Number(value)>max)throw new Error('Invalid limit')
 return Number(value)
}
/** Deliberately no arbitrary SQL, path, credentials, task creation, or provider API. */
export async function dispatch(method:string,input:unknown){
 const args=object(input??{})
 switch(method){
  case 'agentShareImport':return agentShareImport(args)
  case 'status':return {storageReady:true,engineReady:true,workerReady:runtimeBound(),reason:runtimeBound()?'':'原生执行端口尚未绑定'}
  case 'createRun':{
   const input=object(args.input)
   for(const key of ['targetUserId','targetDriveId','targetParentFileId','targetPlatform','title'])if(typeof input[key]!=='string'||!input[key]||String(input[key]).length>4096)throw new Error('Invalid acquisition target')
   if(!['movie','tv','anime'].includes(String(input.mediaType))||!Number.isSafeInteger(input.tmdbId)||Number(input.tmdbId)<1)throw new Error('Invalid acquisition media')
   return createBoxPlayerRun(input as any)
  }
  case 'retryRun':return retryBoxPlayerRun(id(args.id))
  case 'patrol':await runBoxPlayerPatrol();return null
  case 'listRuns':return views.listBoxPlayerRunViews(limit(args.limit,50,100))
  case 'getRun':return views.getBoxPlayerRunView(id(args.id))
  case 'resolveLanding':return resolveBoxPlayerLanding(id(args.id))
  case 'listStates':return views.listBoxPlayerStates()
  case 'listTracking':return views.listBoxPlayerTracking()
  case 'listNotifications':return views.listBoxPlayerNotifications(limit(args.limit,100,200))
  case 'cancelRun':return views.cancelBoxPlayerRun(id(args.id))
  case 'endTracking':return views.endBoxPlayerTracking(id(args.id))
  case 'clearCompletedRuns':return views.clearCompletedBoxPlayerRuns()
  case 'clearNotifications':return views.clearBoxPlayerNotifications()
  case 'markNotificationsRead':{
   if(args.ids!==undefined&&(!Array.isArray(args.ids)||args.ids.length>500))throw new Error('Invalid notification identities')
   return views.markBoxPlayerNotificationsRead((args.ids as unknown[]|undefined)?.map(id))
  }
  case 'submitReplaceRequest':{
   const body=typeof args.body==='string'?args.body.trim():''
   if(!body||body.length>2000)throw new Error('Invalid replace message')
   const titleKey=typeof args.titleKey==='string'&&args.titleKey.length<=256?args.titleKey:undefined
   const tmdbId=Number.isSafeInteger(args.tmdbId)&&Number(args.tmdbId)>0?Number(args.tmdbId):undefined
   const mediaType=args.mediaType==='movie'||args.mediaType==='tv'||args.mediaType==='anime'?args.mediaType:undefined
   const drive=typeof args.drive==='string'&&args.drive.length<=256?args.drive:undefined
   const episodeTags=Array.isArray(args.episodeTags)?args.episodeTags.filter((item):item is string=>typeof item==='string'&&item.length>0&&item.length<=64).slice(0,50):undefined
   return submitBoxPlayerReplaceRequest({titleKey,tmdbId,mediaType,drive,body,episodeTags})
  }
  case 'listWorkMessages':{
   const titleKey=typeof args.titleKey==='string'&&args.titleKey.length<=256?args.titleKey:undefined
   const drive=typeof args.drive==='string'&&args.drive.length<=256?args.drive:undefined
   return listBoxPlayerWorkMessages({titleKey,drive})
  }
  case 'listRejectedResources':{
   const titleKey=typeof args.titleKey==='string'&&args.titleKey.length<=256?args.titleKey:undefined
   return listBoxPlayerRejectedResources({titleKey})
  }
  case 'listAgentMemories':{
   const scope=args.scope==='title'||args.scope==='global'?args.scope:undefined
   const titleKey=typeof args.titleKey==='string'&&args.titleKey.length<=256?args.titleKey:undefined
   return listBoxPlayerAgentMemories({scope,titleKey})
  }
  case 'deleteAgentMemory':{
   const scope=args.scope==='title'||args.scope==='global'?args.scope:null
   if(!scope)throw new Error('Invalid memory scope')
   const name=id(args.name)
   const titleKey=typeof args.titleKey==='string'&&args.titleKey.length<=256?args.titleKey:null
   return deleteBoxPlayerAgentMemory({scope,titleKey,name})
  }
  case 'cleanStaging':{
   const targetId=typeof args.targetId==='string'&&args.targetId.length<=256?args.targetId:undefined
   return cleanBoxPlayerStaging({targetId})
  }
  case 'platformCapabilities':return listBoxPlayerPlatformCapabilities()
  case 'driveOp':{
   const opInput=object(args)
   return executeDriveOperator(opInput as unknown as DriveOpRequest)
  }
  default:throw new Error('Unsupported boxplayer operation')
 }
}
export async function request(frame:unknown){
 let requestId:unknown=null
 try{
  const data=object(frame);requestId=data.id
  if(!Number.isSafeInteger(requestId)||Number(requestId)<1)throw new Error('Invalid request identity')
  if(typeof data.method!=='string')throw new Error('Invalid operation')
  return {id:requestId,result:await dispatch(data.method,data.args)??null}
 }catch(error){
  // No provider/model secrets are handled in this phase. Keep unexpected engine
  // exceptions out of the renderer and process logs, preserving only known errors.
  const message=error instanceof Error?error.message:''
  const publicMessage=knownAcquisitionError(error)??(error instanceof ShareImportFailure?error.message:/^(Invalid |Unsupported boxplayer|任务已开始|该作品正在|找不到该作品|请填写换源|原生执行端口)/.test(message)?message:/暂不支持 AI 媒体获取/.test(message)?message:'媒体获取存储操作失败')
  return {id:Number.isSafeInteger(requestId)?requestId:null,error:{code:'BOXPLAYER_STORAGE',message:publicMessage,retryable:false}}
 }
}
