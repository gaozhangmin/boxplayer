import {request,text} from '@/features/sources/transport'
import {asAppError} from '@/platform/native'
import {mutationAccount} from './providerTransport'
const OPEN_API_SEARCH_URL='https://openapi.alipan.com/adrive/v1.0/openFile/search'
const WEB_API_SEARCH_URL='https://api.aliyundrive.com/adrive/v3/file/search'
const OPEN_CURSOR_PREFIX='alipan-open-search:'
function errorCode(cause:unknown):string|undefined{
 if(cause&&typeof cause==='object'&&'code' in cause&&typeof (cause as {code?:unknown}).code==='string')return (cause as {code:string}).code
 return asAppError(cause).code
}
export interface IAliFileResp {m_user_id:string;m_drive_id:string;dirID:string;next_marker:string;items:Record<string,any>[];drives:Record<string,string>}
// A short synchronous invocation scope supplies only already-read provider drive IDs.
// The original method builds its query before its first await.
let binding:IAliFileResp|undefined
export function withSearchScope<T>(dir:IAliFileResp,run:()=>T){const previous=binding;binding=dir;try{return run()}finally{binding=previous}}
export function GetDriveID(user:string,alias:string){if(!binding||binding.m_user_id!==user)throw Error('搜索盘范围未绑定');return binding.drives[alias]||''}
async function postOpenSearch(account:ReturnType<typeof mutationAccount>,value:any):Promise<{code:number;body:any}>{
 const driveIds=Array.isArray(value?.drive_id_list)&&value.drive_id_list.length
  ?value.drive_id_list.filter((id:unknown):id is string=>typeof id==='string'&&Boolean(id))
  :typeof value?.drive_id==='string'&&value.drive_id?[value.drive_id]:[]
 if(!driveIds.length)throw Error('阿里搜索盘范围无效')
 let startIndex=0,marker=typeof value?.marker==='string'?value.marker:''
 if(driveIds.length>1&&marker.startsWith(OPEN_CURSOR_PREFIX)){
  let decoded:any;try{decoded=JSON.parse(marker.slice(OPEN_CURSOR_PREFIX.length))}catch{throw Error('阿里搜索游标无效')}
  if(!Number.isInteger(decoded?.index)||decoded.index<0||decoded.index>=driveIds.length||typeof decoded?.marker!=='string')throw Error('阿里搜索游标无效')
  startIndex=decoded.index;marker=decoded.marker
 }
 for(let index=startIndex;index<driveIds.length;index++){
  const openBody={drive_id:driveIds[index],marker,limit:value?.limit??100,query:value?.query??'',order_by:value?.order_by??'updated_at DESC'}
  const response=await request(account,'POST',OPEN_API_SEARCH_URL,JSON.stringify(openBody),{'Content-Type':'application/json'})
  const body=JSON.parse(text(response))
  if(response.status!==200||body?.code)return {code:response.status,body}
  const items=Array.isArray(body?.items)?body.items:[],next=typeof body?.next_marker==='string'?body.next_marker:''
  if(driveIds.length===1)return {code:response.status,body:{...body,items,next_marker:next}}
  if(next)return {code:200,body:{items,next_marker:OPEN_CURSOR_PREFIX+JSON.stringify({index,marker:next})}}
  if(index+1<driveIds.length){
   if(items.length>0)return {code:200,body:{items,next_marker:OPEN_CURSOR_PREFIX+JSON.stringify({index:index+1,marker:''})}}
   marker=''
   continue
  }
  return {code:200,body:{items,next_marker:''}}
 }
 return {code:200,body:{items:[],next_marker:''}}
}
export const AliSearchHttp={async Post(path:string,value:any,user:string,_share:string){
 const account=mutationAccount(user,'aliyun')
 if(!['adrive/v3/file/search','adrive/v1.0/openFile/search'].includes(path))throw Error('搜索请求路径无效')
 if(path==='adrive/v1.0/openFile/search')return postOpenSearch(account,value)
 try{
  const response=await request(account,'POST',WEB_API_SEARCH_URL,JSON.stringify(value),{'Content-Type':'application/json'})
  return {code:response.status,body:JSON.parse(text(response))}
 }catch(webError){
  if(errorCode(webError)!=='ALIYUN_WEB')throw webError
  try{return await postOpenSearch(account,value)}catch(openError){
   if(['ALIYUN_OPEN_AUTH','ACCOUNT_ORIGIN'].includes(errorCode(openError)||''))throw webError
   throw openError
  }
 }
}}
export const AliDirFileList={_FileListOnePage(_by:string,_direction:string,dir:IAliFileResp,response:{code:number;body:any},_page:number){
 const data=response.body,allowed=new Set(Object.values(dir.drives)),seen=new Set<string>()
 if(response.code!==200||data?.code||!Array.isArray(data?.items)||data.next_marker!==undefined&&typeof data.next_marker!=='string')throw Error('阿里搜索回执无效')
 for(const row of data.items){const key=JSON.stringify([row?.drive_id,row?.file_id]);if(!allowed.has(row?.drive_id)||typeof row?.file_id!=='string'||!row.file_id||seen.has(key)||typeof row.name!=='string'||!row.name||typeof row.parent_file_id!=='string'||!row.parent_file_id||!['file','folder'].includes(row.type))throw Error('阿里搜索项目身份无效');seen.add(key)}
 if(data.next_marker&&data.next_marker===dir.next_marker)throw Error('阿里搜索游标重复')
 dir.items=data.items;dir.next_marker=data.next_marker||'';return true
}}
