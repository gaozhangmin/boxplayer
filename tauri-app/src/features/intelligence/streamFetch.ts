import {Channel} from '@tauri-apps/api/core'
import {nativeCall} from '@/platform/native'
type Event={type:'head';status:number;headers:Record<string,string>}|{type:'chunk';data:number[]}|{type:'end'}
/** A real ReadableStream; headers resolve before the first token, abort owns cleanup. */
export async function intelligenceFetch(input:RequestInfo|URL,init:RequestInit={}):Promise<Response>{
 const request=input instanceof Request?input:undefined
 const signal=init.signal??request?.signal
 if(signal?.aborted)throw new DOMException('Cancelled','AbortError')
 const requestId=crypto.randomUUID();let controller:ReadableStreamDefaultController<Uint8Array>,settled=false,finished=false
 let resolve!:(value:Response)=>void,reject!:(error:unknown)=>void
 const response=new Promise<Response>((ok,no)=>{resolve=ok;reject=no})
 const cancel=()=>{if(finished)return;finished=true;void nativeCall('intelligence_fetch_cancel',{requestId}).catch(()=>{});const error=new DOMException('Cancelled','AbortError');if(settled)controller.error(error);else reject(error);signal?.removeEventListener('abort',cancel)}
 const stream=new ReadableStream<Uint8Array>({start(value){controller=value},cancel})
 const channel=new Channel<Event>()
 channel.onmessage=event=>{if(finished)return;if(event.type==='head'){settled=true;resolve(new Response([204,205,304].includes(event.status)?null:stream,{status:event.status,headers:event.headers}))}else if(event.type==='chunk')controller.enqueue(Uint8Array.from(event.data));else{finished=true;controller.close();signal?.removeEventListener('abort',cancel)}}
 signal?.addEventListener('abort',cancel,{once:true})
 const headers=new Headers(request?.headers);new Headers(init.headers).forEach((value,key)=>headers.set(key,value))
 const body=init.body??(request&&request.method!=='GET'?await request.clone().text():undefined)
 if(body!=null&&typeof body!=='string'){signal?.removeEventListener('abort',cancel);throw Error('AI请求正文必须是文本')}
 if(signal?.aborted){cancel();return response}
 void nativeCall('intelligence_fetch',{requestId,url:request?.url??String(input),method:(init.method??request?.method??'GET').toUpperCase(),headers:Object.fromEntries(headers),body:body??null,onEvent:channel}).catch(error=>{if(finished)return;finished=true;signal?.removeEventListener('abort',cancel);if(settled)controller.error(error);else reject(error)})
 return response
}
