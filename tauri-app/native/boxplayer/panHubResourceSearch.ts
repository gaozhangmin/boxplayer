import {searchPanHubStream} from '../../src/features/media/electron/utils/panHubSearch'
type Request=(input:{url:string;method:string;headers?:Record<string,string>;body?:string})=>Promise<{ok:boolean;status:number;data:unknown}>
/** Preserve the retained workflow's ResourceProvider DTO while sharing the same
 * aggregate search/parser as the visible Agent. No drive credentials here. */
export async function searchPanHubForWorkflow(baseURL:string,keyword:string,request:Request){
 const result=await searchPanHubStream({apiBase:baseURL.replace(/\/+$/,'')+'/api',keyword,fetchImpl:(async(input,init)=>{
  const reply=await request({url:String(input),method:init?.method||'POST',headers:{'Content-Type':'application/json'},body:String(init?.body||'')})
  if(typeof reply.data!=='string')throw Error('PanHub流式响应格式无效')
  return new Response(reply.data,{status:reply.status})
 }) as typeof fetch})
 return {code:0,data:{total:result.total,results:Object.entries(result.merged).flatMap(([type,links])=>links.map(link=>({title:link.note,channel:link.source||'',links:[{type,url:link.url,password:link.password,datetime:link.datetime}]})))}}
}
