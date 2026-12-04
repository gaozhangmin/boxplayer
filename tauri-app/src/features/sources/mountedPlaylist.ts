import { listSubtitleFolder, matchingSubtitles, networkSidecarParent } from '@/features/player/subtitleCandidates'
import { nativeCall } from '@/platform/native'
import type { Account, SourceDriver, SourceEntry } from './contracts'

const providers = new Set(['smb', 'nfs', 'ftp', 'webdav', 'alist'])
const matchesExtension = (name: string) => /\.m3u8?$/i.test(name)

export function isMountedPlaylist(account: Account | undefined, entry: SourceEntry): boolean {
  return supportsMountedPlaylists(account) && !entry.isDirectory && matchesExtension(entry.name)
}

export const supportsMountedPlaylists = (account: Account | undefined): account is Account =>
  !!account && providers.has(account.providerId)

interface Reference { parts: string[]; title: string | null }
export interface MountedPlaylistEntry {
  fileId: string
  title: string
  subtitles: ReturnType<typeof matchingSubtitles>
}

function childName(provider: string, entry: SourceEntry): string {
  if (provider !== 'webdav') return entry.id.replace(/\/$/, '').split('/').at(-1) ?? ''
  const segment = new URL(entry.id).pathname.replace(/\/$/, '').split('/').at(-1)
  return segment ? decodeURIComponent(segment) : ''
}

export async function resolveMountedPlaylist(
  account: Account, manifest: SourceEntry, driver: SourceDriver, isCurrent: () => boolean,
) {
  const root = networkSidecarParent(account.providerId, manifest.id)
  if (root === undefined) throw new Error('播放列表路径无效')
  if (manifest.size > 1024 * 1024) throw new Error('播放列表文件过大')
  const references = await nativeCall<Reference[]>('source_video_playlist_references', { accountId: account.id, fileId: manifest.id })
  const directories = new Map<string, SourceEntry[]>()
  const seen = new Set<string>()
  const entries: MountedPlaylistEntry[] = []
  for (const reference of references) {
    let parent = root
    for (const [index, part] of reference.parts.entries()) {
      if (!isCurrent()) return
      let rows = directories.get(parent)
      if (!rows) {
        if (directories.size >= 64) throw new Error('播放列表引用的目录过多')
        rows = await listSubtitleFolder(cursor => driver.list(account, parent, cursor))
        directories.set(parent, rows)
      }
      const directory = index < reference.parts.length - 1
      const row = rows.find(item => item.isDirectory === directory && childName(account.providerId, item) === part)
      if (!row) break
      if (directory) {
        parent = account.providerId === 'webdav' && !row.id.endsWith('/') ? row.id + '/' : row.id
      } else if (row.playable && !matchesExtension(row.name) && !seen.has(row.id)) {
        seen.add(row.id)
        entries.push({ fileId: row.id, title: reference.title ?? row.name, subtitles: matchingSubtitles(row.name, rows) })
      }
    }
  }
  if (!isCurrent()) return
  if (!entries.length) throw new Error('播放列表中没有可访问的视频')
  return entries
}

export function openMountedPlaylistQueue(accountId: string, entries: MountedPlaylistEntry[]) {
  return nativeCall('player_open_source_queue', { accountId, entries, index: 0 })
}

export async function playMountedPlaylist(
  account: Account, manifest: SourceEntry, driver: SourceDriver, isCurrent: () => boolean,
) {
  const entries = await resolveMountedPlaylist(account, manifest, driver, isCurrent)
  if (entries && isCurrent()) await openMountedPlaylistQueue(account.id, entries)
}
