import { electronProviderCapabilities } from '@/features/files/adapters/providerCapabilities'
import { baiduDirectoryLocation } from '@/features/files/drive/baiduMetadata'
import { chooseTransferPaths } from '@/features/files/drive/transferEntry'
import type { Account, SourceEntry } from '@/features/sources/contracts'
import { driver } from '@/features/sources/drivers'
import { isNative, nativeCall } from '@/platform/native'
import { useFileSourcesStore } from '@/stores/fileSources'
import type {
  IncrementalUploadItem,
  IncrementalUploadResult,
  UploadConflictStrategy,
} from '../types'

/** Must stay strictly aligned with `src-tauri/src/transfer/upload.rs::PROVIDERS`. */
export const NATIVE_UPLOAD_PROVIDERS = new Set([
  'aliyun',
  'baidu',
  '123',
  '115',
  'quark',
  '139',
  '189',
  'guangya',
  'onedrive',
  'dropbox',
  'box',
  'google',
])

const VALID_CONFLICT_STRATEGIES = new Set<UploadConflictStrategy>([
  'refuse',
  'overwrite',
  'ignore',
  'auto_rename',
])

export interface UploadPlannerDeps {
  choosePaths?: (kind: 'files' | 'folders', check: () => void) => Promise<string[]>
  /** Overrides must return the complete directory, not a single page. */
  listRemote?: (account: Account, parent: string, signal?: AbortSignal) => Promise<SourceEntry[]>
  resolveBaiduLocation?: (account: Account, id: string) => Promise<string>
  enqueueUpload?: (payload: {
    accountId: string
    parent: string
    paths: string[]
    conflict: UploadConflictStrategy
  }) => Promise<string[]>
}

function baseNameOf(localPath: string): string {
  const normalized = localPath.replace(/[/\\]+$/, '')
  const sep = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return sep >= 0 ? normalized.slice(sep + 1) : normalized
}

export function normalizeUploadParent(providerId: string, rawParent?: string | null): string {
  const parent = String(rawParent || '').trim()
  if (providerId === 'baidu') {
    if (!parent || parent === '0' || parent === 'root' || parent === 'backup_root' || parent === 'baidu_root') return '/'
    return parent.startsWith('/') ? parent : `/${parent}`
  }
  if (providerId === 'dropbox') {
    if (!parent || parent === '0' || parent === 'root' || parent === '/') return ''
    return parent.startsWith('/') ? parent : `/${parent}`
  }
  if (providerId === 'aliyun' || providerId === 'alipan-open') {
    if (!parent || parent === '0') return 'root'
    return parent
  }
  if (providerId === 'pikpak') return parent
  return parent || '0'
}

export async function resolveUploadParent(
  account: Account,
  rawParent?: string | null,
  resolveBaiduLocation: (acc: Account, id: string) => Promise<string> = baiduDirectoryLocation,
): Promise<string> {
  const trimmed = String(rawParent || '').trim()
  if (account.providerId === 'baidu' && /^[1-9]\d*$/.test(trimmed)) {
    return resolveBaiduLocation(account, trimmed)
  }
  return normalizeUploadParent(account.providerId, trimmed)
}

export function isUploadSupportedAccount(account: Pick<Account, 'providerId'> | undefined | null): boolean {
  if (!account) return false
  if (!NATIVE_UPLOAD_PROVIDERS.has(account.providerId)) return false
  const caps = electronProviderCapabilities(account)
  return caps ? caps.operations['upload.local'] === true : true
}

/**
 * NA-P3.4 Incremental Deduplicating Upload Planner:
 * 1. Only accepts local paths explicitly authorized via OS picker (`chooseTransferPaths`) or pre-granted UI drop.
 * 2. Compares local filenames (and optional sizes) against the target cloud directory listing.
 * 3. Skips existing top-level files for ignore/refuse. Directories go to native
 *    recursive merge so that an existing folder never hides new child files.
 */
export async function planAndQueueIncrementalUpload(input: {
  accountId: string
  targetParentId?: string | null
  pickKind?: 'files' | 'folders'
  conflict?: UploadConflictStrategy
  /** Pre-authorized local paths (from OS dialog / drag-drop / unit tests). When omitted, opens OS dialog. */
  localPaths?: string[]
  /** Optional known byte sizes keyed by local path for stricter duplicate verification. */
  localSizesByPath?: Record<string, number>
  dryRun?: boolean
  signal?: AbortSignal
  deps?: UploadPlannerDeps
}): Promise<IncrementalUploadResult> {
  const sources = useFileSourcesStore()
  const account = sources.accounts.find(acc => acc.id === input.accountId)
  if (!account) {
    throw new Error(`未找到目标网盘账号（${input.accountId || '空'}）`)
  }
  if (!isUploadSupportedAccount(account)) {
    throw new Error(`${account.name} (${account.providerId}) 暂不支持原生本地上传能力`)
  }

  const conflict: UploadConflictStrategy =
    input.conflict && VALID_CONFLICT_STRATEGIES.has(input.conflict) ? input.conflict : 'ignore'
  const parent = await resolveUploadParent(account, input.targetParentId, input.deps?.resolveBaiduLocation)

  const checkAlive = () => {
    if (input.signal?.aborted) throw new DOMException('已取消上传规划', 'AbortError')
  }

  const choosePaths = input.deps?.choosePaths ?? chooseTransferPaths
  const selectedPaths =
    input.localPaths && input.localPaths.length > 0
      ? input.localPaths
      : await choosePaths(input.pickKind || 'files', checkAlive)
  checkAlive()

  if (!selectedPaths.length) {
    return {
      accountId: account.id,
      accountName: account.name,
      providerId: account.providerId,
      parent,
      conflict,
      toUpload: [],
      skippedExisting: [],
      queuedJobIds: [],
      dryRun: Boolean(input.dryRun),
      summary: '未选择本地文件或目录，已取消增量上传。',
    }
  }

  const listRemote =
    input.deps?.listRemote ??
    (async (acc: Account, folderId: string, signal?: AbortSignal) => {
      const remote = driver(acc)
      const entries: SourceEntry[] = []
      const seenCursors = new Set<string>()
      let cursor: string | undefined
      do {
        checkAlive()
        const page = await remote.list(acc, folderId, cursor, signal)
        checkAlive()
        entries.push(...page.entries)
        cursor = page.nextCursor
        if (cursor) {
          if (seenCursors.has(cursor)) throw new Error('上传目标目录分页游标重复，已停止规划')
          seenCursors.add(cursor)
        }
      } while (cursor)
      return entries
    })

  const remoteEntries = await listRemote(account, parent, input.signal)
  checkAlive()
  const remoteByName = new Map<string, SourceEntry>()
  for (const entry of remoteEntries) {
    remoteByName.set(entry.name.toLowerCase(), entry)
  }

  const toUpload: IncrementalUploadItem[] = []
  const skippedExisting: IncrementalUploadItem[] = []
  const seenLocal = new Set<string>()

  for (const rawPath of selectedPaths) {
    const trimmed = rawPath.trim()
    if (!trimmed || seenLocal.has(trimmed)) continue
    seenLocal.add(trimmed)

    const name = baseNameOf(trimmed)
    const size = input.localSizesByPath?.[trimmed]
    const existing = remoteByName.get(name.toLowerCase())

    // Even ignore/refuse must reach native for folders: conflicts are resolved
    // per child, not by dropping the entire selected directory here.
    const mergeDirectory = input.pickKind === 'folders' || existing?.isDirectory === true
    if (existing && !mergeDirectory) {
      const sameSize =
        typeof size === 'number' && typeof existing.size === 'number' && existing.size === size
      const shouldSkip =
        conflict === 'ignore' ||
        conflict === 'refuse' ||
        (conflict !== 'overwrite' && conflict !== 'auto_rename' && sameSize)
      if (shouldSkip) {
        skippedExisting.push({
          path: trimmed,
          name,
          size,
          reason: sameSize ? '远端已存在同名同大小文件，增量跳过' : '远端已存在同名项，按去重策略跳过',
        })
        continue
      }
    }

    toUpload.push({
      path: trimmed,
      name,
      size,
      reason: mergeDirectory ? `目录交由原生递归处理，子文件按 ${conflict} 策略处理` : existing ? `按 ${conflict} 策略上传` : '远端缺失，纳入增量上传',
    })
  }

  let queuedJobIds: string[] = []
  if (!input.dryRun && toUpload.length > 0) {
    checkAlive()
    const enqueue =
      input.deps?.enqueueUpload ??
      (async payload => {
        if (!isNative()) throw new Error('原生上传队列仅在桌面端可用')
        return nativeCall<string[]>('transfer_upload_create', payload)
      })
    queuedJobIds = await enqueue({
      accountId: account.id,
      parent,
      paths: toUpload.map(item => item.path),
      conflict,
    })
    if (!Array.isArray(queuedJobIds) || !queuedJobIds.length || queuedJobIds.some(id => typeof id !== 'string' || !id)) {
      throw new Error('上传任务创建回执无效，无法确认任务已入队')
    }
  }

  const summary =
    toUpload.length === 0
      ? `增量对比完成：全部 ${skippedExisting.length} 项在「${account.name}」目标目录中已存在，无需重复上传。`
      : input.dryRun
        ? `增量上传预览：待上传 ${toUpload.length} 项，跳过远端已有 ${skippedExisting.length} 项（冲突策略：${conflict}）。`
        : `已向「${account.name}」提交 ${toUpload.length} 项增量上传任务（跳过已有 ${skippedExisting.length} 项，任务数：${queuedJobIds.length}）。`

  return {
    accountId: account.id,
    accountName: account.name,
    providerId: account.providerId,
    parent,
    conflict,
    toUpload,
    skippedExisting,
    queuedJobIds,
    dryRun: Boolean(input.dryRun),
    summary,
  }
}
