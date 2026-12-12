import { watch } from 'vue'
import { useFileSourcesStore } from '@/stores/fileSources'
import { driver } from '@/features/sources/drivers'
import { providers, type Account, type SourceEntry, type SourceDriver } from '@/features/sources/contracts'
import { json } from '@/features/sources/transport'
import { aliDirectoryEntry } from '@/features/files/drive/aliDirectoryModel'

export interface GlobalSearchResult {
  id: string
  name: string
  ext: string
  size: number
  isDir: boolean
  file_id: string
  parent_file_id: string
  drive_id: string
  user_id: string
  source: 'cloud' | 'media_server'
  provider: string
  providerName: string
  userName: string
  icon: string
  mediaServerId?: string
  itemType?: string
  poster?: string
  path?: string
}

export interface GlobalSearchDriveTarget { userId: string; driveId: string }
export interface SearchSourceIssue { accountId: string; name: string; reason: 'unsupported' | 'failed' }
export class GlobalSearchError extends Error {
  constructor(readonly issues: SearchSourceIssue[], readonly results: GlobalSearchResult[]) {
    super('部分来源搜索失败')
    this.name = 'GlobalSearchError'
  }
}

export interface SearchOptions {
  platforms?: string[]
  targets?: GlobalSearchDriveTarget[]
  includeMediaServers?: boolean
  signal?: AbortSignal
  onUpdate?: (items: GlobalSearchResult[]) => void
}

function isMediaServer(account: Account) {
  return ['jellyfin', 'emby', 'plex'].includes(account.providerId)
}

const usesAliSearch = (account: Account) => account.providerId === 'aliyun' || account.providerId === 'alipan-open'

// Local folders live in FileSourcesSnapshot, not the account search engine. Keep
// scope UI, API filtering, and optional-driver support on the same query plan.
export function planGlobalSearchSources(accounts: readonly Account[], opts: Pick<SearchOptions, 'platforms'|'targets'|'includeMediaServers'> = {}) {
  return accounts.filter(account =>
    account.providerId !== 'boxplayer'
    && (!opts.platforms?.length || opts.platforms.includes(account.providerId))
    && (!opts.targets?.length || opts.targets.some(target => target.userId === account.id))
    && (opts.includeMediaServers !== false || !isMediaServer(account))
  ).map(account => {
    let protocol: SourceDriver | undefined
    try { protocol = driver(account) } catch { /* Unknown drivers are browse-only here. */ }
    return {account, protocol, searchable: !!protocol && (usesAliSearch(account) || typeof protocol.search === 'function')}
  })
}

function result(account: Account, row: SourceEntry): GlobalSearchResult {
  const model = row.electronModel as Record<string, unknown> | undefined
  const server = isMediaServer(account)
  return {
    id: JSON.stringify([account.id, row.id]),
    name: row.name,
    ext: row.name.split('.').at(-1) || '',
    size: row.size,
    isDir: row.isDirectory,
    file_id: row.id,
    parent_file_id: String(model?.parent_file_id || ''),
    drive_id: account.id,
    user_id: account.id,
    source: server ? 'media_server' : 'cloud',
    provider: account.providerId,
    providerName: providers.find(([key]) => key === account.providerId)?.[1] || account.providerId,
    userName: account.name,
    icon: String(model?.icon || 'iconfile-folder'),
    mediaServerId: server ? account.id : undefined,
    itemType: row.serverType,
    poster: row.thumbnail,
  }
}

function checkCancellation(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
}

async function searchAccount(
  account: Account,
  protocol: SourceDriver,
  keyword: string,
  targets: SearchOptions['targets'],
  signal: AbortSignal,
  onPage: (entries: SourceEntry[]) => void,
) {
  checkCancellation(signal)
  if (usesAliSearch(account)) {
    const roots = await protocol.list(account, '', undefined, signal)
    checkCancellation(signal)
    const allowed = new Set(targets?.filter(target => target.userId === account.id).map(target => target.driveId))
    const open = account.providerId === 'alipan-open'
    const endpoint = open ? 'https://openapi.alipan.com/adrive/v1.0/openFile/search' : 'https://api.aliyundrive.com/adrive/v3/file/search'
    for (const root of roots.entries) {
      const {driveId} = JSON.parse(root.id) as {driveId: string}
      if (allowed.size && !allowed.has(driveId)) continue
      let marker = ''
      const seen = new Set<string>()
      do {
        checkCancellation(signal)
        const data = await json<{items: unknown[]; code?: string; next_marker?: string}>(account, 'POST', endpoint, {
          drive_id: driveId, query: 'name match ' + JSON.stringify(keyword), limit: 100, marker, order_by: 'name ASC',
        }, undefined, {}, signal)
        checkCancellation(signal)
        if (data.code || !Array.isArray(data.items)) throw Error('阿里搜索响应无效')
        marker = data.next_marker || ''
        if (marker) {
          if (seen.has(marker) || seen.size >= 100) throw Error('阿里搜索分页响应无效')
          seen.add(marker)
        }
        onPage(data.items.map(item => {
          const parent = (item as {parent_file_id?: unknown} | null)?.parent_file_id
          if (typeof parent !== 'string' || !parent) throw Error('阿里搜索项目缺少父目录')
          return aliDirectoryEntry(account, driveId, parent, item)
        }))
      } while (marker)
    }
    return
  }

  if (!protocol.search) throw Error('此来源不支持文件搜索')
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    checkCancellation(signal)
    const page = await protocol.search(account, keyword, cursor, signal)
    checkCancellation(signal)
    cursor = page.nextCursor
    if (cursor) {
      if (seen.has(cursor) || seen.size >= 100) throw Error('搜索分页响应无效')
      seen.add(cursor)
    }
    onPage(page.entries)
  } while (cursor)
}

export async function searchAllDrives(keyword: string, opts: SearchOptions = {}): Promise<GlobalSearchResult[]> {
  const query = keyword.trim()
  if (query.length < 2) return []
  checkCancellation(opts.signal)
  const store = useFileSourcesStore()
  const plan = planGlobalSearchSources(store.accounts, opts)
  const sources = plan.filter(source => source.searchable).map(source => ({
    account: source.account, protocol: source.protocol!,
    identity: JSON.stringify(source.account),
    controller: new AbortController(),
  }))
  const hits = new Map<string, Map<string, GlobalSearchResult>>()
  const issues = new Map<string, SearchSourceIssue>(plan.filter(source => !source.searchable).map(({account}) => [account.id, {accountId:account.id,name:account.name,reason:'unsupported'}]))
  let snapshot: GlobalSearchResult[] = []
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (!dirty || opts.signal?.aborted) return
    dirty = false
    snapshot = Array.from(hits.values()).flatMap(source => Array.from(source.values()))
    opts.onUpdate?.(snapshot)
  }

  function updated(immediate = false) {
    dirty = true
    if (!opts.onUpdate || opts.signal?.aborted) return
    // Show the first page at once and combine bursts of subsequent pages into one UI update.
    if (immediate || !snapshot.length) flush()
    else timer ??= setTimeout(flush, 64)
  }

  const stopWatching = watch(
    () => store.accounts.map(account => [account.id, JSON.stringify(account)] as const),
    accounts => {
      const current = new Map(accounts)
      let removedHits = false
      for (const source of sources) {
        const { account, controller, identity } = source
        if (controller.signal.aborted || current.get(account.id) === identity) continue
        controller.abort()
        issues.set(account.id, {accountId: account.id, name: account.name, reason: 'failed'})
        if (hits.delete(account.id)) removedHits = true
      }
      if (removedHits) updated(true)
    },
    {flush: 'sync'},
  )

  const cancel = () => {
    clearTimeout(timer)
    for (const source of sources) source.controller.abort()
  }
  opts.signal?.addEventListener('abort', cancel, {once: true})

  let next = 0
  try {
    await Promise.all(Array.from({length: Math.min(3, sources.length)}, async () => {
      while (next < sources.length) {
        checkCancellation(opts.signal)
        const { account, protocol, controller } = sources[next++]!
        const signal = controller.signal
        if (signal.aborted) continue
        try {
          await searchAccount(account, protocol, query, opts.targets, signal, entries => {
            let sourceHits = hits.get(account.id)
            let changed = false
            for (const entry of entries) {
              if (sourceHits?.has(entry.id)) continue
              if (!sourceHits) {
                sourceHits = new Map()
                hits.set(account.id, sourceHits)
              }
              sourceHits.set(entry.id, result(account, entry))
              changed = true
            }
            if (changed) updated()
          })
        } catch (error) {
          checkCancellation(opts.signal)
          if (signal.aborted) continue
          issues.set(account.id, {
            accountId: account.id,
            name: account.name,
            reason: (error as Error).message === '此来源不支持文件搜索' ? 'unsupported' : 'failed',
          })
        }
      }
    }))
    checkCancellation(opts.signal)
    flush()
    if (issues.size) throw new GlobalSearchError([...issues.values()], snapshot)
    return snapshot
  } finally {
    stopWatching()
    opts.signal?.removeEventListener('abort', cancel)
    clearTimeout(timer)
  }
}

export function searchResultGroupTitle(result: GlobalSearchResult) {
  return result.source === 'media_server' ? result.providerName : `${result.providerName} · ${result.userName}`
}
