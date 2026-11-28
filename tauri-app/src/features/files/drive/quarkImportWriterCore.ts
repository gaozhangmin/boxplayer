/** Shared Quark import state machine. No pane, provider secrets, Vue or native imports. */
export interface QuarkWriterPort {
 check():void
 selection(id:string,token:string,ids:string[]):void
 target(user:string,drive:string,parent:string):string
 scope():{id:string;beginSave():void;receipt():{submitted:boolean;task:string}}
 submit(id:string,token:string,scope:string,parent:string,ids:string[]):Promise<string>
 poll(scope:string,task:string):Promise<unknown>
}
export function createQuarkImportWriterCore(port:QuarkWriterPort){
 const done=new Set<string>(),fileKey=(id:string,parent:string,file:string)=>JSON.stringify([id,parent,file])
 const saves=new Map<string,{files:string[];result?:string;task?:string;pending?:Promise<string>;unknown?:boolean}>()
 return {
  async save(id:string,token:string,user:string,drive:string,parent:string,ids:string[]){
   port.selection(id,token,ids);if(!id.startsWith('quark:'))throw Error('分享与目标提供商不匹配');const destination=port.target(user,drive,parent)
   const todo=ids.filter(file=>!done.has(fileKey(id,destination,file)));if(!todo.length)return 'success'
   const keys=todo.map(file=>fileKey(id,destination,file)),key=JSON.stringify([id,destination,[...todo].sort()]);let state=saves.get(key)
   for(const [other,entry] of saves)if(other!==key&&(entry.pending||entry.files.some(file=>keys.includes(file))&&(entry.task||entry.unknown)))throw Error('所选文件已有在途或未知转存，请先核对原操作')
   if(state?.pending)return state.pending
   if(state?.result==='success')return state.result
   if(state?.unknown)throw Error('转存结果不确定，请检查目标文件夹；不会重复提交')
   if(!state){state={files:keys};saves.set(key,state)}
   const active=state,scope=port.scope()
   const pending=(async()=>{
    if(active.task){const result=await port.poll(scope.id,active.task);port.check();if(typeof result==='string')throw Error(result);active.result='success';keys.forEach(file=>done.add(file));return 'success'}
    scope.beginSave()
    try{const result=await port.submit(id,token,scope.id,destination,todo);port.check();if(result!=='success')throw Error(result);active.result='success';keys.forEach(file=>done.add(file));return result}
    catch(error){const receipt=scope.receipt();if(receipt.task)active.task=receipt.task;else if(receipt.submitted)active.unknown=true;throw error}
   })();active.pending=pending
   try{return await pending}finally{active.pending=undefined}
  }
 }
}
