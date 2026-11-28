import {withPatrolExecutionModes} from './executionMode'
import type {LanguageModel} from 'ai'
import {DEFAULT_ACCOUNT_ID} from './upstream/domain'
import type {AcquisitionDriveContext,ResourceProvider,StorageExecutor} from './upstream/ports'
import type {SqliteWorkflowRepository} from './upstream/sqlite'
import {getStorageBrand,isRegisteredStorageProvider} from './upstream/storage-brands'
import {enqueueUrgentReplaceRequests,runQueuedReplaceRequest} from './upstream/replace-request'
import {runQueuedStagingRecovery} from './upstream/staging-recovery'
import {runQueuedMovieAcquisition,runQueuedSeriesInitialization,runQueuedType2Workflow,runScheduledType3Monitoring,type AccountWorkerContext,type ResolveAccountWorkerContext,type SeasonMetadataSync} from './upstream/worker'
import {prepareTrackingTarget} from './upstream/tmdb-provider'
import type {BoxPlayerDriveTarget,BoxPlayerRuntimeConfig} from './boxplayer'
import {normalizeBoxPlayerPlatform,providerFolderId} from './driveIdentity'
import {createBoxPlayerMetadataProvider,createBoxPlayerModel,createBoxPlayerResourceProvider} from './resources'
import {requestBoxPlayerRuntimeConfig,createStorageExecutor,runInNativeDriveScope} from './runtimeBindings'
import {GuangYaClient} from './upstream/guangya-client'
import {storageBrandForPlatform} from './storagePolicy'
import {getBoxPlayerRepository,getDriveTarget,getMultiDriveTargets,LAST_SWEEP_SETTING,notifyBoxPlayerChanged,sweepTimes,beijingDateTime} from './host'
const POLL_MS=3000
const MAX_DRAINS_PER_TICK=20
const SWEEP_CLAIMS_SETTING='boxplayer_sweep_claims'
const HHMM=/^([01]\d|2[0-3]):[0-5]\d$/
const STARTUP_DELAY_MS=15_000
let startupTimer:ReturnType<typeof setTimeout>|undefined
let timer:ReturnType<typeof setInterval>|undefined
let ticking=false
export function startBoxPlayerHost(): void {
  if (timer || startupTimer) return
  // Keep app startup free of SQLite and agent work; resume queued runs once the window has settled.
  startupTimer = setTimeout(() => {
    startupTimer = undefined
    timer = setInterval(() => { void tick() }, POLL_MS)
    void tick()
  }, STARTUP_DELAY_MS)
}

export function stopBoxPlayerHost(): void {
  if (startupTimer) clearTimeout(startupTimer)
  startupTimer = undefined
  if (timer) clearInterval(timer)
  timer = undefined
}

/** Run the queue now instead of on the next poll (after the user starts a task). */
export function wakeBoxPlayerHost(): void {
  void tick()
}

export async function tick(): Promise<void> {
  if (ticking) return
  ticking = true
  try {
    // Rust loads persisted model config independently of WebView visibility.
    const config = await requestBoxPlayerRuntimeConfig()
    if (!config) return
    const times=(config as BoxPlayerRuntimeConfig & {patrolTimes?:string}).patrolTimes
    if(typeof times==='string'){const slots=[...new Set(times.split(',').map(slot=>slot.trim()).filter(slot=>HHMM.test(slot)))].sort().slice(0,6);if(slots.length)await getBoxPlayerRepository().setSetting('daily_sweep_times',JSON.stringify(slots))}
    const deps = workerDeps(config)
    for (let index = 0; index < MAX_DRAINS_PER_TICK; index++) {
      const result = await runNextQueued(deps, config)
      if (result.status === 'idle') break
      notifyBoxPlayerChanged('workflowRunId' in result ? result.workflowRunId : undefined)
    }
    await runDueSweep(deps, config)
  } catch (error) {
    console.error('[boxplayer] worker tick failed', error)
  } finally {
    ticking = false
  }
}

interface WorkerDeps {
  repository: SqliteWorkflowRepository
  storage: StorageExecutor
  resourceProvider: ResourceProvider
  model: LanguageModel
  resolveAccountContext: ResolveAccountWorkerContext
}

function workerDeps(config: BoxPlayerRuntimeConfig): WorkerDeps {
  return {
    repository: getBoxPlayerRepository(),
    // Every run belongs to a drive target; these only satisfy the worker's signature.
    storage: unscopedStorage,
    resourceProvider: { search: async () => { throw new Error('媒体获取任务缺少目标网盘') } },
    model: lazyModel(config),
    resolveAccountContext: createAccountContextResolver(config)
  }
}

async function runNextQueued(deps: WorkerDeps, config: BoxPlayerRuntimeConfig): Promise<{ status: string; workflowRunId?: string }> {
  await enqueueUrgentReplaceRequests({ repository: deps.repository })
  const replace = await runQueuedReplaceRequest({ ...deps, storageParentDirectoryId: '', moviesParentDirectoryId: '', syncSeasonMetadata: seasonMetadataSync(config) })
  if (replace.status !== 'idle') return replace
  const recovery = await runQueuedStagingRecovery(deps)
  if (recovery.status !== 'idle') return recovery
  const type2 = await runQueuedType2Workflow({ ...deps, storageParentDirectoryId: '' })
  if (type2.status !== 'idle') return type2
  const series = await runQueuedSeriesInitialization({ ...deps, storageParentDirectoryId: '' })
  if (series.status !== 'idle') return series
  return runQueuedMovieAcquisition({ ...deps, moviesParentDirectoryId: '' })
}

async function readDriveSpaceSafely(storage: StorageExecutor, repository: SqliteWorkflowRepository, storageId: string) {
  try {
    const live = await storage.getSpace?.()
    if (live && Number.isFinite(live.totalBytes) && Number.isFinite(live.usedBytes)) {
      await repository.upsertDriveSpaceCache({ storageId, totalBytes: live.totalBytes, usedBytes: live.usedBytes, probedAt: new Date().toISOString() }).catch(() => undefined)
      return live
    }
  } catch {}
  const cached = await repository.getDriveSpaceCache(storageId).catch(() => null)
  return cached ? { totalBytes: cached.totalBytes, usedBytes: cached.usedBytes } : null
}

const GUANGYA_DEFAULT_ROOT_SUBFOLDER = 'BoxPlayer'

/**
 * GuangYa's upstream executor requires a non-empty folder `fileId` in `writeScopeDirectoryIds`
 * and `parents` (account root `""` is rejected by `normalizeId`). When a user selects GuangYa
 * root (e.g. as a multi-drive fallback target without specifying a subfolder), lazily resolve or
 * create a top-level `BoxPlayer` folder under `""` so writes stay scoped and succeed.
 */
async function resolveEffectiveDriveTarget(item: BoxPlayerDriveTarget): Promise<{ target: BoxPlayerDriveTarget; folderId: string }> {
  const folderId = providerFolderId(item.platform, item.folderId)
  if (normalizeBoxPlayerPlatform(item.platform) !== 'guangya' || folderId !== '') {
    return { target: item, folderId }
  }
  try {
    const accountIdentity = (item as BoxPlayerDriveTarget & { accountIdentity?: string }).accountIdentity
    const resolvedId = await runInNativeDriveScope(
      { platform: 'guangya', userId: item.userId, driveId: item.driveId, folderId: '', accountIdentity },
      async () => {
        const client = new GuangYaClient({ accessToken: 'native-account', refreshToken: '' })
        const entries = await client.listFiles('')
        const existing = entries.find(entry => entry.resType === 2 && entry.fileName === GUANGYA_DEFAULT_ROOT_SUBFOLDER && entry.fileId)
        if (existing) return existing.fileId
        return await client.createDir('', GUANGYA_DEFAULT_ROOT_SUBFOLDER)
      },
    )
    if (resolvedId) return { target: { ...item, folderId: resolvedId }, folderId: resolvedId }
  } catch {}
  return { target: item, folderId }
}

/** Each run's drive target supplies its executor, sources, landing folder and preferences. */
export function createAccountContextResolver(config: BoxPlayerRuntimeConfig): ResolveAccountWorkerContext {
  return async (_accountId, connectedStorageId): Promise<AccountWorkerContext> => {
    const rawTarget = await getDriveTarget(connectedStorageId)
    if (!rawTarget) return { storage: unscopedStorage }
    const { target, folderId } = await resolveEffectiveDriveTarget(rawTarget)
    const brand = storageBrandForPlatform(target.platform)
    const primaryStorage = createStorageExecutor(target)
    const secondaryIds = await getMultiDriveTargets(rawTarget.id)
    let drives: AcquisitionDriveContext[] | undefined
    if (secondaryIds.length) {
      const repo = getBoxPlayerRepository()
      const resolvedTargets = [target, ...(await Promise.all(secondaryIds.map(id => getDriveTarget(id))))].filter((item): item is BoxPlayerDriveTarget => !!item)
      if (resolvedTargets.length > 1) {
        drives = await Promise.all(resolvedTargets.map(async (rawItem, index) => {
          const { target: item, folderId: itemFolderId } = index === 0 ? { target, folderId } : await resolveEffectiveDriveTarget(rawItem)
          const itemBrand = storageBrandForPlatform(item.platform)
          const itemStorage = index === 0 ? primaryStorage : createStorageExecutor(item)
          const label = isRegisteredStorageProvider(itemBrand) ? getStorageBrand(itemBrand).label : itemBrand
          return {
            storageId: rawItem.id,
            provider: itemBrand,
            label,
            storage: itemStorage,
            parents: { tv: itemFolderId, anime: itemFolderId, movies: itemFolderId },
            space: await readDriveSpaceSafely(itemStorage, repo, rawItem.id)
          } satisfies AcquisitionDriveContext
        }))
      }
    }
    const language = vendorLanguage(target.preferredLanguage)
    const quality = vendorQuality(target.preferredQuality)
    const searchBrands = drives ? [...new Set(drives.map(drive => drive.provider))] : [brand]
    return {
      storage: primaryStorage,
      resourceProvider: createBoxPlayerResourceProvider(config, searchBrands),
      storageProvider: brand,
      storageParentDirectoryId: folderId,
      animeStorageParentDirectoryId: folderId,
      moviesParentDirectoryId: folderId,
      ...(drives ? { drives } : {}),
      ...(language ? { preferredLanguage: language } : {}),
      ...(quality ? { qualityPreference: quality } : {}),
      ...(target.fetchSubtitles !== false && config.assrtToken ? {assrtToken:config.assrtToken} : {})
    }
  }
}

/** boxplayer reads the subtitle preference as free text and looks for "中". */
export function vendorLanguage(value: string | undefined): string | undefined {
  const text = String(value || '').trim().toLowerCase()
  if (!text || text === 'auto') return undefined
  if (text.startsWith('zh') || text.includes('中') || text === 'chinese') return '中文字幕'
  return value
}

export function vendorQuality(value: string | undefined): 'high' | 'medium' | undefined {
  const text = String(value || '').trim().toLowerCase()
  if (!text || text === 'auto') return undefined
  return /2160|4k|uhd|high|remux/.test(text) ? 'high' : 'medium'
}

/**
 * The daily patrol, mirroring boxplayer's web host: each configured Beijing-time slot runs at
 * most once per day, a late start catches up once, and a failed sweep releases its claim.
 */
async function runDueSweep(deps: WorkerDeps, config: BoxPlayerRuntimeConfig, force = false): Promise<boolean> {
  const repo = deps.repository
  const { date, hhmm } = beijingDateTime()
  let priorClaims: string[] = []
  let claimed: string[] = []
  if (!force) {
    const times = await sweepTimes()
    priorClaims = await readSweepClaims(date)
    claimed = times.filter(slot => hhmm >= slot && !priorClaims.includes(slot))
    if (!claimed.length) return false
    await repo.setSetting(SWEEP_CLAIMS_SETTING, JSON.stringify({ date, slots: [...new Set([...priorClaims, ...claimed])].sort() }))
  }
  try {
    await runScheduledType3Monitoring({ ...deps, repository: withPatrolExecutionModes(repo), storageParentDirectoryId: '', moviesParentDirectoryId: '', staleActiveRunTimeoutMs: 30 * 60 * 1000, syncSeasonMetadata: seasonMetadataSync(config) })
    await repo.setSetting(LAST_SWEEP_SETTING, new Date().toISOString())
    notifyBoxPlayerChanged()
    return true
  } catch (error) {
    if (claimed.length) await repo.setSetting(SWEEP_CLAIMS_SETTING, JSON.stringify({ date, slots: priorClaims })).catch(() => undefined)
    throw error
  }
}

/** Run a patrol right now (the 追更 "立即巡检" button); scheduled slots are left untouched. */
export async function runBoxPlayerPatrolNow(): Promise<void> {
  const config = await requestBoxPlayerRuntimeConfig()
  if (!config) throw new Error('无法读取后台获取配置，请检查设置')
  await runDueSweep(workerDeps(config), config, true)
}

function seasonMetadataSync(config: BoxPlayerRuntimeConfig): SeasonMetadataSync {
  const metadataProvider = createBoxPlayerMetadataProvider(config)
  return async ({ tmdbId, seasonNumber }) => {
    const target = await prepareTrackingTarget({ tmdbId, mediaType: 'tv', seasonNumber, qualityPreference: '4K', metadataProvider })
    return { latestAiredEpisode: target.season.latestAiredEpisode, totalEpisodes: target.season.totalEpisodes }
  }
}

async function readSweepClaims(today: string): Promise<string[]> {
  const raw = (await getBoxPlayerRepository().getSetting(SWEEP_CLAIMS_SETTING))?.trim()
  try {
    const parsed = raw ? JSON.parse(raw) as { date?: string; slots?: unknown[] } : null
    if (parsed?.date === today && Array.isArray(parsed.slots)) return parsed.slots.filter((slot): slot is string => typeof slot === 'string' && HHMM.test(slot))
  } catch {}
  return []
}

/** Build the model only when an agent actually runs, so a missing model fails that run with a clear message. */
function lazyModel(config: BoxPlayerRuntimeConfig): LanguageModel {
  let model: LanguageModel | undefined
  const resolve = () => model ??= createBoxPlayerModel(config)
  return new Proxy({} as Exclude<LanguageModel, string>, {
    get(_target, property) {
      if (property === 'then') return undefined
      const value = (resolve() as unknown as Record<string | symbol, unknown>)[property]
      return typeof value === 'function' ? value.bind(resolve()) : value
    }
  })
}

const unscopedStorage: StorageExecutor = new Proxy({} as StorageExecutor, {
  get(_target, property) {
    if (property === 'then' || property === 'transferSubtitleUrl' || property === 'apiCallCount' || property === 'apiCallBudget') return undefined
    return async () => { throw new Error('媒体获取任务缺少目标网盘，请重新发起获取') }
  }
})

export { DEFAULT_ACCOUNT_ID }
