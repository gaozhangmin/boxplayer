import {createQuarkImportWriterCore} from './quarkImportWriterCore'
import {getDrivePane} from './ports'
import type {createShareImportSession} from './importShareSession'
import {apiQuarkSaveShareFilesBatch,pollQuarkTask} from './electron/providers/quarkImport'
import {createRemoteFolder} from './folderMutations'
import {quarkId} from './quarkFileTransport'
export function createQuarkImportWriter(reading:ReturnType<typeof createShareImportSession>){
 const pane=getDrivePane(),source=pane.sourceId,owned=new Set<string>(),created=new Map<string,string>()
 function target(user:string,drive:string,parent:string){reading.check();reading.quarkScope().check();if(user!==source||drive!==source||pane.account?.providerId!=='quark')throw Error('转存目标账号或通道不匹配');const location=quarkId(parent,true),file=pane.file?.(parent);if(location!=='0'&&!file?.isDir&&!owned.has(parent))throw Error('请选择已读取的目标文件夹');return location}
 return {
  ...createQuarkImportWriterCore({check:reading.check,selection:reading.selection,target,scope:reading.quarkScope,submit:apiQuarkSaveShareFilesBatch,poll:pollQuarkTask}),
  async createFolder(user:string,drive:string,parent:string,name:string){
   target(user,drive,parent);const key=JSON.stringify([parent,name]);if(created.has(key))return {file_id:created.get(key),error:''}
   const result=await createRemoteFolder(pane.account!,parent,name,()=>{try{reading.check();reading.quarkScope().check();return true}catch{return false}});reading.check();if(!result.file_id)throw Error('新建转存文件夹缺少标识');owned.add(result.file_id);created.set(key,result.file_id);return result
  }
 }
}
