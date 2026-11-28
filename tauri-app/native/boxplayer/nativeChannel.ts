/** Bounded internal reverse RPC over the same pipe as task DTOs. Replies are
 * consumed independently of task execution, so a task can await a native port
 * without preventing stdin from receiving that port's answer. */
export function createNativeChannel(write:(frame:unknown)=>void,timeoutMs=120_000){
 let next=0
 const pending=new Map<number,{resolve:(value:any)=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}>()
 const call=(method:string,args:Record<string,unknown>):Promise<any>=>new Promise((resolve,reject)=>{
  if(pending.size>=32){reject(new Error('原生获取请求过多'));return}
  const id=++next
  const timer=setTimeout(()=>{pending.delete(id);reject(new Error('原生获取请求超时'))},timeoutMs)
  pending.set(id,{resolve,reject,timer})
  try{write({type:'native',id,method,args})}catch{clearTimeout(timer);pending.delete(id);reject(new Error('原生获取连接已断开'))}
 })
 return {call,receive(frame:any){if(frame?.type!=='nativeReply')return false;const item=pending.get(frame.id);if(item){pending.delete(frame.id);clearTimeout(item.timer);frame.error?item.reject(new Error('原生账号或网络请求失败')):item.resolve(frame.result)}return true},close(){for(const item of pending.values()){clearTimeout(item.timer);item.reject(new Error('原生获取连接已断开'))}pending.clear()}}
}
