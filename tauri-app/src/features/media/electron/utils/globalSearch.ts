import {useFileSourcesStore} from '@/stores/fileSources'
import {driver} from '@/features/sources/drivers'
import {providers,type Account,type SourceEntry} from '@/features/sources/contracts'
import {json} from '@/features/sources/transport'
import {aliDirectoryEntry} from '@/features/files/drive/aliDirectoryModel'
export interface GlobalSearchResult{id:string;name:string;ext:string;size:number;isDir:boolean;file_id:string;parent_file_id:string;drive_id:string;user_id:string;source:'cloud'|'media_server';provider:string;providerName:string;userName:string;icon:string;mediaServerId?:string;itemType?:string;poster?:string;path?:string}
export interface GlobalSearchDriveTarget{userId:string;driveId:string}
export interface SearchSourceIssue { accountId:string; name:string; reason:'unsupported'|'failed' }
export class GlobalSearchError extends Error {
 constructor(readonly issues:SearchSourceIssue[],readonly results:GlobalSearchResult[]){super('部分来源搜索失败');this.name='GlobalSearchError'}
}
export interface SearchOptions{platforms?:string[];targets?:GlobalSearchDriveTarget[];includeMediaServers?:boolean;signal?:AbortSignal;onUpdate?:(items:GlobalSearchResult[])=>void}
const aborted=(signal?:AbortSignal)=>{if(signal?.aborted)throw new DOMException('Cancelled','AbortError')}
function result(account:Account,row:SourceEntry):GlobalSearchResult{const model=row.electronModel as Record<string,any>|undefined;const server=['jellyfin','emby','plex'].includes(account.providerId);return{id:JSON.stringify([account.id,row.id]),name:row.name,ext:row.name.split('.').at(-1)||'',size:row.size,isDir:row.isDirectory,file_id:row.id,parent_file_id:String(model?.parent_file_id||''),drive_id:account.id,user_id:account.id,source:server?'media_server':'cloud',provider:account.providerId,providerName:providers.find(([key])=>key===account.providerId)?.[1]||account.providerId,userName:account.name,icon:String(model?.icon||'iconfile-folder'),mediaServerId:server?account.id:undefined,itemType:row.serverType,poster:row.thumbnail}}
async function searchAccount(account:Account,keyword:string,opts:SearchOptions):Promise<GlobalSearchResult[]>{
 const protocol=driver(account);aborted(opts.signal)
 if(account.providerId==='aliyun'||account.providerId==='alipan-open'){
  const roots=await protocol.list(account,'',undefined,opts.signal);aborted(opts.signal);const allowed=opts.targets?.filter(t=>t.userId===account.id).map(t=>t.driveId)||[];const entries:GlobalSearchResult[]=[]
  for(const root of roots.entries){const location=JSON.parse(root.id) as {driveId:string};if(allowed.length&&!allowed.includes(location.driveId))continue
   const open=account.providerId==='alipan-open';let marker='';const seen=new Set<string>();do {const data=await json<{items:unknown[];code?:string;next_marker?:string}>(account,'POST',open?'https://openapi.alipan.com/adrive/v1.0/openFile/search':'https://api.aliyundrive.com/adrive/v3/file/search',{drive_id:location.driveId,query:'name match '+JSON.stringify(keyword),limit:100,marker,order_by:'name ASC'},undefined,{},opts.signal);aborted(opts.signal)
   if(data.code||!Array.isArray(data.items))throw Error('阿里搜索响应无效')
   for(const item of data.items){const parent=(item as {parent_file_id?:unknown}).parent_file_id;if(typeof parent!=='string'||!parent)throw Error('阿里搜索项目缺少父目录');entries.push(result(account,aliDirectoryEntry(account,location.driveId,parent,item)))}
   marker=data.next_marker||'';if(marker){if(seen.has(marker)||seen.size>=100)throw Error('阿里搜索分页响应无效');seen.add(marker)}
  }while(marker)
  }return entries
 }
 if(!protocol.search)throw Error('此来源不支持文件搜索')
 const entries:GlobalSearchResult[]=[];const seen=new Set<string>();let cursor:string|undefined
 do {const page=await protocol.search(account,keyword,cursor,opts.signal);aborted(opts.signal);entries.push(...page.entries.map(row=>result(account,row)));cursor=page.nextCursor
 if(cursor){if(seen.has(cursor)||seen.size>=100)throw Error('搜索分页响应无效');seen.add(cursor)}
 }while(cursor)
 return entries
}
export async function searchAllDrives(keyword:string,opts:SearchOptions={}):Promise<GlobalSearchResult[]>{
 const query=keyword.trim();if(query.length<2)return [];aborted(opts.signal)
 const accounts=useFileSourcesStore().accounts.filter(a=>a.providerId!=='boxplayer'&&(!opts.platforms?.length||opts.platforms.includes(a.providerId))&&(!opts.targets?.length||opts.targets.some(t=>t.userId===a.id))&&(opts.includeMediaServers!==false||!['jellyfin','emby','plex'].includes(a.providerId)))
 const accumulated:GlobalSearchResult[]=[],errors:SearchSourceIssue[]=[];let next=0
 await Promise.all(Array.from({length:Math.min(3,accounts.length)},async()=>{while(next<accounts.length){aborted(opts.signal);const account=accounts[next++]!;try{const items=await searchAccount(account,query,opts);aborted(opts.signal);if(!useFileSourcesStore().accounts.some(current=>JSON.stringify(current)===JSON.stringify(account)))throw Error('来源账号已变化');accumulated.push(...items);opts.onUpdate?.([...accumulated])}catch(error){aborted(opts.signal);errors.push({accountId:account.id,name:account.name,reason:(error as Error).message==='此来源不支持文件搜索'?'unsupported':'failed'})}}}))
 aborted(opts.signal);if(errors.length)throw new GlobalSearchError(errors,[...accumulated]);return accumulated
}
export function searchResultGroupTitle(result:GlobalSearchResult){return result.source==='media_server'?result.providerName:`${result.providerName} · ${result.userName}`}
