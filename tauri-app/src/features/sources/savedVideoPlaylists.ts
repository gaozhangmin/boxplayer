import type { Account } from './contracts'
import type { MountedPlaylistEntry } from './mountedPlaylist'
import { recoveryForPlaylistValue, type PlaylistRecoveryTicket } from './playlistRecovery'

export const savedPlaylistStorageKey = 'tauri.savedMountedVideoPlaylists'
const key = savedPlaylistStorageKey
export type VideoPlaylistSource = Account | { localSourceId: string } | { web: true }

export interface SavedVideoPlaylist {
  manifestId: string
  name: string
  entries: MountedPlaylistEntry[]
}

function sourceKey(source: VideoPlaylistSource) {
  if ('localSourceId' in source) return JSON.stringify(['local', source.localSourceId])
  if ('web' in source) return 'web'
  return JSON.stringify([source.id, source.providerId, source.baseUrl, source.userId ?? ''])
}

const unreadable = () => new Error('无法读取已保存的播放列表')
function decode(raw: string | null): Record<string, SavedVideoPlaylist[]> {
  let stored: unknown
  // Never echo a JSON parser's snippet: manifests may contain private paths or URLs.
  try { stored = JSON.parse(raw ?? '{}') } catch { throw unreadable() }
  if (!stored || Array.isArray(stored) || typeof stored !== 'object') throw unreadable()
  return stored as Record<string, SavedVideoPlaylist[]>
}
const rawValue = () => localStorage.getItem(key)
function read(): Record<string, SavedVideoPlaylist[]> {
  try { return decode(rawValue()) } catch { throw unreadable() }
}
function group(groups:Record<string,SavedVideoPlaylist[]>,id:string):SavedVideoPlaylist[]{
  const lists=groups[id]
  if(lists===undefined)return []
  if(!Array.isArray(lists)||lists.some(list=>!list||typeof list.manifestId!=='string'||!list.manifestId
    ||typeof list.name!=='string'||!Array.isArray(list.entries)||list.entries.some(row=>!row
      ||typeof row.fileId!=='string'||!row.fileId||typeof row.title!=='string'
      ||row.subtitles!==undefined&&!Array.isArray(row.subtitles))))throw unreadable()
  return lists
}
export type PlaylistRead =
  | { kind: 'ready'; lists: SavedVideoPlaylist[] }
  | { kind: 'unavailable' }
  | { kind: 'damaged'; ticket: PlaylistRecoveryTicket }

export function inspectSavedVideoPlaylists(source: VideoPlaylistSource): PlaylistRead {
  let raw: string | null
  try { raw = rawValue() } catch { return { kind: 'unavailable' } }
  try {
    return { kind: 'ready', lists: group(decode(raw), sourceKey(source)) }
  } catch {
    // Only offer a backup when the original was actually read. It covers the whole
    // shared storage value, never an inferred or partially reconstructed source.
    return raw === null ? { kind: 'unavailable' } : { kind: 'damaged', ticket: recoveryForPlaylistValue(raw, rawValue) }
  }
}
export function savedVideoPlaylists(source: VideoPlaylistSource): SavedVideoPlaylist[] {
  return group(read(),sourceKey(source))
}

export function saveVideoPlaylist(source: VideoPlaylistSource, playlist: SavedVideoPlaylist) {
  if (!playlist.entries.length) throw new Error('播放列表中没有可访问的视频')
  const groups = read()
  const id = sourceKey(source)
  const lists = group(groups,id)
  const index = lists.findIndex(list => list.manifestId === playlist.manifestId)
  if (index < 0) lists.push(playlist)
  else lists[index] = playlist
  groups[id] = lists
  localStorage.setItem(key, JSON.stringify(groups))
}

export interface RemovedVideoPlaylist { source:string; index:number; list:SavedVideoPlaylist }
export function removeVideoPlaylist(source: VideoPlaylistSource, manifestId: string):RemovedVideoPlaylist|undefined {
  const groups=read(), id=sourceKey(source),lists=group(groups,id)
  const index=lists.findIndex(row=>row.manifestId===manifestId)
  if(index<0)return
  const [list]=lists.splice(index,1)
  if(lists.length)groups[id]=lists;else delete groups[id]
  localStorage.setItem(key,JSON.stringify(groups))
  return {source:id,index,list:list!}
}
/** Only restores the removed snapshot. A re-imported, possibly newer list always wins. */
export function restoreVideoPlaylist(source:VideoPlaylistSource,removed:RemovedVideoPlaylist):boolean{
  const id=sourceKey(source)
  if(id!==removed.source)return false
  const groups=read(),lists=group(groups,id)
  if(lists.some(row=>row.manifestId===removed.list.manifestId))return false
  lists.splice(Math.min(removed.index,lists.length),0,removed.list);groups[id]=lists
  localStorage.setItem(key,JSON.stringify(groups));return true
}
