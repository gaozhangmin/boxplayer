// Protocol slices ported from Electron src/{onedrive,dropbox,box,google,cloud123}.
// Account and transport dependencies are replaced; no Electron stores are imported.
import type { Account, SourceDriver, SourceEntry, ResolvedMedia } from './contracts'
import { resolveNativeMedia, json, playable } from './transport'
import {buildOneDriveChildrenPath,mapOneDriveItemToAliModel,type OneDriveItem} from '@/features/files/drive/electron/providers/oneDriveListModel'
import {mapDropboxFileToAliModel} from '@/features/files/drive/electron/providers/dropboxListModel'
import type {DropboxMetadata} from '@/features/files/drive/electron/providers/dropboxMetadata'
import {buildBoxChildrenPath,mapBoxItemToAliModel} from '@/features/files/drive/electron/providers/boxListModel'
import type {BoxItem} from '@/features/files/drive/electron/providers/boxMetadata'
import {buildGoogleFilesListPath,buildGoogleSharedDriveFilesListPath,buildGoogleSharedWithMeListPath,mapGoogleFileToAliModel} from '@/features/files/drive/electron/providers/googleListModel'
import type {GoogleDriveFile} from '@/features/files/drive/electron/providers/googleMetadata'
import type {IAliGetFileModel} from '@/features/files/drive/electron/aliapi/alimodels'
import {cloud123DirectoryEntry} from '@/features/files/drive/cloud123DirectoryModel'
import {cloud123Id} from '@/features/files/drive/cloud123FileTransport'
const seg=encodeURIComponent
function media(account:Account,fileId:string,url:string):ResolvedMedia {
 const u=new URL(url);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw new Error('提供商返回的媒体地址无效')
 return{schemaVersion:1,sourceId:account.id,accountId:account.id,fileId,url:u.href,headers:{}}
}
function entry(id:string,name:string,folder:boolean,size:number):SourceEntry{return{id,name,isDirectory:folder,size,playable:!folder&&playable(name)}}
function originalEntry(model:IAliGetFileModel):SourceEntry&{electronModel:IAliGetFileModel}{
 if(!model.file_id||!model.name||!Number.isSafeInteger(model.size)||model.size<0)throw Error('来源文件模型标识或大小无效')
 return {...entry(model.file_id,model.name,model.isDir,model.size),thumbnail:model.thumbnail,electronModel:model}
}
type GraphItem=OneDriveItem
const graph='https://graph.microsoft.com/v1.0'
export const onedrive:SourceDriver={
 async search(account,query,cursor,signal){
  const url=cursor||`${graph}/me/drive/search(q='${seg(query.replace(/'/g,"''"))}')?$expand=thumbnails`
  const parsed=new URL(url);if(parsed.origin!=='https://graph.microsoft.com'||!parsed.pathname.startsWith('/v1.0/'))throw Error('OneDrive 搜索分页地址无效')
  const data=await json<{value:GraphItem[];'@odata.nextLink'?:string}>(account,'GET',url,undefined,JSON.parse,{},signal)
  if(!Array.isArray(data.value)||data['@odata.nextLink']&&data['@odata.nextLink']===cursor)throw Error('OneDrive 搜索响应无效')
  return {entries:data.value.map(i=>originalEntry(mapOneDriveItemToAliModel(i,account.id,i.parentReference?.id||''))),nextCursor:data['@odata.nextLink']}
 },
 async list(account,parent,cursor,signal){
  const url=cursor||graph+buildOneDriveChildrenPath(parent,200)
  const parsed=new URL(url);if(parsed.origin!=='https://graph.microsoft.com'||!parsed.pathname.startsWith('/v1.0/'))throw new Error('OneDrive 分页地址无效')
  const data=await json<{value:GraphItem[];'@odata.nextLink'?:string}>(account,'GET',url,undefined,JSON.parse,{},signal)
  return{entries:data.value.map(i=>originalEntry(mapOneDriveItemToAliModel(i,account.id,parent))),nextCursor:data['@odata.nextLink']}
 },
 async resolve(account,item,signal){const data=await json<GraphItem>(account,'GET',`${graph}/me/drive/items/${seg(item.id)}`,undefined,JSON.parse,{},signal);return media(account,item.id,data['@microsoft.graph.downloadUrl']||data['@content.downloadUrl']||'')}
}
const dbx='https://api.dropboxapi.com/2'
export const dropbox:SourceDriver={
 async search(account,query,cursor,signal){
  const data=await json<{matches:{metadata?:DropboxMetadata|{metadata?:DropboxMetadata}}[];has_more?:boolean;cursor?:string}>(account,'POST',`${dbx}/files/${cursor?'search/continue_v2':'search_v2'}`,cursor?{cursor}:{query,options:{file_status:'active',filename_only:false,max_results:100}},JSON.parse,{},signal)
  if(!Array.isArray(data.matches)||data.has_more&&(!data.cursor||data.cursor===cursor))throw Error('Dropbox 搜索响应无效')
  const entries=data.matches.map(match=>{
   const outer=match.metadata;const item=outer&&'metadata'in outer?outer.metadata:outer as DropboxMetadata|undefined
   if(!item)throw Error('Dropbox 搜索项目无效')
   return item
  }).filter(item=>item['.tag']!=='deleted').map(item=>originalEntry(mapDropboxFileToAliModel(item,account.id,'')))
  return {entries,nextCursor:data.has_more?data.cursor:undefined}
 },
 async list(account,parent,cursor,signal){
  const data=await json<{entries:DropboxMetadata[];cursor:string;has_more:boolean}>(account,'POST',`${dbx}/files/list_folder${cursor?'/continue':''}`,cursor?{cursor}:{path:parent||'',limit:200,recursive:false,include_deleted:false},JSON.parse,{},signal)
  return{entries:data.entries.filter(i=>i['.tag']!=='deleted').map(i=>originalEntry(mapDropboxFileToAliModel(i,account.id,parent))),nextCursor:data.has_more?data.cursor:undefined}
 },
 async resolve(account,item,signal){const data=await json<{link:string}>(account,'POST',`${dbx}/files/get_temporary_link`,{path:item.id},JSON.parse,{},signal);return media(account,item.id,data.link)}
}
const boxApi='https://api.box.com/2.0'
export const box:SourceDriver={
 async list(account,parent,cursor,signal){
  const offset=Number(cursor||0);if(!Number.isSafeInteger(offset)||offset<0)throw new Error('Box 分页参数无效')
  const data=await json<{entries:BoxItem[];total_count:number;limit:number}>(account,'GET',boxApi+buildBoxChildrenPath(parent,200,offset),undefined,JSON.parse,{'x-rep-hints':'[jpg?dimensions=320x320]'},signal)
  return{entries:data.entries.map(i=>originalEntry(mapBoxItemToAliModel(i,account.id,parent))),nextCursor:offset+data.entries.length<data.total_count?String(offset+data.entries.length):undefined}
 },
 async resolve(account,item){return media(account,item.id,`${boxApi}/files/${seg(item.id)}/content`)}
}
const googleApi='https://www.googleapis.com/drive/v3'
// Scope shared-drive folder ancestry to exact account metadata, not a global file-id cache.
const googleSharedFolders=new Map<string,Map<string,string>>()
export const google:SourceDriver={
 async search(account,query,cursor,signal){
  const escaped=query.replace(/\\/g,'\\\\').replace(/'/g,"\\'")
  const params=new URLSearchParams({q:`fullText contains '${escaped}' and trashed = false`,pageSize:'100',fields:'nextPageToken,files(id,name,mimeType,size,parents,thumbnailLink,resourceKey,shortcutDetails)',spaces:'drive',supportsAllDrives:'true',includeItemsFromAllDrives:'true'})
  if(cursor)params.set('pageToken',cursor)
  const data=await json<{files:GoogleDriveFile[];nextPageToken?:string}>(account,'GET',googleApi+'/files?'+params,undefined,JSON.parse,{},signal)
  if(!Array.isArray(data.files)||data.nextPageToken&&data.nextPageToken===cursor)throw Error('Google 搜索响应无效')
  return {entries:data.files.map(item=>originalEntry(mapGoogleFileToAliModel(item,account.id,item.parents?.[0]||''))),nextCursor:data.nextPageToken}
 },
 async list(account,parent,cursor,signal){
  const owner=JSON.stringify(account);let folders=googleSharedFolders.get(owner)
  if(!folders){folders=new Map();googleSharedFolders.set(owner,folders)}
  if(parent==='google_shared_drives'){
   const params=new URLSearchParams({pageSize:'100',fields:'nextPageToken,drives(id,name)'})
   if(cursor)params.set('pageToken',cursor)
   const data=await json<{drives:{id:string;name:string}[];nextPageToken?:string}>(account,'GET',googleApi+'/drives?'+params,undefined,JSON.parse,{},signal)
   if(!Array.isArray(data.drives)||data.nextPageToken&&data.nextPageToken===cursor)throw Error('Google共享硬盘分页响应无效')
   const ids=new Set<string>()
   const entries=data.drives.map(d=>{if(typeof d.id!=='string'||!d.id||typeof d.name!=='string'||!d.name||ids.has(d.id))throw Error('Google共享硬盘身份无效');ids.add(d.id);folders!.set(d.id,d.id);return originalEntry(mapGoogleFileToAliModel({id:d.id,name:d.name,mimeType:'application/vnd.google-apps.folder'},account.id,parent))})
   return {entries,nextCursor:data.nextPageToken}
  }
  const shared=folders.get(parent)
  const path=parent==='google_shared'?buildGoogleSharedWithMeListPath(cursor||'',200):shared?buildGoogleSharedDriveFilesListPath(shared,parent,cursor||''):buildGoogleFilesListPath(parent,cursor||'',200)
  const data=await json<{files:GoogleDriveFile[];nextPageToken?:string}>(account,'GET',googleApi+path,undefined,JSON.parse,{},signal)
  if(!Array.isArray(data.files)||data.nextPageToken&&data.nextPageToken===cursor)throw Error('Google文件分页响应无效')
  if(shared)for(const file of data.files)folders.set(file.shortcutDetails?.targetId||file.id,shared)
  const entries=data.files.map(i=>originalEntry(mapGoogleFileToAliModel(i,account.id,parent)))
  if(parent==='google_shared'&&!cursor)entries.unshift(originalEntry(mapGoogleFileToAliModel({id:'google_shared_drives',name:'共享云端硬盘',mimeType:'application/vnd.google-apps.folder'},account.id,parent)))
  return{entries,nextCursor:data.nextPageToken}
 },
 async resolve(account,item){return media(account,item.id,`${googleApi}/files/${seg(item.id)}?alt=media&supportsAllDrives=true`)}
}
interface Cloud123Result<T>{code:number;message:string;data:T}
interface Cloud123TranscodeItem{url?:string;resolution?:string;height?:number;status?:number}
function unwrap123<T>(data:Cloud123Result<T>,stage:'目录列表'|'下载地址'|'转码播放地址'):T{
 if(data.code!==0){
  const reason=data.code===5113?'：123网盘自用下载流量不足，请检查 123 网盘流量配额':data.code===429?'：请求过于频繁，请稍后重试':''
  throw new Error(`123 ${stage}请求失败（${data.code}）${reason}`)
 }
 return data.data
}
function pick123DownloadUrl(data:{downloadUrl?:unknown;download_url?:unknown;url?:unknown}|undefined|null):string{
 for(const value of [data?.downloadUrl,data?.download_url,data?.url]){if(typeof value==='string'&&value.trim())return value.trim()}
 return ''
}
async function resolve123Transcode(account:Account,fileId:string,signal?:AbortSignal):Promise<ResolvedMedia|null>{
 const data=unwrap123(await json<Cloud123Result<{list?:Cloud123TranscodeItem[]}>>(account,'GET',`https://open-api.123pan.com/api/v1/video/transcode/list?fileId=${seg(fileId)}`,undefined,JSON.parse,{Platform:'open_platform'},signal),'转码播放地址')
 const rows=(Array.isArray(data?.list)?data.list:[]).map(row=>{
  if(!row||typeof row!=='object'||typeof row.url!=='string')return null
  if(typeof row.status==='number'&&row.status!==255)return null
  try{
   const resolved=media(account,fileId,row.url.trim())
   const height=typeof row.height==='number'&&Number.isFinite(row.height)?row.height:Number.parseInt(String(row.resolution||'').replace(/\D+/g,''),10)||0
   return {resolved,height}
  }catch{return null}
 }).filter((row):row is {resolved:ResolvedMedia;height:number}=>row!==null).sort((a,b)=>b.height-a.height)
 return rows[0]?.resolved??null
}
export const cloud123:SourceDriver={
 async list(account,parent,cursor,signal){
  const q=new URLSearchParams({parentFileId:cloud123Id(parent||'0',true),limit:'100',trashed:'0'});if(cursor)q.set('lastFileId',cloud123Id(cursor,true))
  const data=unwrap123(await json<Cloud123Result<{fileList:unknown[];lastFileId:number}>>(account,'GET',`https://open-api.123pan.com/api/v2/file/list?${q}`,undefined,JSON.parse,{Platform:'open_platform'},signal),'目录列表')
  const last=data?.lastFileId??-1
  if(!data||!Array.isArray(data.fileList)||!Number.isSafeInteger(last)||last< -1||last>=0&&String(last)===cursor||!data.fileList.length&&last>=0)throw Error('123 目录分页响应无效或游标重复')
  const entries=data.fileList.filter(row=>!row||typeof row!=='object'||!('trashed'in row)||row.trashed!==1).map(row=>cloud123DirectoryEntry(account,parent,row))
  if(new Set(entries.map(row=>row.id)).size!==entries.length)throw Error('123 目录返回重复文件')
  return{entries,nextCursor:last>=0?String(last):undefined}
 },
 async resolve(account,item,signal){
  let primaryError:unknown
  try{
   const data=unwrap123(await json<Cloud123Result<{downloadUrl?:string;download_url?:string;url?:string}>>(account,'GET',`https://open-api.123pan.com/api/v1/file/download_info?fileId=${seg(item.id)}`,undefined,JSON.parse,{Platform:'open_platform'},signal),'下载地址')
   const url=pick123DownloadUrl(data)
   if(url)return media(account,item.id,url)
   primaryError=new Error('123 网盘未返回下载地址')
  }catch(cause){
   if(signal?.aborted)throw cause
   primaryError=cause
  }
  try{
   const fallback=await resolve123Transcode(account,item.id,signal)
   if(fallback)return fallback
  }catch(fallbackCause){
   if(signal?.aborted)throw fallbackCause
  }
  throw primaryError
 }
}

export const drive115:SourceDriver={
 async search(account,query,cursor,signal){const {searchDrive115}=await import('@/features/files/drive/drive115Search');return searchDrive115(account,query,cursor,signal)},
 async list(account,parent,cursor,signal){const {listDrive115}=await import('@/features/files/drive/drive115Listing');return listDrive115(account,parent,cursor,signal)},
 async resolve(account,item,signal){return resolveNativeMedia<ResolvedMedia>('resolve_protected_media',{accountId:account.id,fileId:item.id},signal)}
}

export const quark:SourceDriver={
 async list(account,parent,cursor,signal){const {listQuark}=await import('@/features/files/drive/quarkListing');return listQuark(account,parent,cursor,signal)},
 async search(account,query,cursor,signal){const {searchQuark}=await import('@/features/files/drive/quarkListing');return searchQuark(account,query,cursor,signal)},
 async resolve(account,item,signal){return resolveNativeMedia<ResolvedMedia>('resolve_protected_media',{accountId:account.id,fileId:item.id},signal)}
}

export const baidu:SourceDriver={
 async list(account,parent,cursor){const {listBaidu}=await import('@/features/files/drive/baiduListing');return listBaidu(account,parent,cursor)},
 async search(account,query,cursor){const {searchBaidu}=await import('@/features/files/drive/baiduListing');return searchBaidu(account,query,cursor)},
 async resolve(account,item,signal){return resolveNativeMedia<ResolvedMedia>('resolve_protected_media',{accountId:account.id,fileId:item.id},signal)}
}
