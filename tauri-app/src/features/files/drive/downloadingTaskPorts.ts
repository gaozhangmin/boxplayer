/** Download-list presentation backed by the native transfer service. */
import { transferReadMessage, transferReadOK, type TransferReadState } from './transferReadState'
import {inject,provide,type InjectionKey} from 'vue'
import type useOriginalDowningStore from './electron/down/DowningStore'
import type {IStateDownFile} from './electron/down/downloadTaskModels'
import type {DownloadTaskCommand} from './downloadingActions'
import {message} from './ports'
import {createTaskKeyboard,createTaskMouse} from './taskPorts'
export type {KeyboardState,MouseState} from './ports'
export interface DownloadingTaskController {read(fresh?:boolean):Promise<IStateDownFile[]>;command(command:DownloadTaskCommand,ids:string[],all:boolean):Promise<boolean>}
export interface DownloadingTaskPane {feedback?:TransferReadState;store:ReturnType<typeof useOriginalDowningStore>;height:number;controller?:DownloadingTaskController;check():void;accounts:Array<{user_id:string;nick_name?:string;user_name?:string;name?:string}>;keyboard:ReturnType<typeof createTaskKeyboard>;mouse:ReturnType<typeof createTaskMouse>}
const key:InjectionKey<DownloadingTaskPane>=Symbol('downloading-task-pane')
export const provideDownloadingTaskPane=(pane:DownloadingTaskPane)=>provide(key,pane)
export function useDownloadingTaskPane(){const pane=inject(key);if(!pane)throw Error('下载任务页面已关闭');return pane}
export const useKeyboardStore=()=>useDownloadingTaskPane().keyboard
export const useMouseStore=()=>useDownloadingTaskPane().mouse
export const useAppStore=()=>({appTab:'down',GetAppTabMenu:'DowningRight'})
export const useWinStore=()=>{const pane=useDownloadingTaskPane();return {get GetListHeight(){return `${pane.height}px`},get GetListHeightNumber(){return pane.height}}}
export const useDowningStore=()=>useDownloadingTaskPane().store
const controllers=new WeakMap<DownloadingTaskPane,ReturnType<typeof makeDownloadingDAL>>()
export function createDownloadingDAL(pane:DownloadingTaskPane){let value=controllers.get(pane);if(!value){value=makeDownloadingDAL(pane);controllers.set(pane,value)}return value}
function makeDownloadingDAL(pane:DownloadingTaskPane){
 let generation=0,busy=false
 let lastRows:IStateDownFile[]|undefined
 function report(error:unknown){try{pane.check();message.error(error instanceof Error?error.message:'下载任务操作失败')}catch{}}
 async function readCurrent(fresh:boolean){const current=++generation
  try{pane.check();if(pane.feedback)pane.feedback.pending=true;pane.store.ListLoading=lastRows===undefined;const rows=pane.controller?await pane.controller.read(fresh):[];pane.check();if(current!==generation)return false
   if(lastRows!==undefined&&rows===lastRows){transferReadOK(pane.feedback);return true}
   if(!Array.isArray(rows))throw Error('下载任务列表响应无效')
   const ids=new Set<string>()
   for(const row of rows){if(typeof row.DownID!=='string'||!row.DownID||ids.has(row.DownID)||!row.Info||typeof row.Info.name!=='string'||!Number.isFinite(row.Info.size)||row.Info.size<0||row.Info.ariaRemote||row.Info.offlineProvider||row.Info.sourceType||!row.Down||row.Down.IsCompleted!==false||!Number.isFinite(row.Down.DownProcess)||row.Down.DownProcess<0||row.Down.DownProcess>100)throw Error('下载任务标识、类型或进度无效');ids.add(row.DownID)}
   pane.store.aLoadListData(rows);lastRows=rows;transferReadOK(pane.feedback);return true
  }catch(error){try{pane.check();if(current===generation){if(pane.feedback)pane.feedback.problem=transferReadMessage(error);else report(error)}}catch{}return false}
  finally{try{pane.check();if(current===generation){pane.store.ListLoading=false;if(pane.feedback)pane.feedback.pending=false}}catch{}}
 }
 async function command(command:DownloadTaskCommand,ids:string[],all:boolean){
  if(busy||pane.feedback?.problem)return false;busy=true
  try{pane.check();if(!pane.controller){message.warning('传输服务尚未启用，未修改任务');return false}
   if(!['start','pause','remove','prioritize'].includes(command)||new Set(ids).size!==ids.length||all&&ids.length||!all&&(!ids.length||ids.some(id=>!pane.store.ListDataRaw.some(row=>row.DownID===id))))return false
   if(!pane.store.ListDataRaw.length)return false
   ++generation
   pane.store.ListLoading=false
   const accepted=(await pane.controller.command(command,[...ids],all))===true;pane.check();if(!accepted)return false
   const refreshed=await readCurrent(true)
   if(!refreshed&&pane.feedback?.problem)pane.feedback.confirmedRefresh=true
   return accepted
  }catch(error){report(error);return false}finally{busy=false}
 }
 return {
  read: (fresh = false) => busy ? Promise.resolve(false) : readCurrent(fresh),
  invalidate() { ++generation },
  command
 }
}
