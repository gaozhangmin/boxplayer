/** Download history presentation boundary. No transfer engine or record database here. */
import { transferReadMessage, transferReadOK, type TransferReadState } from './transferReadState'
import {stillMatchesRemovalPlan,type CompletedRemovalPlan} from './completedRemovalPlan'
import {asAppError} from '@/platform/native'
import {inject,provide,type InjectionKey} from 'vue'
import type useOriginalDownedStore from './electron/down/DownedStore'
import type {IStateDownFile} from './electron/down/downloadTaskModels'
import {message} from './ports'
import {t} from '@/features/files/electron/i18n'
import {createTaskKeyboard,createTaskMouse} from './taskPorts'
export type {KeyboardState,MouseState} from './ports'
export interface DownedTaskController {
 read(fresh?:boolean):Promise<{rows:IStateDownFile[];count:number}>
 remove(id:string,removeFiles:boolean):Promise<boolean>
 open(id:string,directory:boolean):Promise<boolean>
}
export interface DownedTaskPane {feedback?:TransferReadState;store:ReturnType<typeof useOriginalDownedStore>;height:number;controller?:DownedTaskController;check():void;accounts:Array<{user_id:string;nick_name?:string;user_name?:string;name?:string}>;keyboard:ReturnType<typeof createTaskKeyboard>;mouse:ReturnType<typeof createTaskMouse>}
const key:InjectionKey<DownedTaskPane>=Symbol('downed-task-pane')
export const provideDownedTaskPane=(pane:DownedTaskPane)=>provide(key,pane)
export function useDownedTaskPane(){const pane=inject(key);if(!pane)throw Error('下载记录页面已关闭');return pane}
export const useKeyboardStore=()=>useDownedTaskPane().keyboard
export const useMouseStore=()=>useDownedTaskPane().mouse
export const useAppStore=()=>({appTab:'down',GetAppTabMenu:'DownedRight'})
export const useWinStore=()=>{const pane=useDownedTaskPane();return {get GetListHeight(){return `${pane.height}px`},get GetListHeightNumber(){return pane.height}}}
export const useDownedStore=()=>useDownedTaskPane().store
const controllers=new WeakMap<DownedTaskPane,ReturnType<typeof makeDownedDAL>>()
export function createDownedDAL(pane:DownedTaskPane){let value=controllers.get(pane);if(!value){value=makeDownedDAL(pane);controllers.set(pane,value)}return value}
function makeDownedDAL(pane:DownedTaskPane){
 let generation=0,busy=false
 function report(error:unknown){try{pane.check();message.error(error instanceof Error?error.message:'下载记录操作失败')}catch{}}
 async function read(fresh=false){const current=++generation
  try{pane.check();if(pane.feedback)pane.feedback.pending=true;pane.store.ListLoading=!pane.feedback?.hasRead
   const snapshot=pane.controller?await pane.controller.read(fresh):{rows:[],count:0};pane.check();if(current!==generation)return false
   if(!Array.isArray(snapshot.rows)||!Number.isSafeInteger(snapshot.count)||snapshot.count<snapshot.rows.length)throw Error('下载记录列表响应无效')
   const ids=new Set<string>()
   for(const row of snapshot.rows){if(typeof row.DownID!=='string'||!row.DownID||ids.has(row.DownID)||!row.Info||typeof row.Info.name!=='string'||!Number.isFinite(row.Info.size)||row.Info.size<0||!row.Down||row.Down.IsCompleted!==true)throw Error('已下载记录标识或完成状态无效');ids.add(row.DownID)}
   pane.store.aLoadListData(snapshot.rows,snapshot.count);transferReadOK(pane.feedback);return true
  }catch(error){try{pane.check();if(current===generation){if(pane.feedback)pane.feedback.problem=transferReadMessage(error);else report(error)}}catch{}return false}
  finally{try{pane.check();if(current===generation){pane.store.ListLoading=false;if(pane.feedback)pane.feedback.pending=false}}catch{}}
 }
 function requested(ids:string[]){if(new Set(ids).size!==ids.length)throw Error('重复的下载记录');const rows=ids.map(id=>pane.store.ListDataRaw.find(row=>row.DownID===id));if(rows.some(row=>!row))throw Error('下载记录已变化');return rows as IStateDownFile[]}
 async function remove(ids:string[],removeFiles:boolean,plan?:CompletedRemovalPlan){
  if(busy||pane.feedback?.problem||!ids.length)return false;busy=true
  try{pane.check();if(!pane.controller){message.warning('传输服务尚未启用，未修改任务');return false}
   if(pane.feedback)pane.feedback.notice=''
   if(plan){
    // An outstanding modal may span a completed download, a changed path, or a lost read.
    // Never expand the mutation to the newly visible set without a new confirmation.
    if(!await read(true)){if(pane.feedback)pane.feedback.notice=t('transfer.removalUnchecked');return false}
    pane.check()
    if(!stillMatchesRemovalPlan(pane.store,ids,plan)){
     const notice=t('transfer.removalChanged')
     if(pane.feedback)pane.feedback.notice=notice;else message.warning(notice)
     return false
    }
   }
   const rows=requested(ids)
   let removed=0,fileChanged=false,detail=''
   for(const row of rows){pane.check();try{
    if(removeFiles&&(row.Info.offlineProvider||row.Info.ariaRemote||row.Info.isDir))throw Error('远程任务或文件夹请在文件管理器中删除，记录已保留')
    const accepted=(await pane.controller.remove(row.DownID,removeFiles))===true;pane.check();if(accepted)removed++
   }catch(error){pane.check();const partial=asAppError(error).code==='TRANSFER_FILE_REMOVED_RECORD_UNKNOWN';fileChanged ||= partial;if(partial||!detail)detail=transferReadMessage(error);if(!pane.feedback)report(error)}}
   if(pane.feedback && removed < rows.length) pane.feedback.notice=t('transfer.removalResult',{done:removed,rest:rows.length-removed,detail})
   if(removed||fileChanged){const refreshed=await read(true);if(!refreshed&&pane.feedback?.problem)pane.feedback.confirmedRefresh=removed===rows.length}
   return removed===rows.length
  }catch(error){report(error);return false}finally{busy=false}
 }
 async function open(ids:string[],directory:boolean){
  if(busy||pane.feedback?.problem||!ids.length)return false;busy=true
  try{pane.check();const rows=requested(ids);if(!pane.controller){message.warning('传输服务尚未启用，未修改任务');return false}
   if(rows.length>10)message.info(t('transfer.openFirstTenOnly'))
   let accepted=false
   for(const row of rows.slice(0,10)){pane.check();if(row.Info.offlineProvider)continue;if(row.Info.ariaRemote){message.error(t('transfer.remoteDownloadUnsupported'));continue}
    accepted=((await pane.controller.open(row.DownID,directory))===true)||accepted;pane.check()}
   return accepted
  }catch(error){report(error);return false}finally{busy=false}
 }
 return {read,remove,open,invalidate(){++generation}}
}
