import { useVideoCatalog, type VideoItem } from '@/features/library/catalog'
import { asAppError, nativeCall } from '@/platform/native'
import { normalizeTmdbSearchResponse } from '../tools/tmdbSearchResponse'
import {
  extractEpisodeCode,
  extractMovieTitleYear,
} from '../subagents/organizeDiff'
import {
  isHeadlessWriteSupported,
  isReadOnlyProvider,
  listAndIssueHandles,
  type NormalizedListingItem,
} from '../tools/readTools'
import type {
  AgentPlanActionRecord,
  AgentPlanPreviewItem,
  AgentResourceHandle,
  PlanCreateActionInput,
  PlanExecutionReport,
} from '../types'

export interface TmdbCandidate {
  tmdbId: number
  mediaType: 'movie' | 'tv'
  title: string
  year: string
  posterPath?: string
}

export interface MediaRepairProposal {
  itemId: string
  sourceId: string
  folderPath: string
  beforeName: string
  proposedName: string
  tmdbMatch: TmdbCandidate
}

export interface MediaRepairDiffOutput {
  title: string
  summary: string
  riskSummary: string
  unmatchedCount: number
  repairedProposals: MediaRepairProposal[]
  unresolvedItems: string[]
  writable: boolean
  capabilityNotice: string | null
  issuedHandles: AgentResourceHandle[]
  markdownReport: string
  actions: PlanCreateActionInput[]
  displayItems: AgentPlanPreviewItem[]
}

export interface MediaRepairDeps {
  getUnmatchedItems?: () => VideoItem[]
  listFolder?: typeof listAndIssueHandles
  searchTmdb?: (query: string, year?: string) => Promise<TmdbCandidate[]>
}

function splitExt(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return { base: name, ext: '' }
  return { base: name.slice(0, dot), ext: name.slice(dot + 1).toLowerCase() }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function sanitizeTitle(title: string): string {
  return title.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim()
}

async function defaultSearchTmdb(query: string, year?: string): Promise<TmdbCandidate[]> {
  const result = await nativeCall<Record<string, any>>('catalog_metadata', {
    kind: 'search',
    query,
    year: year || null,
    tmdbId: null,
    page: 1,
  })
  const rows = normalizeTmdbSearchResponse(result)
  const mapped: TmdbCandidate[] = rows.map((row: any) => ({
    tmdbId: Number(row.id),
    mediaType: row.media_type === 'movie' ? 'movie' : row.media_type === 'tv' || row.first_air_date ? 'tv' : 'movie',
    title: String(row.title || row.name || '').trim(),
    year: String(row.release_date || row.first_air_date || '').slice(0, 4),
    posterPath: typeof row.poster_path === 'string' && /^\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/.test(row.poster_path) ? row.poster_path : undefined,
  }))
  const movies = mapped.filter(item => item.mediaType === 'movie').slice(0, 5)
  const tv = mapped.filter(item => item.mediaType === 'tv').slice(0, 5)
  return [...movies, ...tv]
}

export function extractRepairSearchTitle(name: string, isEpisode: boolean): { title: string; year: string | null } {
  if (!isEpisode) return extractMovieTitleYear(name)
  const { base } = splitExt(name)
  const epCut = base.replace(/(?:^|[.\s_\-[({（【])(?:S\d{1,2}\s*[._\- ]?\s*E\d{1,3}|第\s*\d{1,3}\s*[集话話]|(?:EP|E)\d{1,3})\b.*$/i, '')
  return extractMovieTitleYear(epCut.trim() || base)
}

export async function buildMediaRepairDiffPlan(input: {
  runId: string
  sourceId?: string | null
  folderPath?: string | null
  limit?: number
  signal?: AbortSignal
  deps?: MediaRepairDeps
}): Promise<MediaRepairDiffOutput> {
  const getUnmatched =
    input.deps?.getUnmatchedItems ??
    (() => useVideoCatalog().items.filter(item => item.type === 'unmatched'))
  const listFolder = input.deps?.listFolder ?? listAndIssueHandles
  const searchTmdb = input.deps?.searchTmdb ?? defaultSearchTmdb

  const maxItems = Math.min(30, Math.max(1, input.limit ?? 15))
  const allUnmatched = getUnmatched().filter(item => {
    if (input.sourceId && item.sourceId !== input.sourceId) return false
    if (input.folderPath != null && item.folderPath !== input.folderPath) return false
    return true
  })

  const selected = allUnmatched.slice(0, maxItems)
  if (selected.length === 0) {
    return {
      title: '媒体库未匹配自愈',
      summary: '当前范围内没有需要修复的未匹配（unmatched）媒体条目',
      riskSummary: '无写入动作',
      unmatchedCount: 0,
      repairedProposals: [],
      unresolvedItems: [],
      writable: false,
      capabilityNotice: null,
      issuedHandles: [],
      markdownReport: '### 媒体库未匹配自愈\n- 当前范围内未检测到 `unmatched` 条目，媒体库命名状态良好。',
      actions: [],
      displayItems: [],
    }
  }

  // Group unmatched entries by (sourceId, folderPath) to issue real handles once per folder.
  const folderGroups = new Map<string, { sourceId: string; folderPath: string; entries: VideoItem[] }>()
  for (const item of selected) {
    const folder = item.folderPath || ''
    const key = `${item.sourceId}::${folder}`
    const existing = folderGroups.get(key)
    if (existing) existing.entries.push(item)
    else folderGroups.set(key, { sourceId: item.sourceId, folderPath: folder, entries: [item] })
  }

  const tmdbCache = new Map<string, TmdbCandidate[]>()
  const issuedHandles: AgentResourceHandle[] = []
  const repairedProposals: MediaRepairProposal[] = []
  const unresolvedItems: string[] = []
  const actions: PlanCreateActionInput[] = []
  const displayItems: AgentPlanPreviewItem[] = []
  const blockedProviders = new Set<string>()

  for (const group of folderGroups.values()) {
    input.signal?.throwIfAborted()
    let listing: Awaited<ReturnType<typeof listAndIssueHandles>>
    try {
      listing = await listFolder({
        runId: input.runId,
        sourceId: group.sourceId,
        folderId: group.folderPath,
        signal: input.signal,
      })
    } catch {
      for (const entry of group.entries) {
        unresolvedItems.push(`${entry.fileName}（目录读取失败）`)
      }
      continue
    }

    issuedHandles.push(...listing.handles)
    const writable = !isReadOnlyProvider(listing.providerId) && isHeadlessWriteSupported(listing.providerId)
    if (!writable) blockedProviders.add(listing.providerId)

    const byFileId = new Map<string, NormalizedListingItem>()
    const byName = new Map<string, NormalizedListingItem>()
    for (const row of listing.items) {
      byFileId.set(row.fileId, row)
      byName.set(row.name.toLowerCase(), row)
    }
    const usedNames = new Set(listing.items.map(row => row.name.toLowerCase()))
    const driveId = listing.items[0]?.driveId || group.sourceId
    const scopeJson = JSON.stringify({
      sourceId: group.sourceId,
      providerId: listing.providerId,
      driveId,
      parentId: listing.folderId,
    })

    for (const item of group.entries) {
      input.signal?.throwIfAborted()
      const handleItem = byFileId.get(item.fileId) || byName.get(item.fileName.toLowerCase())
      if (!handleItem?.handleId) {
        unresolvedItems.push(`${item.fileName}（未在目标目录匹配到实时句柄）`)
        continue
      }

      // Catalog names may lag a rename/Undo. Search from the freshly listed file.
      const episodeInfo = extractEpisodeCode(handleItem.name)
      const parsedTitleYear = extractRepairSearchTitle(handleItem.name, Boolean(episodeInfo))
      const searchKey = `${parsedTitleYear.title.toLowerCase()}|${parsedTitleYear.year || ''}`

      let candidates = tmdbCache.get(searchKey)
      if (!candidates) {
        try {
          candidates = await searchTmdb(parsedTitleYear.title, parsedTitleYear.year || undefined)
        } catch (error) {
          input.signal?.throwIfAborted()
          unresolvedItems.push(`${item.fileName}（TMDB 搜索失败：${asAppError(error).message}）`)
          continue
        }
        tmdbCache.set(searchKey, candidates)
      }

      const matchingYear = parsedTitleYear.year
        ? candidates.filter(c => c.year === parsedTitleYear.year)
        : candidates
      const best = matchingYear.find(c => c.mediaType === (episodeInfo ? 'tv' : 'movie'))

      if (!best || !best.title) {
        unresolvedItems.push(`${item.fileName}（TMDB 未命中「${parsedTitleYear.title}」）`)
        continue
      }

      const { ext } = splitExt(handleItem.name)
      const safeTitle = sanitizeTitle(best.title)
      const yearPart = best.year ? ` (${best.year})` : ''
      const proposedName = episodeInfo
        ? `${safeTitle}${yearPart} - S${pad2(episodeInfo.season)}E${pad2(episodeInfo.episode)}${ext ? `.${ext}` : ''}`
        : `${safeTitle}${yearPart}${ext ? `.${ext}` : ''}`

      if (
        proposedName.toLowerCase() === handleItem.name.toLowerCase() ||
        usedNames.has(proposedName.toLowerCase())
      ) {
        unresolvedItems.push(`${item.fileName}（已是规范名或目标名冲突）`)
        continue
      }

      usedNames.add(proposedName.toLowerCase())
      repairedProposals.push({
        itemId: item.id,
        sourceId: group.sourceId,
        folderPath: listing.folderId,
        beforeName: handleItem.name,
        proposedName,
        tmdbMatch: best,
      })

      displayItems.push({
        actionType: 'rename',
        handleId: handleItem.handleId,
        targetLabel: handleItem.name,
        proposedSummary: `自愈重命名：${handleItem.name} → ${proposedName}（TMDB #${best.tmdbId}，执行后自动重扫该目录）`,
        riskLevel: 'L2',
        allowed: writable,
        blockedReason: writable ? null : `${listing.providerId} 不支持无界面写入`,
      })

      if (writable) {
        actions.push({
          kind: 'rename',
          permissionLevel: 'L2',
          selectedByUser: true,
          sourceHandleId: handleItem.handleId,
          targetScopeJson: scopeJson,
          paramsJson: JSON.stringify({
            fileId: handleItem.fileId,
            newName: proposedName,
            beforeName: handleItem.name,
            tmdbId: best.tmdbId,
            mediaType: best.mediaType,
            rescanScope: {
              sourceId: group.sourceId,
              folderPath: listing.folderId,
              local: item.local,
            },
          }),
          idempotencyKey: `${input.runId}:media-repair:${handleItem.fileId}:${proposedName}`,
        })
      }
    }
  }

  const capabilityNotice = blockedProviders.size
    ? `部分来源（${[...blockedProviders].join('、')}）为只读或暂不支持无界面写盘，仅提供预览。`
    : null

  const md = [
    `### 媒体库未匹配自愈方案`,
    `- 扫描到 \`unmatched\` 条目：**${allUnmatched.length}** 条（本批处理 ${selected.length} 条）`,
    `- 匹配 TMDB 并生成 L2 规范重命名 Diff：**${repairedProposals.length}** 条（批准执行后将自动触发单目录媒体库重扫）`,
  ]
  if (repairedProposals.length > 0) {
    md.push('', '#### 建议修复项')
    for (const p of repairedProposals) {
      md.push(`- \`${p.beforeName}\` → **${p.proposedName}**（TMDB \`${p.tmdbMatch.mediaType}#${p.tmdbMatch.tmdbId}\`）`)
    }
  }
  if (unresolvedItems.length > 0) {
    md.push('', '#### 暂未自动匹配的条目')
    for (const note of unresolvedItems.slice(0, 8)) {
      md.push(`- ${note}`)
    }
  }

  return {
    title: '媒体库未匹配自愈',
    summary: `检查 ${selected.length} 条未匹配媒体，命中 TMDB 生成 ${repairedProposals.length} 条重命名修复 Diff（批准执行后自动重扫）`,
    riskSummary: actions.length
      ? `含 ${actions.length} 条 L2 规范重命名（支持 Undo），执行成功后自动触发单目录重扫入库`
      : '无可执行写入动作',
    unmatchedCount: allUnmatched.length,
    repairedProposals,
    unresolvedItems,
    writable: actions.length > 0,
    capabilityNotice,
    issuedHandles,
    markdownReport: md.join('\n'),
    actions,
    displayItems,
  }
}

export interface MediaRescanResult {
  rescannedScopes: Array<{ sourceId: string; folderPath: string }>
  errors: string[]
}

/**
 * Post-execution hook: after an approved Media Repair plan executes, automatically trigger
 * single-folder catalog rescan (`catalog.scanFolder`) for every succeeded action carrying `rescanScope`.
 */
export async function triggerPostExecuteMediaRescan(
  actions: AgentPlanActionRecord[],
  report: PlanExecutionReport,
  scanFolderFn?: (sourceId: string, folderPath: string) => Promise<unknown>,
): Promise<MediaRescanResult> {
  const succeededIds = new Set(
    report.receipts.filter(r => r.status === 'succeeded').map(r => r.actionId),
  )
  if (!succeededIds.size) return { rescannedScopes: [], errors: [] }

  const uniqueScopes = new Map<string, { sourceId: string; folderPath: string }>()
  for (const action of actions) {
    if (!succeededIds.has(action.id)) continue
    try {
      const parsed = JSON.parse(action.paramsJson || '{}') as {
        rescanScope?: { sourceId?: string; folderPath?: string }
      }
      const sourceId = parsed.rescanScope?.sourceId?.trim()
      if (!sourceId) continue
      const folderPath = parsed.rescanScope?.folderPath ?? ''
      uniqueScopes.set(`${sourceId}::${folderPath}`, { sourceId, folderPath })
    } catch {
      // Ignore non-JSON params.
    }
  }

  if (!uniqueScopes.size) return { rescannedScopes: [], errors: [] }

  const runScan =
    scanFolderFn ?? ((sourceId: string, folderPath: string) => useVideoCatalog().scanFolder(sourceId, folderPath))

  const rescannedScopes: Array<{ sourceId: string; folderPath: string }> = []
  const errors: string[] = []
  for (const scope of uniqueScopes.values()) {
    try {
      await runScan(scope.sourceId, scope.folderPath)
      rescannedScopes.push(scope)
    } catch (error) {
      errors.push(`${scope.sourceId}:${scope.folderPath} — ${asAppError(error).message}`)
    }
  }
  return { rescannedScopes, errors }
}
