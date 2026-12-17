import { publicSearchGroups } from '../tools/publicSearchSummary'
import {shareImportTool,openShareImport} from '../tools/shareImport'
import {panhubSaveShareTool,openPanHubShareSave} from '../tools/panhubSaveShare'
import { createMediaAcquisitionRun } from '@/features/media/electron/services/mediaAcquisition/client'
import {
  normalizeMediaAcquisitionPlatform,
  normalizeMediaAcquisitionRootFolder,
} from '@/features/media/electron/services/mediaAcquisition/capabilities'
import Config from '@/features/media/electron/config'
import { createPanHubFetch, searchPanHubStream } from '@/features/media/electron/utils/panHubSearch'
import type {
  CreateMediaAcquisitionRunInput,
  MediaAcquisitionNotification,
  MediaAcquisitionRunView,
  MediaAcquisitionTrackingItem,
} from '@shared/types/mediaAcquisition'
import { driver } from '@/features/sources/drivers'
import { isNative, nativeCall } from '@/platform/native'
import { intelligenceFetch } from '@/features/intelligence/streamFetch'
import { useFileSourcesStore } from '@/stores/fileSources'
import {
  createAgentPlan,
  createRelayJob,
  issueAgentHandles,
  resolveAgentHandle,
  searchLocalIndex,
  validatePlanPreview,
  wrapUntrustedToolResult,
} from '../agentClient'
import { buildHygieneDiffPlan } from '../recipes/hygieneRecipe'
import { buildMediaRepairDiffPlan } from '../recipes/mediaRepairRecipe'
import { resolveDirectoryLocation } from '../tools/directoryHandle'
import { analyzeDocumentsForAgent, sha256Hex } from '../subagents/docInsight'
import { normalizeTmdbSearchResponse } from '../tools/tmdbSearchResponse'
import { buildOrganizeDiffPlan } from '../subagents/organizeDiff'
import {
  listAndIssueHandles,
  queryMultiDriveSpace,
  searchCrossDriveWithHandles,
} from '../tools/readTools'
import { inspectShareLinkTree } from '../tools/shareInspect'
import { queueConditionalBatchDownload } from '../tools/transferBridge'
import { planAndQueueIncrementalUpload, resolveUploadParent } from '../tools/uploadPlanner'
import type {
  AgentContextSnapshot,
  AgentMemoryItemView,
  AgentPlanPreviewItem,
  AgentResourceHandle,
  BatchDownloadCandidate,
  HandleIssueItem,
  IncrementalUploadResult,
  OrganizeRecipeKind,
  PlanCreateReceipt,
  PlanPreviewReceipt,
  PlatformCapabilityItem,
  QueuedDownloadBatch,
  RejectedResourceView,
  SecondaryDriveTargetInput,
  StagingCleanupReport,
  UploadConflictStrategy,
  WorkMessageView,
} from '../types'
import type { AgentToolDefinition } from './modelResolver'

export async function boxplayerRpc<T>(method: string, args?: unknown): Promise<T> {
  return nativeCall<T>('boxplayer_request', { method, args: args ?? {} })
}

export const scoutRpc = {
  createRun: (input: CreateMediaAcquisitionRunInput & { secondaryTargets?: SecondaryDriveTargetInput[] }) =>
    createMediaAcquisitionRun(input as CreateMediaAcquisitionRunInput),
  listRuns: (limit = 30) => boxplayerRpc<MediaAcquisitionRunView[]>('listRuns', { limit }),
  listTracking: () => boxplayerRpc<MediaAcquisitionTrackingItem[]>('listTracking', {}),
  listNotifications: (limit = 30) => boxplayerRpc<MediaAcquisitionNotification[]>('listNotifications', { limit }),
  cancelRun: (id: string) => boxplayerRpc<boolean>('cancelRun', { id }),
  endTracking: (id: string) => boxplayerRpc<boolean>('endTracking', { id }),
  patrol: () => boxplayerRpc<void>('patrol', {}),
  submitReplaceRequest: (input: { titleKey: string; drive?: string; body: string; episodeTags?: string[]; force?: boolean }) =>
    boxplayerRpc<{ titleKey: string; drive: string; messageId: string; status: string }>('submitReplaceRequest', input),
  listWorkMessages: (input: { titleKey: string; drive?: string }) =>
    boxplayerRpc<WorkMessageView[]>('listWorkMessages', input),
  listRejectedResources: (input: { titleKey: string }) =>
    boxplayerRpc<RejectedResourceView[]>('listRejectedResources', input),
  listAgentMemories: (input?: { scope?: 'title' | 'global'; titleKey?: string }) =>
    boxplayerRpc<AgentMemoryItemView[]>('listAgentMemories', input || {}),
  deleteAgentMemory: (input: { scope: 'title' | 'global'; titleKey?: string; name: string }) =>
    boxplayerRpc<boolean>('deleteAgentMemory', input),
  cleanStaging: (input?: { targetId?: string }) =>
    boxplayerRpc<StagingCleanupReport>('cleanStaging', input || {}),
  platformCapabilities: () => boxplayerRpc<PlatformCapabilityItem[]>('platformCapabilities', {}),
}

export interface AgentToolExecutionResult {
  wrappedPayload: string
  summary: string
  markdownReport?: string
  documentReferences?: Array<{ fileName: string; location: string; sectionTitle: string; snippet: string }>
  mediaReferences?: Array<{ tmdbId: number; mediaType: 'movie' | 'tv'; title: string; year: string; posterPath?: string; beforeName?: string; proposedName?: string }>
  issuedHandles?: AgentResourceHandle[]
  planPreview?: { summary: string; items: AgentPlanPreviewItem[]; receipt: PlanPreviewReceipt }
  planCreated?: PlanCreateReceipt
  downloadBatch?: QueuedDownloadBatch
  uploadResult?: IncrementalUploadResult
}

export interface AgentToolRuntimeContext {
  runId: string
  contextSnapshot: AgentContextSnapshot | null
  signal?: AbortSignal
}

export const AGENT_TOOL_DEFINITIONS: AgentToolDefinition[] = [
  shareImportTool,
  panhubSaveShareTool,
  {
    name: 'get_active_context',
    description: '读取当前目录上下文及已连接来源列表 connectedSources（仅ID、名称、协议）。指定其他来源时从该列表取得真实sourceId；锁定目录不限制查询其他已连接来源。',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'source_list_directory',
    description: '读取指定来源目录的一层子项并更新本地索引；每次最多展示60项，totalEntries表示本次读取的条数，nextOffset用于读取后续条目。truncated为true时只能描述已展示条目的属性，不可推断未展示条目或声称整个目录均满足某条件。entryKey仅标识来源、盘和文件对象，可识别列举结果中的同一对象；它不是内容哈希，不能判断文件内容相同，不能作为写入幂等键或代替实时预检。handleId每次重签，不能跨次去重；目录变化时分页可能重漏，去重不能保证完整。进入返回的子目录时传 folderHandleId，禁止猜目录ID；不触发网盘修改。',
    parameters: {
      type: 'object',
      properties: {
        sourceId: { type: 'string', description: '目标来源账号 ID' },
        folderId: { type: 'string', description: '目录 ID 或相对路径；留空为根目录' },
        folderHandleId: { type: 'string', description: '当前任务目录或搜索结果中 isDir=true 的 handleId；进入子目录优先使用此参数' },
        offset: { type: 'number', description: '从第几个条目开始读取，默认0；使用上次返回的nextOffset翻页' },
      },
      required: ['sourceId'],
    },
  },
  {
    name: 'source_search_drive',
    description: '在支持搜索协议的网盘账号中只读检索关键词并返回带有 ScopedHandle 的命中项。',
    parameters: {
      type: 'object',
      properties: {
        sourceId: { type: 'string' },
        query: { type: 'string' },
      },
      required: ['sourceId', 'query'],
    },
  },
  {
    name: 'source_cross_search',
    description: '跨多个已连接网盘聚合只读检索关键词，并返回每个命中的真实 ScopedHandle（A2）。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        sourceIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['query'],
    },
  },
  {
    name: 'source_space_overview',
    description: '查询各已连接网盘剩余容量与本机来源可写状态。status=query_failed 表示已接入但本次查询失败，不代表不支持；容量及账号鉴权状态均不能由该失败推断。',
    parameters: {
      type: 'object',
      properties: {
        sourceIds: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'share_inspect_tree',
    description: '只读检验阿里云盘 / 夸克 / 光鸭分享链接是否存活并预览内部文件列表与视频数量（A3）。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        password: { type: 'string' },
        folderId: { type: 'string' },
      },
      required: ['url'],
    },
  },
  {
    name: 'organize_generate_diff',
    description: '调用本地规则引擎扫描指定来源目录，生成可勾选审批的 Staging Diff 整理计划（剧集分季/电影归档/重命名/L3回收站清理），持久化 plan_hash 供人工批准后执行。单次最多处理 120 个目录条目，unexaminedEntries 大于 0 表示其余条目未纳入，不能称为全目录整理。',
    parameters: {
      type: 'object',
      properties: {
        sourceId: { type: 'string' },
        folderId: { type: 'string' },
        folderName: { type: 'string' },
        recipe: {
          type: 'string',
          enum: ['organize_tv', 'archive_movies', 'clean_junk', 'rename_episodes'],
        },
        showTitleOverride: { type: 'string' },
      },
      required: ['sourceId', 'recipe'],
    },
  },
  {
    name: 'transfer_queue_downloads',
    description: '使用当前 run 的资源 handleId 将网盘文件或目录批量加入原生下载队列；从 source_list_directory 等结果获取 handleId，禁止猜测原始 fileId。文件身份由原生解析并校验，下载目录必须获授权。',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string' },
        destination: { type: 'string' },
        candidates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sourceId: { type: 'string' },
              handleId: { type: 'string' },
              name: { type: 'string' },
              isDir: { type: 'boolean' },
              size: { type: 'number' },
            },
            required: ['handleId'],
          },
        },
      },
      required: ['accountId', 'candidates'],
    },
  },
  {
    name: 'doc_insight_analyze',
    description: '读取所选或当前目录下的 PDF/DOCX/EPUB/TXT/MD 文档（严守 200 MiB 上限与 SHA-256 核验，零 Embedding 词法检索兼容全部 BYOK 模型），生成内容摘要、跨文件问答片段与可选 L2 重命名 Diff。最多从目录窗口选 10 份文档；unexaminedEntries 是窗口外目录条目数，不是窗口内未读文档数，omittedDocumentsInWindow 是窗口内超出文档限额的数量，二者不可混同。',
    parameters: {
      type: 'object',
      properties: {
        sourceId: { type: 'string' },
        folderId: { type: 'string' },
        question: { type: 'string', description: '可选：多文档问答或检索关键词' },
        selectedFileIds: { type: 'array', items: { type: 'string' }, description: '当前目录文件的 handleId 或原始文件 ID。' },
        generateRenameDiff: { type: 'boolean' },
      },
      required: ['sourceId'],
    },
  },
  {
    name: 'recipe_hygiene_scan',
    description: '对当前目录执行资产体检：按内容哈希检测重复文件（保留最新/最大项）、审计超大文件与空目录；仅在支持回收站（trash.move）的来源生成默认未勾选的 L3 移入回收站 Diff，绝不触发 L4 永久删除。单次最多纳入 120 条、计算 32 个文件哈希、核验 12 个子目录；unexaminedEntries 大于 0 或完整性为 false 时不能声称检查完成，重复执行不会自动覆盖后续条目。',
    parameters: {
      type: 'object',
      properties: {
        sourceId: { type: 'string' },
        folderId: { type: 'string' },
        folderName: { type: 'string' },
        largeFileThresholdGiB: { type: 'number' },
      },
      required: ['sourceId'],
    },
  },
  {
    name: 'recipe_media_repair',
    description: '检查媒体库中的 unmatched（未匹配）视频条目，结合 TMDB 元数据生成规范重命名 L2 Diff；批准执行后自动触发对应单目录媒体库重扫。',
    parameters: {
      type: 'object',
      properties: {
        sourceId: { type: 'string' },
        folderPath: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'transfer_plan_upload',
    description: '通过原生系统文件选择器授权本地文件或文件夹，与目标网盘目录对比跳过已有重复项，仅将差量文件提交给原生 M6 上传引擎（transfer_upload_create）。',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string' },
        targetParentId: { type: 'string' },
        pickKind: { type: 'string', enum: ['files', 'folders'] },
        conflict: { type: 'string', enum: ['ignore', 'refuse', 'overwrite', 'auto_rename'] },
        dryRun: { type: 'boolean' },
      },
      required: ['accountId'],
    },
  },
  {
    name: 'source_local_index_search',
    description: '在本地 SQLite FTS5 目录快照索引中全文检索已缓存的网盘文件；totalIndexed 是所有来源的索引总条数，不是当前来源数量。L0只读，写前仍需实时 Pre-flight 核对。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        sourceId: { type: 'string' },
        ext: { type: 'string' },
        minSize: { type: 'number' },
        limit: { type: 'number' },
      },
      required: ['query'],
    },
  },
  {
    name: 'transfer_create_relay',
    description: '使用当前 run 的 sourceHandleId 发起跨盘/跨账号文件搬运；从 source_list_directory 等结果获取 handleId，禁止猜测原始 fileId。源账号必须与句柄一致，名称与大小由原生句柄确定，目录不可搬运。源盘下载到受控缓存后校验并上传目标盘。',
    parameters: {
      type: 'object',
      properties: {
        sourceAccountId: { type: 'string' },
        sourceHandleId: { type: 'string' },
        sourceName: { type: 'string' },
        expectedSize: { type: 'number' },
        expectedSha256: { type: 'string' },
        targetAccountId: { type: 'string' },
        targetParentId: { type: 'string' },
        conflict: { type: 'string', enum: ['ignore', 'refuse', 'overwrite', 'auto_rename'] },
      },
      required: ['sourceAccountId', 'sourceHandleId', 'targetAccountId', 'targetParentId'],
    },
  },
  {
    name: 'tmdb_search',
    description: '通过 TMDB 搜索电影或剧集官方元数据（title / tmdbId / year / type）。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        year: { type: 'string' },
      },
      required: ['query'],
    },
  },
  {
    name: 'panhub_search',
    description: '通过 PanHub 只读聚合检索影视网盘公开分享线索（受 Pro 权限与网络可用性约束）。',
    parameters: {
      type: 'object',
      properties: {
        keyword: { type: 'string' },
      },
      required: ['keyword'],
    },
  },
  {
    name: 'scout_status_overview',
    description: '查询 MediaScout 自动获取任务队列、追更列表、通知与各网盘支持矩阵（L0 只读）。',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'scout_create_run',
    description: '将影视自动找源、网盘转存、字幕刮削与追更入库委托给 MediaScout 流水线执行（L1，支持多盘优先级备选 targets）。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['download', 'track', 'reserve'], description: 'download：单次获取，不自动续更；track：获取后持续巡检；reserve：电影预定，上映后单次获取。未上映电影始终等待上映。' },
        tmdbId: { type: 'number' },
        type: { type: 'string', enum: ['movie', 'tv'] },
        title: { type: 'string' },
        year: { type: 'number' },
        targetSourceId: { type: 'string' },
        targetFolderId: { type: 'string' },
        secondarySourceIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['mode', 'tmdbId', 'type', 'title'],
    },
  },
  {
    name: 'scout_submit_replace_request',
    description: '提交替换现有视频的坏源/字幕不对/换高清工单（L1，会拒绝并替换原视频）；仅补字幕、保留原视频的请求不可调用，当前明确不支持此操作。',
    parameters: {
      type: 'object',
      properties: {
        titleKey: { type: 'string', description: '如 tmdb_tv_123 或 tmdb_movie_456' },
        drive: { type: 'string' },
        body: { type: 'string' },
        episodeTags: { type: 'array', items: { type: 'string' }, description: '如 ["S01E03"]' },
      },
      required: ['titleKey', 'body'],
    },
  },
  {
    name: 'scout_list_memories',
    description: '查询 MediaScout 对当前作品或全局积累的经验记忆与已被拉黑的坏源（L0）。',
    parameters: {
      type: 'object',
      properties: {
        titleKey: { type: 'string' },
      },
    },
  },
  {
    name: 'scout_clean_staging',
    description: '清理异常残留的 staging-* 暂存目录或调度恢复任务（L1 暂存治理）。',
    parameters: {
      type: 'object',
      properties: {
        targetId: { type: 'string' },
      },
    },
  },
  {
    name: 'plan_preview_dry_run',
    description: '生成仅预览方案（NA-P1 阶段不提供写入执行；系统将强制拦截 L4 高危动作并校验真实 Handle）。',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              actionType: { type: 'string' },
              riskLevel: { type: 'string', enum: ['L0', 'L1', 'L2', 'L3', 'L4'] },
              handleId: { type: 'string' },
              targetLabel: { type: 'string' },
              proposedSummary: { type: 'string' },
            },
            required: ['actionType', 'riskLevel', 'proposedSummary'],
          },
        },
      },
      required: ['summary', 'items'],
    },
  },
]

function summarizeEntries(entries: Array<{ name: string; isDir: boolean; size?: number; handleId?: string; entryKey?: string }>) {
  return entries.slice(0, 60).map(item => ({
    handleId: item.handleId,
    entryKey: item.entryKey,
    name: item.name,
    isDir: item.isDir,
    size: item.size,
  }))
}

// Model tools accept scoped handles only. Raw-ID UI actions use transferBridge directly.
async function resolveTransferHandle(runId: string, handleId: unknown, accountId: string): Promise<AgentResourceHandle> {
  if (typeof handleId !== 'string' || !handleId.startsWith('hdl_')) {
    throw new Error('请使用当前任务目录或搜索结果中的资源句柄 handleId，不能直接传入文件 ID')
  }
  const handle = await resolveAgentHandle(runId, handleId)
  if (handle.handleId !== handleId || handle.runId !== runId) {
    throw new Error('资源句柄不属于当前任务，请重新列出来源文件')
  }
  if (handle.sourceId !== accountId || handle.accountId !== accountId) {
    throw new Error('源账号与资源句柄不匹配，已拒绝传输')
  }
  const account = useFileSourcesStore().accounts.find(item => item.id === accountId && item.providerId !== 'boxplayer')
  if (!account || account.providerId !== handle.providerId) {
    throw new Error('资源句柄的来源或提供商已变更，请重新列出来源文件')
  }
  if (!handle.fileId || handle.fileId.startsWith('hdl_') || !handle.name || !Number.isSafeInteger(handle.size) || handle.size < 0) {
    throw new Error('资源句柄的文件信息无效，请重新列出来源文件')
  }
  return handle
}

function verifyTransferMetadata(handle: AgentResourceHandle, name: unknown, size: unknown): void {
  if (name !== undefined && name !== handle.name) throw new Error('文件名称与资源句柄不匹配，已拒绝传输')
  if (size !== undefined && size !== handle.size) throw new Error('文件大小与资源句柄不匹配，已拒绝传输')
}

async function wrapResult(source: string, data: unknown): Promise<string> {
  return wrapUntrustedToolResult(source, JSON.stringify(data, null, 2))
}

function normalizePlatformForScout(providerId: string): string {
  const mapped = providerId === 'alipan-open' ? 'aliyun' : providerId
  return normalizeMediaAcquisitionPlatform(mapped)
}

function buildTargetSpec(sourceId: string, folderId?: string | null) {
  const sources = useFileSourcesStore()
  const account = sources.accounts.find(item => item.id === sourceId)
  if (!account) throw new Error(`未找到来源账号 ${sourceId}`)
  const platform = normalizePlatformForScout(account.providerId)
  const parentFileId = normalizeMediaAcquisitionRootFolder(platform, folderId || undefined)
  return {
    targetPlatform: platform,
    // Rust binds the native account UUID; remote userId is not an account key.
    targetUserId: account.id,
    targetDriveId: account.id,
    targetParentFileId: parentFileId,
    sourceName: account.name,
  }
}

function scopedTargetFolder(value: unknown, sourceId: string, context: AgentContextSnapshot | null): string {
  if (typeof value === 'string') return value
  if (context?.sourceId && context.sourceId !== sourceId) {
    throw new Error('目标来源与当前目录不同，请明确指定目标目录后再继续')
  }
  return context?.folderId || ''
}

export async function executeAgentTool(
  name: string,
  rawArgs: Record<string, unknown>,
  ctx: AgentToolRuntimeContext,
): Promise<AgentToolExecutionResult> {
  if (ctx.signal?.aborted) {
    throw new DOMException('已取消工具执行', 'AbortError')
  }

  switch (name) {
    case 'share_import_open': return openShareImport(ctx)
    case 'panhub_save_share': return openPanHubShareSave(ctx, rawArgs)
    case 'get_active_context': {
      const payload = {
        ...(ctx.contextSnapshot || { kind: 'files_root', note: '当前无活动目录上下文' }),
        connectedSources: useFileSourcesStore().accounts
          .filter(account => account.providerId !== 'boxplayer')
          .map(account => ({ sourceId: account.id, name: account.name, providerId: account.providerId })),
      }
      return {
        wrappedPayload: await wrapResult('active_context', payload),
        summary: `读取上下文：${ctx.contextSnapshot?.folderName || ctx.contextSnapshot?.searchQuery || '工作区概览'}`,
      }
    }

    case 'source_list_directory': {
      const sourceId = String(rawArgs.sourceId || ctx.contextSnapshot?.sourceId || '')
      const requestedFolder = typeof rawArgs.folderId === 'string'
        ? rawArgs.folderId
        : sourceId === ctx.contextSnapshot?.sourceId ? ctx.contextSnapshot.folderId || '' : ''
      const folderId = await resolveDirectoryLocation(ctx.runId, sourceId, requestedFolder, rawArgs.folderHandleId)
      const offset = rawArgs.offset === undefined ? 0 : rawArgs.offset
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset >= 20_000) throw new Error('目录分页偏移无效')
      const listing = await listAndIssueHandles({
        runId: ctx.runId,
        sourceId,
        folderId,
        offset,
        signal: ctx.signal,
      })
      const rows = await Promise.all(listing.items.slice(0, 60).map(async item => ({
        handleId: item.handleId,
        entryKey: await sha256Hex(new TextEncoder().encode(`${item.sourceId}\0${item.driveId}\0${item.fileId}`).buffer),
        name: item.name,
        isDir: item.isDir,
        size: item.size,
      })))
      return {
        wrappedPayload: await wrapResult(`drive_listing:${sourceId}`, {
          sourceId,
          providerId: listing.providerId,
          folderId: listing.folderId,
          totalEntries: listing.totalEntries,
          offset,
          totalShown: rows.length,
          truncated: offset + rows.length < listing.totalEntries,
          nextOffset: offset + rows.length < listing.totalEntries ? offset + rows.length : null,
          entries: summarizeEntries(rows),
        }),
        summary: `完整读取 ${listing.totalEntries} 个目录条目，展示 ${rows.length} 个并签发 ${listing.handles.length} 个只读 Handle`,
        issuedHandles: listing.handles,
      }
    }

    case 'source_cross_search': {
      const query = String(rawArgs.query || '').trim()
      const sourceIds = Array.isArray(rawArgs.sourceIds) ? rawArgs.sourceIds.map(String) : undefined
      const searchRes = await searchCrossDriveWithHandles({
        runId: ctx.runId,
        query,
        sourceIds,
        signal: ctx.signal,
      })
      const hitTotal = searchRes.results.reduce((sum, r) => sum + r.items.length, 0)
      return {
        wrappedPayload: await wrapResult('cross_drive_search', searchRes.results),
        summary: `跨 ${searchRes.results.length} 个来源搜索「${query}」共命中 ${hitTotal} 条`,
        issuedHandles: searchRes.handles,
      }
    }

    case 'source_space_overview': {
      const sourceIds = Array.isArray(rawArgs.sourceIds) ? rawArgs.sourceIds.map(String) : undefined
      const spaces = await queryMultiDriveSpace(sourceIds)
      return {
        wrappedPayload: await wrapResult('drive_space_overview', spaces),
        summary: `已采集 ${spaces.length} 个存储来源容量与能力状态`,
        markdownReport: [
          '### 网盘容量与来源状态', '',
          '| 来源 | 协议 | 容量与状态 |', '| --- | --- | --- |',
          ...spaces.map(space => {
            const cell = (value: string) => value.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')
            return `| ${cell(space.sourceName)} | ${cell(space.providerId)} | ${cell(space.note)} |`
          }),
        ].join('\n'),
      }
    }

    case 'share_inspect_tree': {
      const url = String(rawArgs.url || '').trim()
      if (!url) throw new Error('请提供待检验的分享链接 URL')
      const report = await inspectShareLinkTree({
        url,
        password: typeof rawArgs.password === 'string' ? rawArgs.password : undefined,
        folderId: typeof rawArgs.folderId === 'string' ? rawArgs.folderId : undefined,
        preferredSourceId: ctx.contextSnapshot?.sourceId || undefined,
      })
      return {
        wrappedPayload: await wrapResult('share_inspect_tree', report),
        summary: report.alive === true
          ? `分享有效（${report.platform}）：包含 ${report.videoCount} 个视频、${report.subtitleCount} 个字幕；本层文件共 ${report.totalSizeBytes} 字节；条目：${report.items.slice(0, 5).map(item => `${String(item.name).slice(0, 100)}${item.isDir ? '（目录）' : `（${item.size} 字节）`}`).join('、')}${report.items.length > 5 ? '（仅列前 5 项）' : ''}`
          : report.alive === false
            ? `分享已确认失效：${report.note || '分享已取消或过期'}`
            : `分享状态未知：${report.note || '本次检查未能确认分享是否有效'}`,
      }
    }

    case 'organize_generate_diff': {
      const sourceId = String(rawArgs.sourceId || ctx.contextSnapshot?.sourceId || '')
      const folderId = scopedTargetFolder(rawArgs.folderId, sourceId, ctx.contextSnapshot)
      const folderName =
        typeof rawArgs.folderName === 'string' ? rawArgs.folderName : sourceId === ctx.contextSnapshot?.sourceId ? ctx.contextSnapshot.folderName || '' : ''
      const recipe = (
        ['organize_tv', 'archive_movies', 'clean_junk', 'rename_episodes'].includes(String(rawArgs.recipe))
          ? String(rawArgs.recipe)
          : 'organize_tv'
      ) as OrganizeRecipeKind
      const listing = await listAndIssueHandles({
        runId: ctx.runId,
        sourceId,
        folderId,
        signal: ctx.signal,
      })
      const diff = buildOrganizeDiffPlan({
        recipe,
        runId: ctx.runId,
        sourceId,
        providerId: listing.providerId,
        folderId: listing.folderId,
        folderName: folderName || listing.sourceName,
        showTitleOverride:
          typeof rawArgs.showTitleOverride === 'string' ? rawArgs.showTitleOverride : undefined,
        items: listing.items,
      })
      const unexaminedEntries = Math.max(0, (listing.totalEntries ?? listing.items.length) - listing.items.length)
      const scopeNotice = unexaminedEntries ? `；另有 ${unexaminedEntries} 个目录条目未纳入本次整理` : ''

      let planCreated: PlanCreateReceipt | undefined
      if (isNative() && diff.actions.length > 0 && diff.writable) {
        planCreated = await createAgentPlan({
          runId: ctx.runId,
          title: diff.title,
          summary: diff.summary + scopeNotice,
          riskSummary: diff.riskSummary,
          actions: diff.actions,
        })
      }

      const planPreviewReceipt: PlanPreviewReceipt = planCreated
        ? {
            runId: ctx.runId,
            planHash: planCreated.plan.planHash,
            actionCount: planCreated.actions.length,
          }
        : {
            runId: ctx.runId,
            planHash: diff.actions.length ? 'preview-readonly' : 'empty',
            actionCount: diff.displayItems.length,
          }

      return {
        wrappedPayload: await wrapResult('organize_generate_diff', {
          title: diff.title,
          summary: diff.summary + scopeNotice,
          unexaminedEntries,
          writable: diff.writable,
          headlessSupported: diff.headlessSupported,
          capabilityNotice: diff.capabilityNotice,
          planId: planCreated?.plan.id ?? null,
          planHash: planPreviewReceipt.planHash,
          items: diff.displayItems,
        }),
        summary: diff.capabilityNotice
          ? `${diff.title}：${diff.capabilityNotice}（共 ${diff.displayItems.length} 项建议）${scopeNotice}`
          : `${diff.title}：生成 ${diff.actions.length} 条可审批 Diff${planCreated ? `（已锁定 planHash=${planCreated.plan.planHash.slice(0, 10)}）` : ''}${scopeNotice}`,
        issuedHandles: listing.handles,
        planPreview: {
          summary: `${diff.title}：${diff.summary}${scopeNotice}`,
          items: diff.displayItems,
          receipt: planPreviewReceipt,
        },
        planCreated,
      }
    }

    case 'transfer_queue_downloads': {
      const accountId = String(rawArgs.accountId || ctx.contextSnapshot?.sourceId || '')
      const rawCandidates = Array.isArray(rawArgs.candidates) ? rawArgs.candidates : []
      const candidates: BatchDownloadCandidate[] = []
      for (const candidate of rawCandidates) {
        if (!candidate || typeof candidate !== 'object') throw new Error('下载候选项必须包含资源句柄 handleId')
        if (candidate.sourceId !== undefined && candidate.sourceId !== accountId) throw new Error('下载来源与目标源账号不匹配')
        const handle = await resolveTransferHandle(ctx.runId, candidate.handleId ?? candidate.fileId, accountId)
        verifyTransferMetadata(handle, candidate.name, candidate.size)
        if (candidate.isDir !== undefined && candidate.isDir !== handle.isDir) throw new Error('文件类型与资源句柄不匹配，已拒绝下载')
        candidates.push({ sourceId: handle.sourceId, fileId: handle.fileId, name: handle.name, isDir: handle.isDir, size: handle.size })
      }
      ctx.signal?.throwIfAborted()
      const batch = await queueConditionalBatchDownload({
        accountId,
        candidates,
        destination: typeof rawArgs.destination === 'string' ? rawArgs.destination : undefined,
      })
      return {
        wrappedPayload: await wrapResult('transfer_queue_downloads', batch),
        summary: `已将 ${batch.downloadIds.length} 个原生下载任务加入队列（保存至 ${batch.destination}，关掉抽屉后继续传输）`,
        downloadBatch: batch,
      }
    }

    case 'doc_insight_analyze': {
      const sourceId = String(rawArgs.sourceId || ctx.contextSnapshot?.sourceId || '')
      const folderId = scopedTargetFolder(rawArgs.folderId, sourceId, ctx.contextSnapshot)
      const selectedFileIds = Array.isArray(rawArgs.selectedFileIds)
        ? rawArgs.selectedFileIds.map(String)
        : (ctx.contextSnapshot?.sourceId === sourceId ? ctx.contextSnapshot.selectedItems : []).filter(i => !i.isDir).map(i => i.fileId)
      const resolvedDocumentIds: string[] = []
      for (const id of selectedFileIds) {
        resolvedDocumentIds.push(id.startsWith('hdl_') ? (await resolveTransferHandle(ctx.runId, id, sourceId)).fileId : id)
      }
      const listing = await listAndIssueHandles({
        runId: ctx.runId,
        sourceId,
        folderId,
        selectedFileIds: resolvedDocumentIds.length ? resolvedDocumentIds : undefined,
        signal: ctx.signal,
      })
      for (const fileId of resolvedDocumentIds) {
        if (!listing.items.some(entry => !entry.isDir && entry.fileId === fileId)) {
          throw new Error('所选文档不在当前目录或句柄已失效，请重新列举目录后选择')
        }
      }
      const report = await analyzeDocumentsForAgent({
        runId: ctx.runId,
        sourceId,
        providerId: listing.providerId,
        folderId: listing.folderId,
        items: listing.items,
        allNames: listing.allNames,
        selectedFileIds: resolvedDocumentIds.length ? resolvedDocumentIds : undefined,
        question: typeof rawArgs.question === 'string' ? rawArgs.question : undefined,
        generateRenameDiff: rawArgs.generateRenameDiff !== false,
        signal: ctx.signal,
      })
      const unexaminedEntries = resolvedDocumentIds.length ? 0 : Math.max(0, (listing.totalEntries ?? listing.items.length) - listing.items.length)
      const scopeNotice = `${unexaminedEntries ? `；目录窗口外 ${unexaminedEntries} 个条目未检查` : ''}${report.omittedDocumentsInWindow ? `；窗口内另有 ${report.omittedDocumentsInWindow} 份符合格式的文档因单次限额未分析` : ''}`
      let planCreated: PlanCreateReceipt | undefined
      if (isNative() && report.actions.length > 0 && report.writable) {
        planCreated = await createAgentPlan({
          runId: ctx.runId,
          title: report.title,
          summary: report.summary + scopeNotice,
          riskSummary: report.riskSummary,
          actions: report.actions,
        })
      }
      const receipt: PlanPreviewReceipt = planCreated
        ? { runId: ctx.runId, planHash: planCreated.plan.planHash, actionCount: planCreated.actions.length }
        : { runId: ctx.runId, planHash: report.displayItems.length ? 'doc-preview' : 'empty', actionCount: report.displayItems.length }
      return {
        wrappedPayload: await wrapResult('doc_insight_analyze', {
          retrievalMode: report.retrievalMode,
          writable: report.writable,
          capabilityNotice: report.capabilityNotice,
          unexaminedEntries,
          directoryEntriesInWindow: listing.items.length,
          candidateDocumentsInWindow: report.candidateDocumentsInWindow,
          omittedDocumentsInWindow: report.omittedDocumentsInWindow,
          documents: report.documents,
          rankedSnippets: report.rankedSnippets,
          planId: planCreated?.plan.id ?? null,
          planHash: planCreated?.plan.planHash ?? null,
          actionCount: planCreated?.actions.length ?? 0,
          planStatus: planCreated?.plan.status ?? null,
          previewItems: report.displayItems,
        }),
        summary: report.summary + scopeNotice,
        markdownReport: report.markdownReport + (scopeNotice ? `\n\n> ${scopeNotice.slice(1)}。` : ''),
        documentReferences: report.rankedSnippets.map(({ fileName, location, sectionTitle, snippet }) => ({ fileName, location, sectionTitle, snippet })),
        issuedHandles: listing.handles,
        planPreview: report.displayItems.length
          ? { summary: report.summary + scopeNotice, items: report.displayItems, receipt }
          : undefined,
        planCreated,
      }
    }

    case 'recipe_hygiene_scan': {
      const sourceId = String(rawArgs.sourceId || ctx.contextSnapshot?.sourceId || '')
      const folderId = scopedTargetFolder(rawArgs.folderId, sourceId, ctx.contextSnapshot)
      const selectedDirectoryIds = new Set((ctx.contextSnapshot?.sourceId === sourceId ? ctx.contextSnapshot.selectedItems : []).filter(i => i.isDir).map(i => i.fileId))
      const folderName =
        typeof rawArgs.folderName === 'string' ? rawArgs.folderName : sourceId === ctx.contextSnapshot?.sourceId ? ctx.contextSnapshot.folderName || '' : ''
      const listing = await listAndIssueHandles({
        runId: ctx.runId,
        sourceId,
        folderId,
        priorityFileIds: [...selectedDirectoryIds],
        signal: ctx.signal,
      })
      // Bounded, current-run handles only. Never turn missing listing hashes into zero duplicates.
      const hashResults: import('../recipes/hygieneRecipe').HygieneHashResult[] = []
      if (isNative()) {
        const candidates = listing.items.filter(item => !item.isDir && item.handleId && item.size <= 4 * 1024 * 1024).slice(0, 32)
        if (ctx.signal?.aborted) throw new DOMException('已取消体检', 'AbortError')
        if (candidates.length) {
          try {
            const results = await nativeCall<import('../recipes/hygieneRecipe').HygieneHashResult[]>('agent_hygiene_hash_handles', {
              runId: ctx.runId, handleIds: candidates.map(item => item.handleId!),
            })
            hashResults.push(...results)
          } catch {
            hashResults.push(...candidates.map(item => ({ handleId: item.handleId!, sha256: null, unknownReason: '实时摘要读取失败，未核验' })))
          }
        }
        if (ctx.signal?.aborted) throw new DOMException('已取消体检', 'AbortError')
      }
      const sources = useFileSourcesStore()
      const account = sources.accounts.find(a => a.id === sourceId) || null
      // Probe up to 12 direct subdirectories for empty-folder detection without heavy recursion.
      const childCountsByDirId: Record<string, number> = {}
      const directories = listing.items.filter(i => i.isDir)
      const dirsToCheck = [...directories.filter(i => selectedDirectoryIds.has(i.fileId)), ...directories.filter(i => !selectedDirectoryIds.has(i.fileId))].slice(0, 12)
      for (const dir of dirsToCheck) {
        if (ctx.signal?.aborted) throw new DOMException('已取消体检', 'AbortError')
        try {
          const sub = await listAndIssueHandles({
            runId: ctx.runId,
            sourceId,
            folderId:
              (listing.providerId === 'aliyun' || listing.providerId === 'alipan-open') &&
              dir.driveId &&
              dir.driveId !== sourceId
                ? JSON.stringify({ driveId: dir.driveId, fileId: dir.fileId })
                : dir.fileId,
            signal: ctx.signal,
          })
          childCountsByDirId[dir.fileId] = sub.items.length
        } catch {
          // Skip inaccessible subfolders safely.
        }
      }
      const thresholdGiB =
        typeof rawArgs.largeFileThresholdGiB === 'number' && rawArgs.largeFileThresholdGiB > 0
          ? rawArgs.largeFileThresholdGiB
          : 2
      const hygiene = buildHygieneDiffPlan({
        runId: ctx.runId,
        sourceId,
        providerId: listing.providerId,
        account,
        folderId: listing.folderId,
        folderName: folderName || listing.sourceName,
        items: listing.items,
        hashResults,
        childCountsByDirId,
        largeFileThresholdBytes: Math.round(thresholdGiB * 1024 * 1024 * 1024),
      })
      const unverifiedDirectories = directories.length - Object.keys(childCountsByDirId).length
      const unexaminedEntries = Math.max(0, (listing.totalEntries ?? listing.items.length) - listing.items.length)
      const scopeNotice = unexaminedEntries > 0 ? `；另有 ${unexaminedEntries} 个目录条目未纳入体检，重复与空目录检测未完成` : ''
      const directoryNotice = (unverifiedDirectories > 0 ? `；${unverifiedDirectories} 个目录未核验，空目录检测未完成` : '') + scopeNotice
      if (ctx.signal?.aborted) throw new DOMException('已取消体检', 'AbortError')
      let planCreated: PlanCreateReceipt | undefined
      if (isNative() && hygiene.actions.length > 0 && hygiene.writable) {
        planCreated = await createAgentPlan({
          runId: ctx.runId,
          title: hygiene.title,
          summary: hygiene.summary + directoryNotice,
          riskSummary: hygiene.riskSummary,
          actions: hygiene.actions,
        })
      }
      const receipt: PlanPreviewReceipt = planCreated
        ? { runId: ctx.runId, planHash: planCreated.plan.planHash, actionCount: planCreated.actions.length }
        : { runId: ctx.runId, planHash: hygiene.displayItems.length ? 'hygiene-preview' : 'empty', actionCount: hygiene.displayItems.length }
      return {
        wrappedPayload: await wrapResult('recipe_hygiene_scan', {
          trashSupported: hygiene.trashSupported,
          capabilityNotice: hygiene.capabilityNotice,
          duplicateGroups: hygiene.duplicateCheckComplete && unexaminedEntries === 0 ? hygiene.duplicateGroups.length : null,
          confirmedDuplicateGroups: hygiene.duplicateGroups.length,
          duplicateCheckComplete: hygiene.duplicateCheckComplete && unexaminedEntries === 0,
          verifiedFiles: hygiene.verifiedFileCount,
          unverifiedFiles: hygiene.unverifiedFiles,
          largeFiles: hygiene.largeFiles.length,
          emptyDirs: hygiene.emptyDirs.length,
          unverifiedDirectories,
          unexaminedEntries,
          directoryCheckComplete: unverifiedDirectories === 0 && unexaminedEntries === 0,
          planId: planCreated?.plan.id ?? null,
          planHash: planCreated?.plan.planHash ?? null,
          actionCount: planCreated?.actions.length ?? 0,
          planStatus: planCreated?.plan.status ?? null,
          previewItems: hygiene.displayItems,
        }),
        summary: hygiene.summary + directoryNotice,
        markdownReport: hygiene.markdownReport + (directoryNotice ? `\n\n> ${directoryNotice.slice(1)}。` : ''),
        issuedHandles: listing.handles,
        planPreview: hygiene.displayItems.length
          ? { summary: hygiene.summary + directoryNotice, items: hygiene.displayItems, receipt }
          : undefined,
        planCreated,
      }
    }

    case 'recipe_media_repair': {
      const sourceId = typeof rawArgs.sourceId === 'string' ? rawArgs.sourceId : ctx.contextSnapshot?.sourceId || undefined
      const folderPath = typeof rawArgs.folderPath === 'string' ? rawArgs.folderPath : undefined
      const limit = typeof rawArgs.limit === 'number' ? rawArgs.limit : 15
      const repair = await buildMediaRepairDiffPlan({
        runId: ctx.runId,
        sourceId,
        folderPath,
        limit,
        signal: ctx.signal,
      })
      let planCreated: PlanCreateReceipt | undefined
      if (isNative() && repair.actions.length > 0 && repair.writable) {
        planCreated = await createAgentPlan({
          runId: ctx.runId,
          title: repair.title,
          summary: repair.summary,
          riskSummary: repair.riskSummary,
          actions: repair.actions,
        })
      }
      const receipt: PlanPreviewReceipt = planCreated
        ? { runId: ctx.runId, planHash: planCreated.plan.planHash, actionCount: planCreated.actions.length }
        : { runId: ctx.runId, planHash: repair.displayItems.length ? 'repair-preview' : 'empty', actionCount: repair.displayItems.length }
      return {
        wrappedPayload: await wrapResult('recipe_media_repair', {
          unmatchedCount: repair.unmatchedCount,
          repairedCount: repair.repairedProposals.length,
          matches: repair.repairedProposals.map(({ beforeName, proposedName, tmdbMatch }) => ({ beforeName, proposedName, tmdbMatch })),
          writable: repair.writable,
          capabilityNotice: repair.capabilityNotice,
          unresolved: repair.unresolvedItems,
          planId: planCreated?.plan.id ?? null,
        }),
        summary: repair.summary,
        markdownReport: repair.markdownReport,
        mediaReferences: repair.repairedProposals.map(({ tmdbMatch, beforeName, proposedName }) => ({ ...tmdbMatch, beforeName, proposedName })),
        issuedHandles: repair.issuedHandles,
        planPreview: repair.displayItems.length
          ? { summary: repair.summary, items: repair.displayItems, receipt }
          : undefined,
        planCreated,
      }
    }

    case 'transfer_plan_upload': {
      const accountId = String(rawArgs.accountId || ctx.contextSnapshot?.sourceId || '')
      const targetParentId = scopedTargetFolder(rawArgs.targetParentId, accountId, ctx.contextSnapshot)
      const pickKind = rawArgs.pickKind === 'folders' ? 'folders' : 'files'
      const conflict = (
        ['ignore', 'refuse', 'overwrite', 'auto_rename'].includes(String(rawArgs.conflict))
          ? String(rawArgs.conflict)
          : 'ignore'
      ) as UploadConflictStrategy
      const result = await planAndQueueIncrementalUpload({
        accountId,
        targetParentId,
        pickKind,
        conflict,
        dryRun: Boolean(rawArgs.dryRun),
        signal: ctx.signal,
      })
      return {
        wrappedPayload: await wrapResult('transfer_plan_upload', result),
        summary: result.summary,
        uploadResult: result,
      }
    }

    case 'source_local_index_search': {
      const query = String(rawArgs.query || '').trim()
      const res = await searchLocalIndex({
        query,
        sourceId: typeof rawArgs.sourceId === 'string' ? rawArgs.sourceId : null,
        ext: typeof rawArgs.ext === 'string' ? rawArgs.ext : null,
        minSize: typeof rawArgs.minSize === 'number' ? rawArgs.minSize : null,
        limit: typeof rawArgs.limit === 'number' ? rawArgs.limit : 40,
      })
      return {
        wrappedPayload: await wrapResult('local_fts5_index_search', { ...res, totalIndexedScope: 'all_sources' }),
        summary: `本地 FTS5 索引检索「${query || '*'}」命中 ${res.entries.length} 条（所有来源索引共 ${res.totalIndexed} 条，耗时 ${res.elapsedMs}ms；写前仍走实时 Pre-flight）`,
      }
    }

    case 'transfer_create_relay': {
      const sourceAccountId = String(rawArgs.sourceAccountId || '')
      const handle = await resolveTransferHandle(ctx.runId, rawArgs.sourceHandleId ?? rawArgs.sourceFileId, sourceAccountId)
      if (handle.isDir) throw new Error('跨盘搬运仅支持文件，不能使用目录句柄')
      verifyTransferMetadata(handle, rawArgs.sourceName, rawArgs.expectedSize)
      ctx.signal?.throwIfAborted()
      const targetAccountId = String(rawArgs.targetAccountId || '')
      const targetAccount = useFileSourcesStore().accounts.find(a => a.id === targetAccountId)
      const resolvedTargetParentId = targetAccount
        ? await resolveUploadParent(targetAccount, typeof rawArgs.targetParentId === 'string' ? rawArgs.targetParentId : '0')
        : String(rawArgs.targetParentId || '0')
      ctx.signal?.throwIfAborted()
      const job = await createRelayJob({
        sourceAccountId: handle.accountId,
        sourceFileId: handle.fileId,
        sourceName: handle.name,
        expectedSize: handle.size,
        expectedSha256: typeof rawArgs.expectedSha256 === 'string' ? rawArgs.expectedSha256 : null,
        targetAccountId,
        targetParentId: resolvedTargetParentId,
        conflict: (
          ['ignore', 'refuse', 'overwrite', 'auto_rename'].includes(String(rawArgs.conflict))
            ? String(rawArgs.conflict)
            : 'ignore'
        ) as UploadConflictStrategy,
      })
      return {
        wrappedPayload: await wrapResult('transfer_create_relay', job),
        summary: `已创建跨盘搬运任务 ${job.id}（${job.sourceName}：${job.sourceProviderId} → ${job.targetProviderId}，当前阶段：${job.stage}）`,
      }
    }

    case 'source_search_drive': {
      const sourceId = String(rawArgs.sourceId || ctx.contextSnapshot?.sourceId || '')
      const query = String(rawArgs.query || '').trim()
      if (!query) throw new Error('请提供搜索关键词')
      const sources = useFileSourcesStore()
      const account = sources.accounts.find(item => item.id === sourceId)
      if (!account) throw new Error(`未找到网盘账号（${sourceId}）`)
      const drv = driver(account)
      if (!drv.search) {
        throw new Error(`${account.name} (${account.providerId}) 暂不支持云端搜索接口，请先列目录`)
      }
      const page = await drv.search(account, query, undefined, ctx.signal)
      const handleInputs: HandleIssueItem[] = page.entries.slice(0, 50).map(entry => ({
        sourceId,
        driveId: sourceId,
        fileId: entry.id,
        parentId: '',
        name: entry.name,
        isDir: entry.isDirectory,
        size: Math.max(0, Math.round(Number(entry.size) || 0)),
        modified: null,
        contentHash: null,
      }))
      const issuedHandles =
        isNative() && handleInputs.length > 0 ? await issueAgentHandles(ctx.runId, handleInputs) : []
      const handleByFileId = new Map(issuedHandles.map(h => [h.fileId, h.handleId]))
      const rows = page.entries.slice(0, 50).map(entry => ({
        handleId: handleByFileId.get(entry.id),
        name: entry.name,
        isDir: entry.isDirectory,
        size: entry.size,
      }))
      return {
        wrappedPayload: await wrapResult(`drive_search:${sourceId}`, { sourceId, query, entries: rows }),
        summary: `在 ${account.name} 搜索「${query}」命中 ${rows.length} 条`,
        issuedHandles,
      }
    }

    case 'tmdb_search': {
      const query = String(rawArgs.query || '').trim()
      if (!query) throw new Error('请提供 TMDB 搜索片名')
      const result = await nativeCall<Record<string, any>>('catalog_metadata', {
        kind: 'search',
        query,
        year: typeof rawArgs.year === 'string' ? rawArgs.year : null,
        tmdbId: null,
        page: 1,
      })
      const candidates = normalizeTmdbSearchResponse(result)
      const movies = candidates.filter(item => item.media_type !== 'tv' && !item.first_air_date)
      const shows = candidates.filter(item => item.media_type === 'tv' || item.first_air_date)
      const items = [...movies.slice(0, 5), ...shows.slice(0, 5)]
        .map((item: any) => ({
          tmdbId: item.id,
          mediaType: (item.media_type === 'movie' ? 'movie' : item.media_type === 'tv' || item.first_air_date ? 'tv' : 'movie') as 'movie' | 'tv',
          title: item.title || item.name,
          year: (item.release_date || item.first_air_date || '').slice(0, 4),
          overview: item.overview,
          posterPath: typeof item.poster_path === 'string' && /^\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/.test(item.poster_path) ? item.poster_path : undefined,
        }))
      return {
        wrappedPayload: await wrapResult('tmdb_search', { query, results: items }),
        mediaReferences: items.filter(item => Number.isSafeInteger(item.tmdbId) && item.tmdbId > 0 && typeof item.title === 'string').map(({ tmdbId, mediaType, title, year, posterPath }) => ({ tmdbId, mediaType, title, year, posterPath })),
        summary: `TMDB 搜索「${query}」返回 ${items.length} 条结果；候选：${items.slice(0, 5).map(item => `${String(item.title).slice(0, 100)} ${item.year} ${item.mediaType}#${item.tmdbId}`).join('、')}`,
      }
    }

    case 'panhub_search': {
      const keyword = String(rawArgs.keyword || '').trim()
      if (!keyword) throw new Error('请提供 PanHub 检索关键词')
      const apiBase = `${Config.BOXPLAYER_API_URL.replace(/\/+$/, '')}/api`
      const fetchImpl = createPanHubFetch(undefined, isNative() ? intelligenceFetch : fetch)
      const result = await searchPanHubStream({
        apiBase,
        keyword,
        signal: ctx.signal,
        fetchImpl,
      })
      const { sourceCounts, sampleGroups, sampleTruncated } = publicSearchGroups(result.merged, ctx.contextSnapshot?.providerId)
      const sample = sampleGroups.map(([driveType, links]) => ({
          driveType,
          count: links.length,
          topLinks: links.slice(0, 4).map(link => ({
            url: link.url,
            note: link.note,
            datetime: link.datetime,
            source: link.source,
          })),
        }))
      return {
        wrappedPayload: await wrapResult('panhub_search', { keyword, total: result.total, sourceCounts, sampleTruncated, sample }),
        summary: `PanHub 搜索「${keyword}」共命中 ${result.total} 条公开线索`,
      }
    }

    case 'scout_status_overview': {
      const [runs, tracking, notifications, capabilities] = await Promise.all([
        scoutRpc.listRuns(15),
        scoutRpc.listTracking(),
        scoutRpc.listNotifications(15),
        scoutRpc.platformCapabilities(),
      ])
      return {
        wrappedPayload: await wrapResult('mediary_scout_status', {
          activeRuns: runs.slice(0, 10),
          trackingCount: tracking.length,
          unreadNotifications: notifications.filter(n => !n.read).length,
          capabilities,
          capabilityScope: '仅描述MediaScout获取能力，不代表来源登录状态或容量、目录、搜索能力；已连接来源请读取get_active_context.connectedSources，容量请调用source_space_overview。',
        }),
        summary: `已读取 ${runs.length} 个获取任务、${tracking.length} 部追更作品与平台能力矩阵`,
      }
    }

    case 'scout_create_run': {
      const mode = rawArgs.mode
      if (mode !== 'download' && mode !== 'track' && mode !== 'reserve') throw new Error('请选择有效的 MediaScout 执行模式')
      if (mode === 'reserve' && rawArgs.type !== 'movie') throw new Error('预定模式仅适用于电影')
      const targetSourceId = String(rawArgs.targetSourceId || ctx.contextSnapshot?.sourceId || '')
      if (!targetSourceId) throw new Error('发起 MediaScout 需要先指定目标存储来源 ID')
      const targetSpec = buildTargetSpec(targetSourceId, scopedTargetFolder(rawArgs.targetFolderId, targetSourceId, ctx.contextSnapshot))
      const secondaryIds = Array.isArray(rawArgs.secondarySourceIds)
        ? rawArgs.secondarySourceIds.map(String).filter(id => id && id !== targetSourceId).slice(0, 5)
        : []
      const secondaryTargets: SecondaryDriveTargetInput[] = secondaryIds.map(id => {
        const spec = buildTargetSpec(id, undefined)
        return {
          targetPlatform: spec.targetPlatform,
          targetUserId: spec.targetUserId,
          targetDriveId: spec.targetDriveId,
          targetParentFileId: spec.targetParentFileId,
        }
      })
      const mediaType = (rawArgs.type as 'movie' | 'tv') || 'tv'
      const run = await scoutRpc.createRun({
        kind: mediaType === 'movie' ? 'movie' : 'season',
        mode,
        tmdbId: Number(rawArgs.tmdbId),
        mediaType,
        title: String(rawArgs.title),
        year: typeof rawArgs.year === 'number' ? rawArgs.year : undefined,
        targetPlatform: targetSpec.targetPlatform,
        targetUserId: targetSpec.targetUserId,
        targetDriveId: targetSpec.targetDriveId,
        targetParentFileId: targetSpec.targetParentFileId,
        ...(secondaryTargets.length ? { secondaryTargets } : {}),
      })
      return {
        wrappedPayload: await wrapResult('mediary_scout_create', run),
        summary: `已委托 MediaScout 创建任务「${run.target.title}」（目标 ${targetSpec.sourceName}）`,
      }
    }

    case 'scout_submit_replace_request': {
      const titleKey = String(rawArgs.titleKey || '').trim()
      const body = String(rawArgs.body || '').trim()
      if (!titleKey || !body) throw new Error('换源工单需要提供作品标识与问题描述')
      const res = await scoutRpc.submitReplaceRequest({
        titleKey,
        drive: typeof rawArgs.drive === 'string' ? rawArgs.drive : ctx.contextSnapshot?.sourceId || undefined,
        body,
        episodeTags: Array.isArray(rawArgs.episodeTags) ? rawArgs.episodeTags.map(String) : undefined,
      })
      return {
        wrappedPayload: await wrapResult('mediary_scout_replace', res),
        summary: `已提交换源工单 ${res.messageId}（${res.titleKey}）`,
      }
    }

    case 'scout_list_memories': {
      const titleKey = typeof rawArgs.titleKey === 'string' ? rawArgs.titleKey : undefined
      const [memories, rejected] = await Promise.all([
        scoutRpc.listAgentMemories(titleKey ? { titleKey } : {}),
        titleKey ? scoutRpc.listRejectedResources({ titleKey }) : Promise.resolve([]),
      ])
      return {
        wrappedPayload: await wrapResult('mediary_scout_memories', { memories, rejected }),
        summary: `读取 ${memories.length} 条找源记忆、${rejected.length} 条坏源屏蔽记录`,
      }
    }

    case 'scout_clean_staging': {
      const targetId = typeof rawArgs.targetId === 'string' ? rawArgs.targetId : undefined
      const report = await scoutRpc.cleanStaging(targetId ? { targetId } : undefined)
      return {
        wrappedPayload: await wrapResult('mediary_scout_clean_staging', report),
        summary: `扫描 ${report.scannedDrives} 个网盘：清理 ${report.removed} 个空暂存，调度恢复 ${report.queued} 个`,
      }
    }

    case 'plan_preview_dry_run': {
      const ALLOWED_PLAN_KINDS = new Set([
        'mkdir',
        'move',
        'rename',
        'trash',
        'import_share',
        'download',
        'scan_library',
        'acquire_media',
      ])
      const FORBIDDEN_PLAN_KINDS = new Set([
        'delete_permanently',
        'empty_trash',
        'modify_credentials',
        'modify_proxy',
        'modify_payment',
        'read_unscoped_local',
      ])
      const summary = String(rawArgs.summary || '只读方案预览')
      const rawItems = Array.isArray(rawArgs.items) ? rawArgs.items : []
      const items: AgentPlanPreviewItem[] = rawItems.map((item: any) => {
        const actionType = String(item?.actionType || 'preview_inspect')
        const riskLevel = (['L0', 'L1', 'L2', 'L3', 'L4'].includes(item?.riskLevel)
          ? item.riskLevel
          : 'L2') as AgentPlanPreviewItem['riskLevel']
        const isForbidden = riskLevel === 'L4' || FORBIDDEN_PLAN_KINDS.has(actionType)
        return {
          actionType,
          handleId: typeof item?.handleId === 'string' ? item.handleId : undefined,
          targetLabel: typeof item?.targetLabel === 'string' ? item.targetLabel : undefined,
          proposedSummary: String(item?.proposedSummary || ''),
          riskLevel,
          allowed: !isForbidden,
          blockedReason: isForbidden ? 'L4 永久禁止操作，严禁执行' : null,
        }
      })

      const rustActions = items
        .filter(item => item.allowed && ALLOWED_PLAN_KINDS.has(item.actionType))
        .map(item => ({
          kind: item.actionType,
          permissionLevel: item.riskLevel,
          sourceHandleId: item.handleId ?? null,
          paramsJson: JSON.stringify({ targetLabel: item.targetLabel ?? null, proposedSummary: item.proposedSummary }),
        }))

      const receipt: PlanPreviewReceipt = isNative()
        ? await validatePlanPreview(ctx.runId, rustActions)
        : { runId: ctx.runId, planHash: 'preview-local', actionCount: rustActions.length }

      const blockedCount = items.filter(item => !item.allowed).length
      return {
        wrappedPayload: await wrapResult('plan_preview_dry_run', { summary, receipt, items }),
        summary: `已校验只读预览方案（${items.length} 步，阻断 ${blockedCount} 项高危动作，planHash=${receipt.planHash.slice(0, 12)}）`,
        planPreview: { summary, items, receipt },
      }
    }

    default:
      throw new Error(`未知或尚未开放的工具：${name}`)
  }
}
