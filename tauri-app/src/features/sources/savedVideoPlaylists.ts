import type { Account } from './contracts'
import type { MountedPlaylistEntry } from './mountedPlaylist'

const key = 'tauri.savedMountedVideoPlaylists'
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

function read(): Record<string, SavedVideoPlaylist[]> {
  const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
  if (!stored || Array.isArray(stored) || typeof stored !== 'object') throw new Error('无法读取已保存的播放列表')
  return stored as Record<string, SavedVideoPlaylist[]>
}

export function savedVideoPlaylists(source: VideoPlaylistSource): SavedVideoPlaylist[] {
  const lists = read()[sourceKey(source)]
  if (lists === undefined) return []
  if (!Array.isArray(lists)) throw new Error('无法读取已保存的播放列表')
  return lists
}

export function saveVideoPlaylist(source: VideoPlaylistSource, playlist: SavedVideoPlaylist) {
  if (!playlist.entries.length) throw new Error('播放列表中没有可访问的视频')
  const groups = read()
  const id = sourceKey(source)
  const lists = groups[id] ?? []
  const index = lists.findIndex(list => list.manifestId === playlist.manifestId)
  if (index < 0) lists.push(playlist)
  else lists[index] = playlist
  groups[id] = lists
  localStorage.setItem(key, JSON.stringify(groups))
}

export function removeVideoPlaylist(source: VideoPlaylistSource, manifestId: string) {
  const groups = read()
  const id = sourceKey(source)
  const lists = (groups[id] ?? []).filter(list => list.manifestId !== manifestId)
  if (lists.length) groups[id] = lists
  else delete groups[id]
  localStorage.setItem(key, JSON.stringify(groups))
}
