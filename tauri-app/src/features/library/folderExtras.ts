import { listSubtitleFolder, matchingSubtitles, networkSidecarParent } from '@/features/player/subtitleCandidates'
import { driver } from '@/features/sources/drivers'
import type { Account } from '@/features/sources/contracts'
import type { DriveFileItem } from '@/features/files/electron/mediaTypes'
import { localList, nativeCall } from '@/platform/native'

const namedExtra = /^(.+?)[ ._-]+(trailer|featurette|deleted(?:[ ._-]scene)?|behind[ ._-]?the[ ._-]?scenes|interview|scene|short|other)$/i
const video = /\.(mkv|mp4|avi|mov|m4v|webm|mpg|mpeg|ts|m2ts|wmv|flv|vob|rmvb?|3gp|3g2|ogv|divx|mts|m2v|mxf|asf|f4v|f4p|dv|tp|trp|vro|wtv)$/i
const networkProviders = new Set(['smb', 'nfs', 'ftp', 'webdav', 'alist'])
export const supportsFolderExtras = (provider: string) => networkProviders.has(provider)
const stem = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase()

export function extraFolderKind(name: string) {
  switch (name.toLowerCase()) {
    case 'trailers': return 'trailers'
    case 'extras':
    case 'featurettes':
    case 'behind the scenes':
    case 'deleted scenes':
    case 'interviews':
    case 'scenes':
    case 'shorts': return 'specialFeatures'
  }
}

export function namedExtraOwner(name: string) {
  return video.test(name) ? stem(name).match(namedExtra)?.[1] : undefined
}

interface Entry { id: string; name: string; isDirectory: boolean; playable: boolean; relativePath?: string }
const rowPath = (row: Entry) => row.relativePath?.replace(/\\/g, '/') ?? row.id
const leaf = (path: string) => path.replace(/\/+$/, '').split('/').at(-1) ?? ''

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
  const ambiguous = rows.some(row => isDiscDirectory(row) ||
    (!row.isDirectory && /\.(iso|strm|m3u8)$/i.test(row.name)))
  const owner = !ambiguous && primary.length === 1 && !namedExtraOwner(primary[0]!.name) ? primary[0] : undefined
  const folders = owner ? rows.filter(row => row.isDirectory && extraFolderKind(row.name)) : []
  return { extras, folders, owner }
}

function discMarker(name: string) {
  switch (name.toLowerCase()) {
    case 'bdmv': return 'index.bdmv'
    case 'video_ts': return 'video_ts.ifo'
  }
}

function isDiscDirectory(row: Entry) {
  return row.isDirectory && !!discMarker(row.name)
}

function directoryPath(provider: string, path: string) {
  if (provider === 'local') return path.replace(/\\/g, '/').replace(/\/+$/, '')
  if (provider === 'webdav') return path.endsWith('/') ? path : path + '/'
  return path === 'network:/' ? path : path.replace(/\/+$/, '') || '/'
}

export function extraScanDirectory(account: Account | undefined, path: string) {
  if (!account) return directoryPath('local', path)
  const provider = account.providerId
  if (!['', '/', 'root', 'backup_root'].includes(path)) return directoryPath(provider, path)
  if (provider === 'webdav') return directoryPath(provider, account.baseUrl)
  return provider === 'alist' ? '/' : 'network:/'
}

function parentOf(provider: string, path: string) {
  const value = provider === 'local' ? path.replace(/\\/g, '/') : path
  return provider === 'local' ? value.slice(0, Math.max(0, value.lastIndexOf('/'))) : networkSidecarParent(provider, value)
}

function folderName(provider: string, path: string) {
  if (provider !== 'webdav') return leaf(path)
  try { return decodeURIComponent(leaf(new URL(path).pathname)) } catch { return '' }
}

function discStructure(provider: string, path: string, parent: string) {
  const folder = folderName(provider, parent).toLowerCase()
  const name = folderName(provider, path)
  if (folder === 'video_ts' && /^(video_ts\.ifo|vts_[0-9]{2}_[1-9]\.vob)$/i.test(name)) return parent
  if (folder === 'bdmv' && /^(index|movieobject)\.bdmv$/i.test(name)) return parent
  if (folder === 'stream' && /^[0-9]{5}\.m2ts$/i.test(name)) {
    const disc = parentOf(provider, parent.replace(/\/$/, ''))
    if (disc !== undefined && folderName(provider, disc).toLowerCase() === 'bdmv') return disc
  }
}

export async function discExtraLayout<T extends Entry>(
  provider: string, root: string, rows: T[], list: (path: string) => Promise<Entry[]>, expectedStructure?: string,
) {
  const structures = rows.filter(isDiscDirectory)
  if (structures.length !== 1) return
  const structure = structures[0]!
  const identity = rowPath(structure)
  if (parentOf(provider, identity.replace(/\/$/, '')) !== root) return
  const path = directoryPath(provider, identity)
  if (expectedStructure !== undefined && directoryPath(provider, expectedStructure) !== path) return

  const owner = folderName(provider, root).toLowerCase()
  const extras = rows.filter(row => isFolderExtraVideo(row) && namedExtraOwner(row.name) === owner)
  const exact = new Set(extras.map(row => row.id))
  if (rows.some(row => !row.isDirectory && (row.playable || /\.(iso|strm|m3u8)$/i.test(row.name)) && !exact.has(row.id))) return
  const folders = rows.filter(row => row.isDirectory && extraFolderKind(row.name))
  if (!extras.length && !folders.length) return
  const marker = discMarker(structure.name)
  const contents = (await list(path)).filter(row => parentOf(provider, rowPath(row).replace(/\/$/, '')) === path)
  const hasMarker = contents.some(row => !row.isDirectory && row.name.toLowerCase() === marker && folderName(provider, rowPath(row)).toLowerCase() === marker)
  const hasVideo = contents.some(row => marker === 'index.bdmv'
    ? row.isDirectory && row.name.toLowerCase() === 'stream'
    : row.playable && !row.isDirectory && /^vts_[0-9]{2}_[1-9]\.vob$/i.test(folderName(provider, rowPath(row))))
  if (!hasMarker || !hasVideo) return
  return { extras, folders }
}

export async function readExtraDirectory(
  sourceId: string, account: Account | undefined, local: boolean, path: string, check: () => void,
): Promise<Entry[]> {
  check()
  if (local) {
    const page = await localList(sourceId, path)
    check()
    if (page.sourceId !== sourceId) throw new Error('Folder listing source changed')
    return page.entries.filter(row => parentOf('local', row.relativePath) === path)
      .map(row => ({ ...row, id: rowPath(row) }))
  }
  if (!account || !supportsFolderExtras(account.providerId)) return []
  let incomplete = false
  const rows = await listSubtitleFolder(async cursor => {
    check()
    const page = await driver(account).list(account, path, cursor)
    incomplete = !!page.nextCursor
    return page
  })
  check()
  if (incomplete) throw new Error('Incomplete folder listing')
  const expected = account.providerId === 'webdav' || path === 'network:/' || path === '/'
    ? path : path.replace(/\/$/, '')
  return rows.filter(row => {
    const child = row.isDirectory ? row.id.replace(/\/$/, '') : row.id
    return parentOf(account.providerId, child) === expected
  })
}

export async function loadFolderExtras(file: DriveFileItem, account: Account | undefined, signal: AbortSignal) {
  const local = file.cloudType === 'local'
  const sourceId = file.userId
  const provider = local ? 'local' : account?.providerId
  if (!sourceId || !provider || (local && /^(?:[/\\]|[A-Za-z]:)/.test(file.path))) return []
  const path = local ? file.path.replace(/\\/g, '/') : file.path
  if (local && (path.split('/').some(part => part === '.' || part === '..') || /[\u0000-\u001f]/.test(path))) return []
  const parent = parentOf(provider, path)
  if (parent === undefined || namedExtraOwner(file.name)) return []
  const structure = discStructure(provider, path, parent)
  if (structure === undefined && !video.test(file.name)) return []
  const list = (directory: string) => readExtraDirectory(sourceId, account, local, directory, () => signal.throwIfAborted())
  const selectedFolder = await list(parent)
  if (!selectedFolder.some(row => !row.isDirectory && row.id === path && (structure !== undefined || isFolderExtraVideo(row)))) return []
  let rows = selectedFolder
  let extras: Entry[]
  let folders: Entry[]
  if (structure !== undefined) {
    const root = parentOf(provider, structure.replace(/\/$/, ''))
    if (root === undefined) return []
    rows = await list(root)
    const layout = await discExtraLayout(provider, root, rows, list, structure)
    if (!layout) return []
    extras = layout.extras
    folders = layout.folders
  } else {
    const layout = folderExtraLayout(rows)
    extras = layout.extras.filter(row => namedExtraOwner(row.name) === stem(file.name))
    folders = layout.owner?.id === path ? layout.folders : []
  }
  const result: FolderExtra[] = []
  const seen = new Set([path])
  const append = (entry: Entry, kind: Kind, siblings: Entry[]) => {
    if (result.length >= 100 || seen.has(entry.id)) return
    seen.add(entry.id)
    result.push({ file: entry, kind, subtitles: matchingSubtitles(entry.name, siblings) })
  }
  for (const entry of extras) {
    append(entry, namedExtra.exec(stem(entry.name))?.[2] === 'trailer' ? 'trailers' : 'specialFeatures', rows)
  }
  for (const folder of folders.slice(0, 8)) {
    if (signal.aborted) return []
    const directory = directoryPath(provider, rowPath(folder))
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
