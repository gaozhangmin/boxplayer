import { listSubtitleFolder, matchingSubtitles, networkSidecarParent } from '@/features/player/subtitleCandidates'
import { driver } from '@/features/sources/drivers'
import type { Account } from '@/features/sources/contracts'
import type { DriveFileItem } from '@/features/files/electron/mediaTypes'
import { localList, nativeCall } from '@/platform/native'

const namedExtra = /^(.+?)[ ._-]+(trailer|featurette|deleted[ ._-]scene|behind[ ._-]the[ ._-]scenes)$/i
const video = /\.(mkv|mp4|avi|mov|m4v|webm|mpg|mpeg|ts|m2ts|wmv|flv|vob|rmvb?|3gp|3g2|ogv|divx|mts|m2v|mxf|asf|f4v|f4p|dv|tp|trp|vro|wtv)$/i
const networkProviders = new Set(['smb', 'nfs', 'ftp', 'webdav', 'alist'])
export const supportsFolderExtras = (provider: string) => networkProviders.has(provider)
const stem = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase()

export function extraFolderKind(name: string) {
  switch (name.toLowerCase()) {
    case 'trailers': return 'trailers'
    case 'extras':
    case 'featurettes': return 'specialFeatures'
  }
}

export function namedExtraOwner(name: string) {
  return video.test(name) ? stem(name).match(namedExtra)?.[1] : undefined
}

interface Entry { id: string; name: string; isDirectory: boolean; playable: boolean }
type Kind = 'trailers' | 'specialFeatures'
export interface FolderExtra {
  file: Entry
  kind: Kind
  subtitles: ReturnType<typeof matchingSubtitles>
}

export const isFolderExtraVideo = (row: Entry) => row.playable && !row.isDirectory && video.test(row.name)

export function folderExtraLayout<T extends Entry>(rows: T[]) {
  const videos = rows.filter(isFolderExtraVideo)
  const stems = new Set(videos.map(candidate => stem(candidate.name)))
  const extras = videos.filter(row => {
    const owner = namedExtraOwner(row.name)
    return !!owner && stems.has(owner)
  })
  const extraIds = new Set(extras.map(row => row.id))
  const primary = videos.filter(row => !extraIds.has(row.id))
  const ambiguous = rows.some(row => !row.isDirectory && /\.(iso|strm|m3u8)$/i.test(row.name))
  const owner = !ambiguous && primary.length === 1 && !namedExtraOwner(primary[0]!.name) ? primary[0] : undefined
  const folders = owner ? rows.filter(row => row.isDirectory && extraFolderKind(row.name)) : []
  return { extras, folders, owner }
}

export async function loadFolderExtras(file: DriveFileItem, account: Account | undefined, signal: AbortSignal) {
  const local = file.cloudType === 'local'
  const sourceId = file.userId
  if (!sourceId) return []
  if (local && /^(?:[/\\]|[A-Za-z]:)/.test(file.path)) return []
  const localParent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
  const parent = local ? localParent(file.path)
    : account && networkSidecarParent(account.providerId, file.path)
  if (parent === undefined || !video.test(file.name) || namedExtraOwner(file.name)) return []
  const list = async (path: string): Promise<Entry[]> => {
    signal.throwIfAborted()
    if (local) {
      const page = await localList(sourceId, path)
      return page.entries.filter(row => localParent(row.relativePath) === path)
        .map(row => ({ ...row, id: row.relativePath }))
    }
    if (!account) return []
    let incomplete = false
    const rows = await listSubtitleFolder(async cursor => {
      signal.throwIfAborted()
      const page = await driver(account).list(account, path, cursor)
      incomplete = !!page.nextCursor
      return page
    })
    if (incomplete) throw new Error('Incomplete folder listing')
    const expected = account.providerId === 'webdav' || path === 'network:/' || path === '/'
      ? path : path.replace(/\/$/, '')
    return rows.filter(row => {
      const child = row.isDirectory ? row.id.replace(/\/$/, '') : row.id
      return networkSidecarParent(account.providerId, child) === expected
    })
  }
  const rows = await list(parent)
  if (!rows.some(row => isFolderExtraVideo(row) && row.id === file.path)) return []
  const { extras, folders, owner } = folderExtraLayout(rows)
  const result: FolderExtra[] = []
  const seen = new Set([file.path])
  const append = (entry: Entry, kind: Kind, siblings: Entry[]) => {
    if (result.length >= 100 || seen.has(entry.id)) return
    seen.add(entry.id)
    result.push({ file: entry, kind, subtitles: matchingSubtitles(entry.name, siblings) })
  }
  for (const entry of extras.filter(row => namedExtraOwner(row.name) === stem(file.name))) {
    append(entry, namedExtra.exec(stem(entry.name))?.[2] === 'trailer' ? 'trailers' : 'specialFeatures', rows)
  }
  for (const folder of (owner?.id === file.path ? folders.slice(0, 8) : [])) {
    if (signal.aborted) return []
    const directory = account?.providerId === 'webdav' && !folder.id.endsWith('/') ? folder.id + '/' : folder.id
    const children = await list(directory).catch(() => [])
    for (const entry of children) {
      if (isFolderExtraVideo(entry)) append(entry, extraFolderKind(folder.name)!, children)
    }
  }
  return result.sort((a, b) => a.file.name.localeCompare(b.file.name))
}

export function playFolderExtra(source: DriveFileItem, extra: FolderExtra) {
  return nativeCall('player_open_catalog_queue', {
    entries: [{
      sourceId: source.userId, fileId: extra.file.id, title: extra.file.name,
      local: source.cloudType === 'local', subtitles: extra.subtitles,
    }],
    index: 0, loopPlayback: false,
  })
}
