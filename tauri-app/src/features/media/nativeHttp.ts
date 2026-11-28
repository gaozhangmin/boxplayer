import axios from 'axios'
import {nativeCall} from '@/platform/native'
export async function nativeFetch(input:RequestInfo|URL,init:RequestInit={}):Promise<Response>{
 const url=input instanceof Request?input.url:String(input);if(/^(\/[^/]|\.\/)/.test(url))return fetch(input,init);if(/^(mediafile:|http:\/\/mediafile\.localhost|blob:|data:|http:\/\/127\.0\.0\.1:)/.test(url))return fetch(input,init)
 const requestId=crypto.randomUUID();const signal=init.signal;const cancel=()=>void nativeCall('media_fetch_cancel',{requestId}).catch(()=>{})
 if(signal?.aborted)throw new DOMException('Cancelled','AbortError');signal?.addEventListener('abort',cancel,{once:true})
 try{const result=await nativeCall<{status:number;headers:Record<string,string>;body:string}>('media_fetch',{requestId,url,method:(init.method||'GET').toUpperCase(),headers:Object.fromEntries(new Headers(init.headers)),body:typeof init.body==='string'?init.body:null});if(signal?.aborted)throw new DOMException('Cancelled','AbortError');return new Response([204,205,304].includes(result.status)?null:Uint8Array.from(atob(result.body),c=>c.charCodeAt(0)),{status:result.status,headers:result.headers})}finally{signal?.removeEventListener('abort',cancel)}
}
const http=axios.create({adapter:async config=>{
 const controller=new AbortController(),abort=()=>controller.abort();config.signal?.addEventListener?.('abort',abort);if(config.signal?.aborted)controller.abort()
 const timeout=setTimeout(abort,config.timeout||45000)
 try{const target=new URL(config.url!,config.baseURL);if(config.params)for(const [key,value] of Object.entries(config.params))target.searchParams.set(key,String(value))
 const response=await nativeFetch(target,{method:config.method,headers:config.headers.toJSON() as Record<string,string>,body:config.data,signal:controller.signal})
 let data:unknown;if(config.responseType==='blob')data=await response.blob();else if(config.responseType==='arraybuffer')data=await response.arrayBuffer();else{const text=await response.text();data=text;if(config.responseType!=='text')try{data=JSON.parse(text)}catch{}}
 const result={data,status:response.status,statusText:response.statusText,headers:Object.fromEntries(response.headers),config};if(!response.ok)throw new axios.AxiosError(`HTTP ${response.status}`,undefined,config,undefined,result);return result
 }finally{clearTimeout(timeout);config.signal?.removeEventListener?.('abort',abort)}
}})
export default http
