import type {VideoItem} from '@/features/library/catalog'
import {useFileSourcesStore} from '@/stores/fileSources'
import {driver} from '@/features/sources/drivers'
import {listSubtitleFolder, matchingSubtitles, networkSidecarParent, type SubtitleSibling} from './subtitleCandidates'
export async function catalogQueueEntries(items:VideoItem[]){
 const sources=useFileSourcesStore(),folders=new Map<string,Promise<SubtitleSibling[]>>()
 async function discover(item:VideoItem){const account=sources.accounts.find(a=>a.id===item.sourceId);if(item.local||!account||['plex','emby','jellyfin'].includes(account.providerId))return []
 const networkParent = networkSidecarParent(account.providerId, item.fileId)
 const parent = networkParent ?? item.folderPath ?? ''
 const key = JSON.stringify([item.sourceId, parent])
 if (!folders.has(key)) folders.set(key, listSubtitleFolder(cursor => driver(account).list(account, parent, cursor)).catch(() => []))
 const rows = await folders.get(key)!
 return matchingSubtitles(item.fileName, networkParent === undefined ? rows
  : rows.filter(row => networkSidecarParent(account.providerId, row.id) === networkParent))
 }
 const result=[];for(const item of items){const subtitles=await discover(item);result.push({sourceId:item.sourceId,fileId:item.fileId,title:item.seriesName?`${item.seriesName} · ${item.name}`:item.name,local:item.local,tracks:item.tracks,...(item.serverResume?{serverResume:item.serverResume}:{}),...(subtitles.length?{subtitles}:{})})};return result
}
