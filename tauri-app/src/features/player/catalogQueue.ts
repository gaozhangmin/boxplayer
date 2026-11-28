import type {VideoItem} from '@/features/library/catalog'
import {useFileSourcesStore} from '@/stores/fileSources'
import {driver} from '@/features/sources/drivers'
import {matchingSubtitles} from './subtitleCandidates'
export async function catalogQueueEntries(items:VideoItem[]){
 const sources=useFileSourcesStore(),folders=new Map<string,Promise<Array<{id:string;name:string;isDirectory:boolean}>>>()
 async function discover(item:VideoItem){const account=sources.accounts.find(a=>a.id===item.sourceId);if(item.local||!account||['plex','emby','jellyfin'].includes(account.providerId))return []
 const key=JSON.stringify([item.sourceId,item.folderPath||'']);if(!folders.has(key))folders.set(key,(async()=>{const rows:Array<{id:string;name:string;isDirectory:boolean}>=[],seen=new Set<string>();let cursor:string|undefined;do{const page=await driver(account).list(account,item.folderPath||'',cursor);rows.push(...page.entries);cursor=page.nextCursor;if(cursor){if(seen.has(cursor)||seen.size>=32)throw Error('字幕目录分页超过限制');seen.add(cursor)}}while(cursor);return rows})().catch(()=>[]));return matchingSubtitles(item.fileName,await folders.get(key)!)}
 const result=[];for(const item of items){const subtitles=await discover(item);result.push({sourceId:item.sourceId,fileId:item.fileId,title:item.seriesName?`${item.seriesName} · ${item.name}`:item.name,local:item.local,tracks:item.tracks,...(subtitles.length?{subtitles}:{})})};return result
}
