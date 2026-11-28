import {capacityProviders,querySourceCapacity,capacityPair} from '@/features/sources/capacity'
import { driver } from '@/features/sources/drivers'
import type { Account, SourceEntry, SourcePage } from '@/features/sources/contracts'
import { asAppError, isNative, localList, nativeCall } from '@/platform/native'
import { useFileSourcesStore } from '@/stores/fileSources'
import { issueAgentHandles, replaceIndexFolder } from '../agentClient'
import { beginIndexSnapshot } from './indexSnapshotOrder'
import { beginSourceIndexRead } from './indexSourceBarrier'
import type { AgentResourceHandle, HandleIssueItem } from '../types'

const READONLY_PROVIDERS = new Set(['webdav', 'alist', 'jellyfin', 'emby', 'plex', 'smb', 'nfs', 'ftp'])
const HEADLESS_WRITE_PROVIDERS = new Set(['local', '115', '123', 'cloud123', 'aliyun', 'pikpak', 'quark', 'guangya'])

export function isReadOnlyProvider(providerId: string | null | undefined): boolean {
  return !providerId || READONLY_PROVIDERS.has(providerId.toLowerCase())
}

export function isHeadlessWriteSupported(providerId: string | null | undefined): boolean {
  return !!providerId && HEADLESS_WRITE_PROVIDERS.has(providerId.toLowerCase())
}

export interface NormalizedListingItem {
  sourceId: string
  providerId: string
  driveId: string
  fileId: string
  parentId: string
  name: string
  isDir: boolean
  size: number
  modified: number | null
  contentHash: string | null
  handleId?: string
}

export interface DriveSpaceSummary {
  sourceId: string
  sourceName: string
  providerId: string
  supported: boolean
  status: 'available' | 'query_failed' | 'unsupported' | 'local'
  totalBytes?: number
  usedBytes?: number
  freeBytes?: number
  note: string
}

function tryParseAliJsonId(raw: string | undefined | null): { driveId?: string; fileId?: string } | null {
  if (!raw || !raw.startsWith('{')) return null
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (typeof parsed.driveId === 'string' && typeof parsed.fileId === 'string') {
      return { driveId: parsed.driveId, fileId: parsed.fileId }
    }
  } catch {
    // Ignore non-JSON ids.
  }
  return null
}

function normalizeLocalRel(raw: string | undefined | null): string {
  const val = String(raw || '').trim()
  if (val.startsWith('local-dir:') && val.endsWith(':')) {
    return decodeURIComponent(val.slice(10, -1))
  }
  if (!val || val === '.' || val === 'root' || val === 'backup_root') return ''
  return val.replace(/^\/+/, '')
}

export function normalizeEntryIds(
  providerId: string,
  sourceId: string,
  folderId: string | undefined,
  entry: SourceEntry | { relativePath?: string; id?: string; name: string; isDirectory: boolean; size?: number; modified?: number; contentHash?: string; electronModel?: any },
): Omit<NormalizedListingItem, 'handleId'> {
  if (providerId === 'local') {
    const rel = 'relativePath' in entry && typeof entry.relativePath === 'string' ? entry.relativePath : String(entry.id || '')
    const parentNorm = normalizeLocalRel(folderId)
    return {
      sourceId,
      providerId: 'local',
      driveId: sourceId,
      fileId: rel,
      parentId: parentNorm,
      name: entry.name,
      isDir: Boolean(entry.isDirectory),
      size: Math.max(0, Math.round(Number(entry.size) || 0)),
      modified: 'modified' in entry && typeof entry.modified === 'number' ? entry.modified : null,
      contentHash: 'contentHash' in entry && typeof entry.contentHash === 'string' ? entry.contentHash : null,
    }
  }

  const electronModel = 'electronModel' in entry ? entry.electronModel : undefined
  if (providerId === 'aliyun' || providerId === 'alipan-open') {
    const entryParsed = tryParseAliJsonId(typeof entry.id === 'string' ? entry.id : '') || tryParseAliJsonId(electronModel?.file_id)
    const parentParsed = tryParseAliJsonId(electronModel?.parent_file_id)
    const folderParsed = tryParseAliJsonId(folderId)
    const driveId = String(entryParsed?.driveId || folderParsed?.driveId || electronModel?.drive_id || sourceId)
    const fileId = String(entryParsed?.fileId || electronModel?.file_id || entry.id || '')
    const parentId = String(parentParsed?.fileId || folderParsed?.fileId || electronModel?.parent_file_id || folderId || 'root')
    return {
      sourceId,
      providerId,
      driveId,
      fileId,
      parentId,
      name: entry.name,
      isDir: Boolean(entry.isDirectory),
      size: Math.max(0, Math.round(Number(entry.size) || 0)),
      modified: 'modified' in entry && typeof entry.modified === 'number' ? entry.modified : null,
      contentHash: 'contentHash' in entry && typeof entry.contentHash === 'string' ? entry.contentHash : null,
    }
  }

  return {
    sourceId,
    providerId,
    driveId: sourceId,
    fileId: String(electronModel?.file_id || entry.id || ''),
    parentId: String(electronModel?.parent_file_id || folderId || (providerId === 'pikpak' ? '' : '0')),
    name: entry.name,
    isDir: Boolean(entry.isDirectory),
    size: Math.max(0, Math.round(Number(entry.size) || 0)),
    modified: 'modified' in entry && typeof entry.modified === 'number' ? entry.modified : null,
    contentHash: 'contentHash' in entry && typeof entry.contentHash === 'string' ? entry.contentHash : null,
  }
}

// Matches agent_index_replace_folder's atomic single-directory limit.
const MAX_DIRECTORY_ENTRIES = 20_000
const MAX_DIRECTORY_PAGES = 2_000
const MAX_LISTING_HANDLES = 120
function ensureListingActive(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('已取消目录读取', 'AbortError')
}

/** A continuation token is opaque. Even an empty page may have a next page. */
async function readCompleteDirectory(fetchPage: (cursor?: string) => Promise<SourcePage>, signal?: AbortSignal, pageDelayMs = 0): Promise<SourceEntry[]> {
  const entries: SourceEntry[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageNumber = 0; pageNumber < MAX_DIRECTORY_PAGES; pageNumber++) {
    ensureListingActive(signal)
    const page = await fetchPage(cursor)
    ensureListingActive(signal)
    if (!Array.isArray(page.entries) || (page.nextCursor !== undefined && typeof page.nextCursor !== 'string')) throw new Error('目录分页响应无效，已保留原索引')
    if (entries.length + page.entries.length > MAX_DIRECTORY_ENTRIES) throw new Error('完整目录超过 20,000 条索引上限，已保留原索引')
    entries.push(...page.entries)
    if (!page.nextCursor) return entries
    if (cursors.has(page.nextCursor)) throw new Error('目录分页游标循环，已保留原索引')
    cursors.add(page.nextCursor)
    cursor = page.nextCursor
    if (pageDelayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(new DOMException('已取消目录读取', 'AbortError')) }
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, pageDelayMs)
        signal?.addEventListener('abort', abort, { once: true })
        if (signal?.aborted) abort()
      })
    }
  }
  throw new Error('目录分页超过安全上限，已保留原索引')
}

export async function listAndIssueHandles(input: {
  runId: string
  sourceId: string
  folderId?: string
  offset?: number
  selectedFileIds?: string[]
  priorityFileIds?: string[]
  signal?: AbortSignal
  /** Background indexing has no Agent run and must never issue scoped handles. */
  indexOnly?: boolean
  validateScope?: () => void
}): Promise<{
  providerId: string
  sourceName: string
  folderId: string
  totalEntries: number
  items: NormalizedListingItem[]
  allNames: string[]
  handles: AgentResourceHandle[]
  childFolderIds: string[]
}> {
  ensureListingActive(input.signal)
  input.validateScope?.()
  const commitSourceIndex = beginSourceIndexRead(input.sourceId)
  const offset = input.offset ?? 0
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= MAX_DIRECTORY_ENTRIES) throw new Error('目录分页偏移无效')
  const sources = useFileSourcesStore()
  const localFolder = sources.snapshot.localFolders.find(item => item.id === input.sourceId)
  const account = sources.accounts.find(item => item.id === input.sourceId)
  if (!localFolder && !account) {
    throw new Error(`未找到目标网盘或本地来源（${input.sourceId || '空'}）`)
  }

  const providerId = localFolder ? 'local' : account!.providerId
  const sourceName = localFolder ? localFolder.name : account!.name
  let folderId = input.folderId || ''
  // Older source-manager sessions persisted its UI-only root sentinel.
  if (!localFolder && providerId === '123' && folderId === 'backup_root') folderId = ''
  if (localFolder) {
    folderId = normalizeLocalRel(folderId)
  } else if ((providerId === 'aliyun' || providerId === 'alipan-open') && !folderId) {
    // At Aliyun root, pick the primary/backup drive root automatically if available
    const roots = await driver(account!).list(account!, '', undefined, input.signal)
    if (roots.entries.length > 0 && roots.entries[0]?.id) {
      folderId = roots.entries[0].id
    }
  } else if (providerId === 'baidu' && (!folderId || folderId === '0' || folderId === 'root')) {
    folderId = '/'
  } else if (!folderId && !['pikpak', 'dropbox', 'google', 'onedrive'].includes(providerId)) {
    folderId = '0'
  }

  const scope = normalizeEntryIds(providerId, input.sourceId, folderId, { id: '', name: '', isDirectory: false })
  const snapshot = isNative() ? beginIndexSnapshot(JSON.stringify([input.sourceId, scope.driveId, scope.parentId])) : null
  try {
  const entries = localFolder
    ? (await localList(input.sourceId, folderId)).entries
    : await readCompleteDirectory(cursor => driver(account!).list(account!, folderId, cursor, input.signal), input.signal, input.indexOnly ? 1000 : 0)
  ensureListingActive(input.signal)
  input.validateScope?.()
  if (entries.length > MAX_DIRECTORY_ENTRIES) throw new Error('完整目录超过 20,000 条索引上限，已保留原索引')
  const complete = entries.map(entry => normalizeEntryIds(providerId, input.sourceId, folderId, entry))
  const identities = new Set<string>()
  for (const item of complete) {
    const key = JSON.stringify([item.driveId, item.fileId])
    if (!item.fileId || identities.has(key)) throw new Error('目录包含无效或重复文件标识，已保留原索引')
    identities.add(key)
  }
  // The handle/UI budget does not define the completeness of the directory index.
  if (input.selectedFileIds && (input.selectedFileIds.length > MAX_LISTING_HANDLES || new Set(input.selectedFileIds).size !== input.selectedFileIds.length)) throw new Error('所选文件数量过多或存在重复')
  const selected = input.selectedFileIds ? new Set(input.selectedFileIds) : null
  const priority = new Set(input.priorityFileIds || [])
  if (priority.size > MAX_LISTING_HANDLES || (selected && priority.size)) throw new Error('优先选择文件数量过多或选择模式冲突')
  const normalized = selected ? complete.filter(item => selected.has(item.fileId)) : priority.size
    ? [...complete.filter(item => priority.has(item.fileId)), ...complete.filter(item => !priority.has(item.fileId))].slice(0, MAX_LISTING_HANDLES)
    : complete.slice(offset, offset + MAX_LISTING_HANDLES)

  const handleInputs: HandleIssueItem[] = normalized.map(item => ({
    sourceId: item.sourceId,
    driveId: item.driveId,
    fileId: item.fileId,
    parentId: item.parentId,
    name: item.name,
    isDir: item.isDir,
    size: item.size,
    modified: item.modified,
    contentHash: item.contentHash,
  }))

  const handles =
    isNative() && !input.indexOnly && handleInputs.length > 0 ? await issueAgentHandles(input.runId, handleInputs) : []
  const byFileId = new Map(handles.map(h => [h.fileId, h.handleId]))
  const items = normalized.map(item => ({
    ...item,
    handleId: byFileId.get(item.fileId),
  }))

  ensureListingActive(input.signal)
  input.validateScope?.()
  if (isNative()) {
    // Derive the same scope for full and empty directories. In particular, Aliyun's
    // JSON location contains the real drive/file ids; the first row is not a scope.
    if (complete.some(item => item.driveId !== scope.driveId)) throw new Error('目录存储范围不匹配，已保留原索引')
    // Rust replaces this parent in one transaction. Await errors instead of
    // reporting a successful refresh after a failed index commit.
    await snapshot!.commit(() => commitSourceIndex(async () => {
      ensureListingActive(input.signal)
      input.validateScope?.()
      await replaceIndexFolder({
      sourceId: input.sourceId,
      driveId: scope.driveId,
      parentId: scope.parentId,
      entries: complete.map(item => ({
        sourceId: item.sourceId,
        driveId: scope.driveId,
        fileId: item.fileId,
        parentId: scope.parentId,
        name: item.name,
        isDir: item.isDir,
        size: item.size,
        modified: item.modified,
        contentHash: item.contentHash,
      })),
      })
    }))
  }

  const childFolderIds = entries.filter(entry => entry.isDirectory).map(entry => String(('relativePath' in entry && entry.relativePath) || entry.id || '')).filter(Boolean)
  return { providerId, sourceName, folderId, totalEntries: complete.length, items, allNames: complete.map(item => item.name), handles, childFolderIds }
  } finally { snapshot?.release() }
}

export async function searchCrossDriveWithHandles(input: {
  runId: string
  query: string
  sourceIds?: string[]
  signal?: AbortSignal
}): Promise<{
  results: Array<{
    sourceId: string
    sourceName: string
    providerId: string
    items: NormalizedListingItem[]
    error?: string
  }>
  handles: AgentResourceHandle[]
}> {
  const query = input.query.trim()
  if (!query) throw new Error('跨盘搜索必须提供非空关键词')

  const sources = useFileSourcesStore()
  const targets: Account[] = (input.sourceIds?.length
    ? sources.accounts.filter(acc => input.sourceIds!.includes(acc.id))
    : sources.accounts
  ).filter(acc => acc.providerId !== 'boxplayer')

  const results: Array<{
    sourceId: string
    sourceName: string
    providerId: string
    items: NormalizedListingItem[]
    error?: string
  }> = []
  const allHandles: AgentResourceHandle[] = []

  for (const account of targets) {
    if (input.signal?.aborted) break
    let drv: ReturnType<typeof driver> | undefined
    try {
      drv = driver(account)
    } catch {
      continue
    }
    if (!drv.search) {
      results.push({
        sourceId: account.id,
        sourceName: account.name,
        providerId: account.providerId,
        items: [],
        error: `${account.providerId} 暂不支持云端检索接口`,
      })
      continue
    }

    try {
      const page = await drv.search(account, query, undefined, input.signal)
      const normalized = page.entries
        .slice(0, 40)
        .map(entry => normalizeEntryIds(account.providerId, account.id, '', entry))
      const handleInputs: HandleIssueItem[] = normalized.map(item => ({
        sourceId: item.sourceId,
        driveId: item.driveId,
        fileId: item.fileId,
        parentId: item.parentId,
        name: item.name,
        isDir: item.isDir,
        size: item.size,
        modified: item.modified,
        contentHash: item.contentHash,
      }))
      const handles =
        isNative() && handleInputs.length > 0 ? await issueAgentHandles(input.runId, handleInputs) : []
      allHandles.push(...handles)
      const byId = new Map(handles.map(h => [h.fileId, h.handleId]))
      results.push({
        sourceId: account.id,
        sourceName: account.name,
        providerId: account.providerId,
        items: normalized.map(item => ({ ...item, handleId: byId.get(item.fileId) })),
      })
    } catch (error) {
      results.push({
        sourceId: account.id,
        sourceName: account.name,
        providerId: account.providerId,
        items: [],
        error: asAppError(error).message,
      })
    }
  }

  return { results, handles: allHandles }
}

export async function queryMultiDriveSpace(sourceIds?: string[]): Promise<DriveSpaceSummary[]> {
  const sources = useFileSourcesStore()
  const accounts = (sourceIds?.length
    ? sources.accounts.filter(a => sourceIds.includes(a.id))
    : sources.accounts
  ).filter(a => a.providerId !== 'boxplayer')

  const summaries: DriveSpaceSummary[] = []
  for (const acc of accounts) {
    if (acc.providerId === 'quark' || acc.providerId === 'guangya' || capacityProviders.has(acc.providerId)) {
      try {
        const expected=JSON.stringify(acc)
        const res = capacityProviders.has(acc.providerId)?{space:await querySourceCapacity(acc)}:await nativeCall<{ space?: { totalBytes: number; usedBytes: number } | null }>(
          'boxplayer_request',
          {
            method: 'driveOp',
            args: {
              op: 'space',
              platform: acc.providerId,
              userId: acc.id,
              driveId: acc.id,
            },
          },
        )
        if(JSON.stringify(sources.accounts.find(a=>a.id===acc.id))!==expected)throw Error('来源账号已变化，请重新查询')
        if (res?.space) {
          capacityPair(res.space.totalBytes,res.space.usedBytes)
          const freeBytes = Math.max(0, res.space.totalBytes - res.space.usedBytes)
          summaries.push({
            sourceId: acc.id,
            sourceName: acc.name,
            providerId: acc.providerId,
            supported: true,
            status: 'available',
            totalBytes: res.space.totalBytes,
            usedBytes: res.space.usedBytes,
            freeBytes,
            note: `剩余 ${formatBytes(freeBytes)} / 共 ${formatBytes(res.space.totalBytes)}`,
          })
          continue
        }
        throw Error('来源未返回可用容量数据')
      } catch (err) {
        summaries.push({
          sourceId: acc.id,
          sourceName: acc.name,
          providerId: acc.providerId,
          supported: true,
          status: 'query_failed',
          note: `查询失败：${asAppError(err).message}`,
        })
        continue
      }
    }
    summaries.push({
      sourceId: acc.id,
      sourceName: acc.name,
      providerId: acc.providerId,
      supported: false,
      status: 'unsupported',
      note: isReadOnlyProvider(acc.providerId) ? '只读挂载来源（不适用容量写入调度）' : '已连接，但 Agent 尚未接入此来源的容量查询；容量未知，不能据此判断提供商没有 API',
    })
  }

  for (const local of sources.snapshot.localFolders) {
    if (sourceIds?.length && !sourceIds.includes(local.id)) continue
    summaries.push({
      sourceId: local.id,
      sourceName: local.name,
      providerId: 'local',
      supported: true,
      status: 'local',
      note: '本地授权目录（支持安全重命名 / 分季移动 / 回收站）',
    })
  }

  return summaries
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(2)} TB`
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(0, Math.round(bytes / 1024))} KB`
}
