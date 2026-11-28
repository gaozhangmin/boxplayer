import {assertReplacementIntent} from './replacementIntent'
import {publicWorkResults} from './workMessageResults'
import {AlreadyTrackedError} from './publicErrors'
import {validateExecutionMode, withCreationMode, readExecutionPolicy} from './executionMode'
import { queueMovieAcquisition, queueSeriesInitialization, queueTrackingInitialization, reserveMovie } from './upstream/commands'
import { DEFAULT_ACCOUNT_ID, episodePartsFromCode, isMovieUnreleased, type AgentStep, type NotificationEvent } from './upstream/domain'
import { queueReplaceRequest } from './upstream/replace-request'
import type { PersistedWorkflowRunSnapshot, TrackedSeasonState } from './upstream/repository'
import { sweepOrphanStagingDirs, type StagingJanitorDrive } from './upstream/staging-janitor'
import { prepareMovieTarget, prepareSeriesTarget, prepareTrackingTarget } from './upstream/tmdb-provider'
import { userMessageDrive } from './upstream/user-requests'
import type { AgentMemoryItemView, CreateMediaAcquisitionRunInput, MediaAcquisitionCandidate, MediaAcquisitionEvent, MediaAcquisitionNotification, MediaAcquisitionPhase, MediaAcquisitionRunKind, MediaAcquisitionRunStatus, MediaAcquisitionRunView, MediaAcquisitionState, MediaAcquisitionTrackingItem, PlatformCapabilityItem, RejectedResourceView, StagingCleanupReport, WorkMessageView } from './mediaAcquisition'
import type { BoxPlayerDriveTarget } from './boxplayer'
import {getDriveTarget,getBoxPlayerRepository,LAST_SWEEP_SETTING,nextSweepAt,notifyBoxPlayerChanged,saveDriveTarget,saveMultiDriveTargets,sweepTimes} from './host'
import {runBoxPlayerPatrolNow,wakeBoxPlayerHost} from './engine'
import { createBoxPlayerMetadataProvider } from './resources'
import { createStorageExecutor, requestBoxPlayerRuntimeConfig, runtimeBound, validateNativeTarget } from './runtimeBindings'
import {providerFolderId} from './driveIdentity'
import {listReservedWorkflowSnapshots} from './sqlite'
import { BOXPLAYER_PLATFORM_MATRIX, isBoxPlayerPlatformSupported, storageBrandForPlatform } from './storagePolicy'

const NOTIFICATIONS_SEEN_SETTING = 'boxplayer_notifications_seen_at'
const NOTIFICATIONS_CLEARED_SETTING = 'boxplayer_notifications_cleared_at'
const RUNS_CLEARED_SETTING = 'boxplayer_runs_cleared_at'
const RECENT_RUN_LIMIT = 50

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/**
 * Start an acquisition from BoxPlayer's "获取" dialog. The chosen folder becomes the run's
 * connected storage; boxplayer creates `作品 (年份)/Season NN` beneath it.
 */
type SecondaryTargetWithIdentity = NonNullable<CreateMediaAcquisitionRunInput['secondaryTargets']>[number] & { accountIdentity?: string }

export async function createBoxPlayerRun(input: CreateMediaAcquisitionRunInput & { accountIdentity?: string; secondaryTargets?: SecondaryTargetWithIdentity[] }): Promise<MediaAcquisitionRunView> {
  validateExecutionMode(input.mode, input.mediaType)
  if (!input.tmdbId) throw new Error('需要先识别出 TMDB 作品，才能自动获取')
  if (!isBoxPlayerPlatformSupported(input.targetPlatform)) throw new Error(`${input.targetPlatform} 暂不支持 AI 媒体获取`)
  const config = await requestBoxPlayerRuntimeConfig()
  if (!config) throw new Error('无法读取 AI 模型和 BoxPlayer 服务配置，请稍后重试')
  const target = await saveDriveTarget({ platform: input.targetPlatform, userId: input.targetUserId, driveId: input.targetDriveId, folderId: input.targetParentFileId, preferredLanguage: input.preferredLanguage, preferredQuality: input.preferredQuality, fetchSubtitles: input.fetchSubtitles ?? Boolean(config.assrtToken), accountIdentity:input.accountIdentity })
  if (Array.isArray(input.secondaryTargets)) {
    const secondaryIds: string[] = []
    for (const extra of input.secondaryTargets) {
      if (!isBoxPlayerPlatformSupported(extra.targetPlatform)) throw new Error(`${extra.targetPlatform} 暂不支持 AI 媒体获取`)
      const saved = await saveDriveTarget({
        platform: extra.targetPlatform,
        userId: extra.targetUserId,
        driveId: extra.targetDriveId,
        folderId: extra.targetParentFileId,
        preferredLanguage: input.preferredLanguage,
        preferredQuality: input.preferredQuality,
        fetchSubtitles: input.fetchSubtitles ?? Boolean(config.assrtToken),
        accountIdentity: extra.accountIdentity
      })
      if (saved.id !== target.id && !secondaryIds.includes(saved.id)) secondaryIds.push(saved.id)
    }
    await saveMultiDriveTargets(target.id, secondaryIds)
  }
  const repository = getBoxPlayerRepository()
  const metadataProvider = createBoxPlayerMetadataProvider(config)
  const scope = { accountId: DEFAULT_ACCOUNT_ID, connectedStorageId: target.id }
  const seasonNumbers = [...new Set([...(input.seasonTargets || []).map(item => item.seasonNumber), ...(input.seasonNumber ? [input.seasonNumber] : [])])].filter(value => value > 0).sort((a, b) => a - b)

  const creationRepository = withCreationMode(repository, input.mode, seasonNumbers)
  const queue = async (): Promise<{ status: string; workflowRunId: string | null }> => {
    if (input.mediaType === 'movie') {
      const prepared = await prepareMovieTarget({ tmdbId: input.tmdbId!, qualityPreference: '4K', metadataProvider })
      return isMovieUnreleased(prepared.title.releaseDate, new Date().toISOString())
        ? reserveMovie({ title: prepared.title, repository: creationRepository, ...scope })
        : queueMovieAcquisition({ ...prepared, repository: creationRepository, ...scope })
    }
    if (seasonNumbers.length === 1) {
      const prepared = await prepareTrackingTarget({ tmdbId: input.tmdbId!, mediaType: 'tv', seasonNumber: seasonNumbers[0], qualityPreference: '4K', metadataProvider })
      return queueTrackingInitialization({ ...prepared, repository: creationRepository, ...scope })
    }
    const prepared = await prepareSeriesTarget({ tmdbId: input.tmdbId!, qualityPreference: '4K', metadataProvider })
    const seasons = seasonNumbers.length ? prepared.seasons.filter(season => seasonNumbers.includes(season.seasonNumber)) : prepared.seasons
    if (!seasons.length) throw new Error('TMDB 中没有所选的季')
    return queueSeriesInitialization({ title: prepared.title, seasons, keyword: prepared.keyword, repository: withCreationMode(repository, input.mode, seasons.map(season => season.seasonNumber)), ...scope })
  }

  let result = await queue()
  if (result.status === 'already_tracked') {
    if (!input.force) throw new AlreadyTrackedError()
    // A forced re-acquisition drops this drive's tracking record, then queues afresh; the agent re-reads the folder.
    const kind = input.mediaType === 'movie' ? 'movie' : 'tv'
    for (const seasonNumber of kind === 'movie' ? [undefined] : seasonNumbers.length ? seasonNumbers : [undefined]) {
      const outcome = await repository.untrackTitle(input.tmdbId, scope, kind, seasonNumber)
      if (outcome.status === 'in_flight') throw new Error('该作品正在获取中，请等任务结束后再试')
    }
    result = await queue()
  }
  if (!result.workflowRunId) throw new Error('未能创建获取任务')
  wakeBoxPlayerHost()
  notifyBoxPlayerChanged(result.workflowRunId)
  const view = await getBoxPlayerRunView(result.workflowRunId)
  if (!view) throw new Error('获取任务已创建，但暂时无法读取任务状态')
  return view
}

export async function cancelBoxPlayerRun(workflowRunId: string): Promise<MediaAcquisitionRunView | null> {
  const repository=getBoxPlayerRepository()
  const snapshot=await repository.getWorkflowRunSnapshot(workflowRunId)
  if(snapshot?.workflowRun.status==='reserved'&&snapshot.title.type==='movie') {
    const outcome=await repository.untrackTitle(snapshot.title.tmdbId,{accountId:snapshot.accountId,connectedStorageId:snapshot.connectedStorageId},'movie')
    if(outcome.status==='in_flight')throw new Error('任务已开始执行，无法取消；可以等它结束后删除不需要的文件')
    notifyBoxPlayerChanged(workflowRunId)
    return null
  }
  const outcome = await repository.cancelQueuedWorkflowRun(workflowRunId)
  if (outcome.status !== 'cancelled') throw new Error('任务已开始执行，无法取消；可以等它结束后删除不需要的文件')
  notifyBoxPlayerChanged(workflowRunId)
  return null
}

export async function retryBoxPlayerRun(workflowRunId: string): Promise<MediaAcquisitionRunView | null> {
  const outcome = await getBoxPlayerRepository().retryFailedWorkflowRun(workflowRunId)
  if (outcome.status !== 'retried') throw new Error('只有失败的任务可以重试')
  wakeBoxPlayerHost()
  notifyBoxPlayerChanged(workflowRunId)
  return getBoxPlayerRunView(workflowRunId)
}

/** Stop tracking one season (or a movie) on the drive it was tracked on. */
export async function endBoxPlayerTracking(trackingId: string): Promise<null> {
  const [seasonId, connectedStorageId] = trackingId.split('@')
  const state = (await getBoxPlayerRepository().listAllTrackedSeasonStates()).find(item => item.season.id === seasonId && (item.connectedStorageId || '') === (connectedStorageId || ''))
  if (!state) return null
  const outcome = await getBoxPlayerRepository().untrackTitle(state.title.tmdbId, { accountId: state.accountId, connectedStorageId: state.connectedStorageId }, state.title.type === 'movie' ? 'movie' : 'tv', state.title.type === 'movie' ? undefined : state.season.seasonNumber)
  if (outcome.status === 'in_flight') throw new Error('该作品正在获取中，请等任务结束后再取消追更')
  notifyBoxPlayerChanged()
  return null
}

export async function runBoxPlayerPatrol(): Promise<void> {
  await runBoxPlayerPatrolNow()
}

export async function clearCompletedBoxPlayerRuns(): Promise<number> {
  const before = (await listBoxPlayerRunViews()).filter(run => run.finishedAt).length
  await getBoxPlayerRepository().setSetting(RUNS_CLEARED_SETTING, new Date().toISOString())
  notifyBoxPlayerChanged()
  return before
}

// ---------------------------------------------------------------------------
// Views for BoxPlayer's existing task / tracking / notification UI
// ---------------------------------------------------------------------------

export async function listBoxPlayerRunViews(limit = RECENT_RUN_LIMIT): Promise<MediaAcquisitionRunView[]> {
  const repository = getBoxPlayerRepository()
  const clearedAt = await repository.getSetting(RUNS_CLEARED_SETTING)
  const active = await repository.listActiveWorkflowRuns()
  active.push(...await listReservedWorkflowSnapshots(repository,limit))
  const ids = new Set(active.map(run => run.workflowRun.id))
  const snapshots = [...active]
  // boxplayer keeps no run history list; recent notifications point at the finished runs.
  for (const entry of await repository.listRecentNotificationsWithAccount({ limit: 200 })) {
    if (ids.has(entry.notification.workflowRunId)) continue
    ids.add(entry.notification.workflowRunId)
    const snapshot = await repository.getWorkflowRunSnapshot(entry.notification.workflowRunId, { accountId: entry.accountId, connectedStorageId: entry.connectedStorageId })
    if (snapshot) snapshots.push(snapshot)
    if (snapshots.length >= limit) break
  }
  const views = await Promise.all(snapshots
    .filter(snapshot => !clearedAt || !snapshot.workflowRun.finishedAt || snapshot.workflowRun.finishedAt > clearedAt)
    .map(snapshot => toRunView(snapshot)))
  return views.sort((left, right) => right.startedAt - left.startedAt).slice(0, limit)
}

export async function getBoxPlayerRunView(workflowRunId: string): Promise<MediaAcquisitionRunView | null> {
  const snapshot = await getBoxPlayerRepository().getWorkflowRunSnapshot(workflowRunId)
  return snapshot ? toRunView(snapshot) : null
}
/** Re-read the immutable task target and native account identity on every scan
 * attempt. Never use whichever source the foreground browser currently shows. */
export async function resolveBoxPlayerLanding(workflowRunId:string){
 const snapshot=await getBoxPlayerRepository().getWorkflowRunSnapshot(workflowRunId)
 if(!snapshot)throw Error('获取任务已移除')
 const run=await toRunView(snapshot)
 if(!['completed','partial'].includes(run.status))throw Error('获取任务尚未完成')
 const target=await getDriveTarget(snapshot.connectedStorageId);if(!target)throw Error('获取目标已移除')
 await validateNativeTarget(target)
 const folderId=providerFolderId(target.platform,run.landingFolderId||target.folderId)
 return {runId:run.id,sourceId:target.userId,platform:target.platform,driveId:target.driveId,folderId,finishedAt:run.finishedAt||0,metadata:{tmdbId:snapshot.title.tmdbId,mediaType:snapshot.title.type==='movie'?'movie':'tv',...(snapshot.title.type==='movie'?{}:{seasonNumber:snapshot.season.seasonNumber})}}
}

/** Lightweight per-title states for search-result badges. */
export async function listBoxPlayerStates(): Promise<MediaAcquisitionState[]> {
  const repository = getBoxPlayerRepository()
  const states: MediaAcquisitionState[] = []
  for (const run of await repository.listActiveWorkflowRuns()) states.push(toState(run, await getDriveTarget(run.connectedStorageId)))
  for (const tracked of await repository.listAllTrackedSeasonStates()) {
    if (states.some(state => state.mediaKey === mediaKey(tracked.title))) continue
    const target = await getDriveTarget(tracked.connectedStorageId)
    const missing = missingEpisodes(tracked)
    states.push({
      id: `${tracked.season.id}@${tracked.connectedStorageId || ''}`,
      status: missing.length ? 'partial' : 'completed',
      phase: 'finalize',
      progress: 100,
      activity: missing.length ? `已获取 ${obtainedEpisodes(tracked).length} 集，缺 ${missing.length} 集` : '已获取',
      mediaKey: mediaKey(tracked.title),
      title: tracked.title.title,
      mediaType: tracked.title.type,
      targetUserId: target?.userId || '',
      targetDriveId: target?.driveId || '',
      targetParentFileId: target?.folderId || ''
    })
  }
  return states
}

export async function listBoxPlayerTracking(): Promise<MediaAcquisitionTrackingItem[]> {
  const repository = getBoxPlayerRepository()
  const lastSweep = await repository.getSetting(LAST_SWEEP_SETTING)
  const nextCheckAt = nextSweepAt(await sweepTimes())
  return Promise.all((await repository.listAllTrackedSeasonStates())
    .filter(state => state.title.type !== 'movie')
    .map(async state => {
      const policy = await readExecutionPolicy(repository, state)
      const ongoing = !policy || policy.mode === 'legacy' || policy.mode === 'track'
      const obtained = obtainedEpisodes(state)
      return {
        id: `${state.season.id}@${state.connectedStorageId || ''}`,
        targetId: targetIdFor(state.title.id, state.connectedStorageId),
        tmdbId: state.title.tmdbId,
        title: state.title.title,
        mediaType: state.title.type === 'anime' ? 'anime' : 'tv',
        seasonNumber: state.season.seasonNumber,
        totalEpisodes: state.season.totalEpisodes,
        latestAiredEpisode: state.season.latestAiredEpisode,
        obtainedEpisodes: obtained.length,
        obtainedEpisodeNumbers: obtained,
        providerAheadEpisodes: state.episodes.filter(episode => episode.obtained && episode.metadataStatus === 'provider_ahead').map(episode => episodePartsFromCode(episode.episodeCode).episodeNumber),
        missingEpisodes: missingEpisodes(state),
        status: !ongoing ? 'ended' : state.season.status === 'completed' && !missingEpisodes(state).length ? 'complete' : 'tracking',
        ...(ongoing ? { nextCheckAt } : {}),
        ...(lastSweep ? { lastCheckedAt: Date.parse(lastSweep) } : {})
      } satisfies MediaAcquisitionTrackingItem
    }))
}

export async function listBoxPlayerNotifications(limit = 100): Promise<MediaAcquisitionNotification[]> {
  const repository = getBoxPlayerRepository()
  const [seenAt, clearedAt] = await Promise.all([repository.getSetting(NOTIFICATIONS_SEEN_SETTING), repository.getSetting(NOTIFICATIONS_CLEARED_SETTING)])
  const read = new Set(JSON.parse((await repository.getSetting(`${NOTIFICATIONS_SEEN_SETTING}_ids`)) || '[]') as string[])
  return (await repository.listRecentNotificationsWithAccount({ limit }))
    .map(entry => entry.notification)
    .filter(notification => !clearedAt || notification.createdAt > clearedAt)
    .map(notification => toNotification(notification, read.has(notification.id) || (!!seenAt && notification.createdAt <= seenAt)))
}

export async function markBoxPlayerNotificationsRead(ids?: string[]): Promise<void> {
  const repository = getBoxPlayerRepository()
  if (!ids?.length) await repository.setSetting(NOTIFICATIONS_SEEN_SETTING, new Date().toISOString())
  else {
    const read = new Set(JSON.parse((await repository.getSetting(`${NOTIFICATIONS_SEEN_SETTING}_ids`)) || '[]') as string[])
    ids.forEach(id => read.add(id))
    await repository.setSetting(`${NOTIFICATIONS_SEEN_SETTING}_ids`, JSON.stringify([...read].slice(-500)))
  }
  notifyBoxPlayerChanged()
}

export async function clearBoxPlayerNotifications(): Promise<number> {
  const count = (await listBoxPlayerNotifications()).length
  await getBoxPlayerRepository().setSetting(NOTIFICATIONS_CLEARED_SETTING, new Date().toISOString())
  notifyBoxPlayerChanged()
  return count
}

async function toRunView(snapshot: PersistedWorkflowRunSnapshot): Promise<MediaAcquisitionRunView> {
  const target = await getDriveTarget(snapshot.connectedStorageId)
  const steps = await getBoxPlayerRepository().listAgentSteps(snapshot.workflowRun.id).catch(() => [] as AgentStep[])
  const run = snapshot.workflowRun
  const policy = await readExecutionPolicy(getBoxPlayerRepository(), snapshot)
  const status = runStatus(snapshot)
  const notification = snapshot.notifications.at(-1)
  return {
    id: run.id,
    targetId: targetIdFor(snapshot.title.id, snapshot.connectedStorageId),
    kind: snapshot.title.type === 'movie' ? 'movie' : runKind(run.kind),
    status,
    phase: runPhase(snapshot),
    progress: status === 'queued' ? 0 : run.finishedAt ? 100 : Math.round(run.progress?.percent || 0),
    activity: run.progress?.activity || notification?.body || defaultActivity(status),
    attemptCount: run.autoRequeueCount || 0,
    searchAttemptCount: snapshot.resourceSnapshots.length,
    ...(run.nextAttemptAt ? { nextAttemptAt: Date.parse(run.nextAttemptAt) } : {}),
    startedAt: Date.parse(run.startedAt),
    ...(run.finishedAt ? { finishedAt: Date.parse(run.finishedAt) } : {}),
    ...(status === 'failed' && notification ? { errorMessage: notification.body } : {}),
    target: {
      id: targetIdFor(snapshot.title.id, snapshot.connectedStorageId),
      mediaKey: mediaKey(snapshot.title),
      tmdbId: snapshot.title.tmdbId,
      mediaType: snapshot.title.type,
      title: snapshot.title.title,
      alternativeTitles: snapshot.title.aliases,
      year: snapshot.title.year,
      ...(snapshot.title.type !== 'movie' ? { seasonNumber: snapshot.season.seasonNumber } : {}),
      targetUserId: target?.userId || '',
      targetDriveId: target?.driveId || '',
      targetPlatform: target?.platform || '',
      targetParentFileId: target?.folderId || '',
      ...(target?.preferredQuality ? { preferredQuality: target.preferredQuality } : {}),
      ...(target?.preferredLanguage ? { preferredLanguage: target.preferredLanguage } : {}),
      // Old targets may lack the preference; actual subtitle steps are positive
      // evidence that the workflow enabled it, never evidence that files landed.
      fetchSubtitles: target?.fetchSubtitles === true || steps.some(step => step.toolName === 'viewSubtitleSnapshot' || step.toolName === 'transferSubtitle'),
      trackingEnabled: policy && policy.mode !== 'legacy' ? policy.mode === 'track' : snapshot.title.type !== 'movie',
      createdAt: target?.createdAt || Date.parse(run.startedAt)
    },
    ...(snapshot.season.storageDirectoryId ? { landingFolderId: snapshot.season.storageDirectoryId } : {}),
    events: [...steps.map(step => toEvent(run.id, step)), ...snapshot.notifications.map(item => notificationEvent(run.id, item))],
    candidates: toCandidates(snapshot)
  }
}

function toCandidates(snapshot: PersistedWorkflowRunSnapshot): MediaAcquisitionCandidate[] {
  const byId = new Map(snapshot.resourceSnapshots.flatMap(resource => resource.candidates).map(candidate => [candidate.id, candidate]))
  return snapshot.transferAttempts.map(attempt => {
    const candidate = byId.get(attempt.candidateId)
    const kind = candidate?.type === 'magnet' ? 'magnet' : 'share'
    return {
      id: attempt.id,
      runId: snapshot.workflowRun.id,
      kind,
      sourcePlatform: candidate?.type || '',
      title: candidate?.title || attempt.candidateId,
      ...(attempt.providerMessage ? { detail: attempt.providerMessage } : {}),
      status: attempt.status === 'succeeded' ? 'imported' : 'failed',
      ...(attempt.status !== 'succeeded' && attempt.providerMessage ? { lastError: attempt.providerMessage } : {}),
      createdAt: Date.parse(snapshot.workflowRun.startedAt)
    } satisfies MediaAcquisitionCandidate
  })
}

function toState(snapshot: PersistedWorkflowRunSnapshot, target: BoxPlayerDriveTarget | null): MediaAcquisitionState {
  const status = runStatus(snapshot)
  return {
    id: snapshot.workflowRun.id,
    status,
    phase: runPhase(snapshot),
    progress: Math.round(snapshot.workflowRun.progress?.percent || 0),
    activity: snapshot.workflowRun.progress?.activity || defaultActivity(status),
    mediaKey: mediaKey(snapshot.title),
    title: snapshot.title.title,
    mediaType: snapshot.title.type,
    targetUserId: target?.userId || '',
    targetDriveId: target?.driveId || '',
    targetParentFileId: target?.folderId || ''
  }
}

function toEvent(runId: string, step: AgentStep): MediaAcquisitionEvent {
  return { id: `${runId}:step:${step.ordinal}`, runId, level: 'info', phase: phaseFor(step.phase), message: step.activity || step.toolName, data: { tool: step.toolName }, createdAt: Date.parse(step.at) }
}

function notificationEvent(runId: string, notification: NotificationEvent): MediaAcquisitionEvent {
  const failed = notification.kind.includes('fail')
  return { id: `${runId}:notification:${notification.id}`, runId, level: failed ? 'error' : 'info', phase: 'finalize', message: notification.body || notification.title, createdAt: Date.parse(notification.createdAt) }
}

function toNotification(notification: NotificationEvent, read: boolean): MediaAcquisitionNotification {
  return {
    id: notification.id,
    runId: notification.workflowRunId,
    mediaKey: notification.report?.tmdbId ? mediaKey({ type: notification.report.mediaType || 'tv', tmdbId: notification.report.tmdbId }) : notification.workflowRunId,
    title: notification.title,
    status: notificationStatus(notification),
    message: notification.body,
    read,
    createdAt: Date.parse(notification.createdAt)
  }
}

function notificationStatus(notification: NotificationEvent): MediaAcquisitionNotification['status'] {
  const status = notification.report?.status || notification.kind
  if (/fail|error/.test(status)) return 'failed'
  if (/no_coverage|not_found/.test(status)) return 'no_coverage'
  if (/partial|airing|missing/.test(status)) return 'partial'
  return 'completed'
}

function runStatus(snapshot: PersistedWorkflowRunSnapshot): MediaAcquisitionRunStatus {
  const run = snapshot.workflowRun
  if (run.status === 'succeeded') return 'completed'
  if (run.status === 'queued') return run.nextAttemptAt ? 'retry_wait' : 'queued'
  if (run.status !== 'running') return run.status
  const phase = run.progress?.phase
  if (phase === 'search') return 'searching'
  if (phase === 'pick') return 'selecting'
  if (phase === 'transfer') return 'transferring'
  if (phase === 'verify') return 'verifying'
  return phase ? 'organizing' : 'searching'
}

function runPhase(snapshot: PersistedWorkflowRunSnapshot): MediaAcquisitionPhase {
  const run = snapshot.workflowRun
  if (run.status === 'queued' || run.status === 'reserved') return 'queued'
  if (run.finishedAt) return 'finalize'
  return phaseFor(run.progress?.phase)
}

function phaseFor(phase: string | undefined): MediaAcquisitionPhase {
  if (phase === 'search') return 'search'
  if (phase === 'pick') return 'select'
  if (phase === 'transfer') return 'transfer'
  if (phase === 'verify') return 'verify'
  if (phase === 'organize' || phase === 'mark') return 'organize'
  if (phase === 'finalize') return 'finalize'
  return 'search'
}

function runKind(kind: string): MediaAcquisitionRunKind {
  if (kind === 'movie_init') return 'movie'
  if (kind === 'type3_monitor') return 'patrol'
  return 'season'
}

function defaultActivity(status: MediaAcquisitionRunStatus): string {
  const labels: Partial<Record<MediaAcquisitionRunStatus, string>> = { queued: '排队中', retry_wait: '网络暂时不可用，等待重试', reserved: '已预定，上映后自动获取', completed: '已完成', partial: '部分获取', no_coverage: '暂未找到可获取资源', failed: '获取失败' }
  return labels[status] || 'Agent 正在处理'
}

function obtainedEpisodes(state: TrackedSeasonState): number[] {
  return state.episodes.filter(episode => episode.obtained).map(episode => episodePartsFromCode(episode.episodeCode).episodeNumber).sort((a, b) => a - b)
}

function missingEpisodes(state: TrackedSeasonState): number[] {
  return state.episodes.filter(episode => !episode.obtained && episode.airStatus === 'aired').map(episode => episodePartsFromCode(episode.episodeCode).episodeNumber).sort((a, b) => a - b)
}

/** Same key the renderer builds from a TMDB result (`movie|tv:tmdb:<id>`); anime is a TMDB tv show. */
function mediaKey(title: { type: string; tmdbId: number }): string {
  return `${title.type === 'movie' ? 'movie' : 'tv'}:tmdb:${title.tmdbId}`
}

function targetIdFor(titleId: string, connectedStorageId: string | null): string {
  return `${titleId}@${connectedStorageId || ''}`
}

export function listBoxPlayerPlatformCapabilities(): PlatformCapabilityItem[] {
  return BOXPLAYER_PLATFORM_MATRIX.map(item => ({ ...item }))
}

function resolveTrackedScopeForTitle(
  states: TrackedSeasonState[],
  input: { titleKey?: string; tmdbId?: number; mediaType?: 'movie' | 'tv' | 'anime'; drive?: string }
): { titleKey: string; drive: string } {
  const candidates: string[] = []
  if (input.titleKey) candidates.push(input.titleKey)
  if (input.tmdbId) {
    const kind = input.mediaType === 'movie' ? 'movie' : 'tv'
    candidates.push(`tmdb_${kind}_${input.tmdbId}`)
  }
  const matched = states.filter(state =>
    (!candidates.length || candidates.includes(state.title.id))
    && (input.drive === undefined || input.drive === '' || userMessageDrive(state.connectedStorageId) === input.drive)
  )
  const first = matched[0]
  if (!first) throw new Error('找不到该作品的追踪记录，请先发起获取或追更')
  return {
    titleKey: first.title.id,
    drive: input.drive && input.drive !== 'auto' ? input.drive : userMessageDrive(first.connectedStorageId)
  }
}

export async function submitBoxPlayerReplaceRequest(input: {
  titleKey?: string
  tmdbId?: number
  mediaType?: 'movie' | 'tv' | 'anime'
  drive?: string
  body: string
  episodeTags?: string[]
}): Promise<{ status: 'queued' | 'already_running' | 'not_tracked'; workflowRunId: string | null; titleKey: string; drive: string; messageId: string }> {
  const body = String(input.body || '').trim()
  if (!body) throw new Error('请填写换源原因或筛选要求')
  assertReplacementIntent(body)
  const repository = getBoxPlayerRepository()
  const states = await repository.listAllTrackedSeasonStates()
  const workScope = resolveTrackedScopeForTitle(states, input)
  const work = { accountId: DEFAULT_ACCOUNT_ID, drive: workScope.drive, titleKey: workScope.titleKey }
  const now = new Date().toISOString()
  const episodeTags = (input.episodeTags || []).map(tag => String(tag).trim()).filter(Boolean).slice(0, 50)
  const message = await repository.createUserMessage({
    ...work,
    body,
    episodeTags,
    now
  })
  await repository.markUserMessagesUrgent({ ...work, now })
  const queued = await queueReplaceRequest({ repository, work, origin: 'user' })
  wakeBoxPlayerHost()
  notifyBoxPlayerChanged(queued.workflowRunId ?? undefined)
  return {
    status: queued.status,
    workflowRunId: queued.workflowRunId,
    titleKey: work.titleKey,
    drive: work.drive,
    messageId: message.id
  }
}

export async function listBoxPlayerWorkMessages(input: { titleKey?: string; drive?: string } = {}): Promise<WorkMessageView[]> {
  const repository = getBoxPlayerRepository()
  const states = await repository.listAllTrackedSeasonStates()
  const seen = new Set<string>()
  const scopes: Array<{ accountId: string; drive: string; titleKey: string }> = []
  for (const state of states) {
    if (input.titleKey && state.title.id !== input.titleKey) continue
    const drive = input.drive ?? userMessageDrive(state.connectedStorageId)
    if (input.drive !== undefined && userMessageDrive(state.connectedStorageId) !== input.drive) continue
    const key = `${state.title.id}@@${drive}`
    if (seen.has(key)) continue
    seen.add(key)
    scopes.push({ accountId: DEFAULT_ACCOUNT_ID, drive, titleKey: state.title.id })
  }
  const rows: WorkMessageView[] = []
  for (const scope of scopes) {
    const messages = await repository.listUserMessages(scope)
    for (const msg of messages) {
      rows.push({
        id: msg.id,
        titleKey: msg.titleKey,
        drive: msg.drive,
        body: msg.body,
        episodeTags: msg.episodeTags,
        status: msg.status,
        urgent: msg.urgent,
        runId: msg.runId,
        createdAt: msg.createdAt,
        processedAt: msg.processedAt,
        results: publicWorkResults(msg.reply)
      })
    }
  }
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function listBoxPlayerRejectedResources(input: { titleKey?: string } = {}): Promise<RejectedResourceView[]> {
  const repository = getBoxPlayerRepository()
  const states = await repository.listAllTrackedSeasonStates()
  const titleMap = new Map<string, string>()
  for (const state of states) titleMap.set(state.title.id, state.title.title)
  const keys = input.titleKey ? [input.titleKey] : [...new Set(states.map(s => s.title.id))]
  const rows: RejectedResourceView[] = []
  for (const titleKey of keys) {
    const items = await repository.listRejectedResources({ accountId: DEFAULT_ACCOUNT_ID, titleKey })
    const titleName = titleMap.get(titleKey) ?? await repository.getMediaTitleName(titleKey)
    for (const item of items) {
      rows.push({
        id: item.id,
        titleKey: item.titleKey,
        titleName,
        episode: item.episode,
        label: item.label,
        sizeBytes: item.sizeBytes,
        reason: item.reason,
        createdAt: item.createdAt
      })
    }
  }
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function listBoxPlayerAgentMemories(input: { scope?: 'title' | 'global'; titleKey?: string } = {}): Promise<AgentMemoryItemView[]> {
  const repository = getBoxPlayerRepository()
  const items: AgentMemoryItemView[] = []
  if (!input.scope || input.scope === 'global') {
    const globals = await repository.listAgentMemories({ accountId: DEFAULT_ACCOUNT_ID, scope: 'global', titleKey: null })
    for (const entry of globals) {
      items.push({
        id: entry.id,
        scope: entry.scope,
        titleKey: entry.titleKey,
        titleName: null,
        name: entry.name,
        description: entry.description,
        kind: entry.kind,
        body: entry.body,
        provider: entry.provider,
        updatedAt: entry.updatedAt
      })
    }
  }
  if (!input.scope || input.scope === 'title') {
    const states = await repository.listAllTrackedSeasonStates()
    const keys = input.titleKey ? [input.titleKey] : [...new Set(states.map(s => s.title.id))]
    for (const key of keys) {
      const memories = await repository.listAgentMemories({ accountId: DEFAULT_ACCOUNT_ID, scope: 'title', titleKey: key })
      if (!memories.length) continue
      const titleName = await repository.getMediaTitleName(key)
      for (const entry of memories) {
        items.push({
          id: entry.id,
          scope: entry.scope,
          titleKey: entry.titleKey,
          titleName,
          name: entry.name,
          description: entry.description,
          kind: entry.kind,
          body: entry.body,
          provider: entry.provider,
          updatedAt: entry.updatedAt
        })
      }
    }
  }
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function deleteBoxPlayerAgentMemory(input: { scope: 'title' | 'global'; titleKey?: string | null; name: string }): Promise<boolean> {
  const removed = await getBoxPlayerRepository().deleteAgentMemory({
    accountId: DEFAULT_ACCOUNT_ID,
    scope: input.scope,
    titleKey: input.scope === 'global' ? null : (input.titleKey ?? null),
    name: input.name
  })
  if (removed) notifyBoxPlayerChanged()
  return removed
}

export async function cleanBoxPlayerStaging(input: { targetId?: string } = {}): Promise<StagingCleanupReport> {
  if (!runtimeBound()) throw new Error('原生执行端口尚未绑定，请在完整桌面端清理暂存')
  const repository = getBoxPlayerRepository()
  const states = await repository.listAllTrackedSeasonStates()
  const storageIds = [...new Set(states.map(s => s.connectedStorageId).filter((id): id is string => typeof id === 'string' && id.length > 0))]
    .filter(id => !input.targetId || id === input.targetId)

  const drives: StagingJanitorDrive[] = []
  for (const storageId of storageIds) {
    const target = await getDriveTarget(storageId)
    if (!target || !isBoxPlayerPlatformSupported(target.platform)) continue
    const folderId = providerFolderId(target.platform, target.folderId)
    const scopedStates=states.filter(state=>state.connectedStorageId===storageId)
    drives.push({
      accountId: DEFAULT_ACCOUNT_ID,
      storageId: target.id,
      status: 'active',
      provider: storageBrandForPlatform(target.platform),
      tvCid: scopedStates.some(state=>state.title.type==='tv')?folderId:null,
      animeCid: scopedStates.some(state=>state.title.type==='anime')?folderId:null,
      executor: createStorageExecutor(target)
    })
  }
  if (!drives.length) {
    return { scannedDrives: 0, removed: 0, removedUntracked: 0, queued: 0, skippedDeep: 0, skippedUnmatched: 0, notRemoved: 0 }
  }
  const summary = {
    scannedDrives: drives.length,
    removed: 0,
    removedUntracked: 0,
    queued: 0,
    skippedDeep: 0,
    skippedUnmatched: 0,
    notRemoved: 0
  }
  await sweepOrphanStagingDirs({
    repository,
    drives,
    now: new Date().toISOString(),
    mayStartRun: () => true,
    log(line) {
      const m = /removed (\d+) empty(?:\s*\((\d+) could not be removed\))?,\s*queued (\d+) recovery/.exec(line)
      if (!m) return
      summary.removed += Number(m[1] || 0)
      summary.notRemoved += Number(m[2] || 0)
      summary.queued += Number(m[3] || 0)
      const untracked = /removed (\d+) untracked/.exec(line)
      if (untracked) summary.removedUntracked += Number(untracked[1] || 0)
      const unmatched = /skipped (\d+) unmatched/.exec(line)
      if (unmatched) summary.skippedUnmatched += Number(unmatched[1] || 0)
      const deep = /skipped (\d+) deep/.exec(line)
      if (deep) summary.skippedDeep += Number(deep[1] || 0)
    }
  })
  if (summary.queued > 0) wakeBoxPlayerHost()
  notifyBoxPlayerChanged()
  return summary
}
