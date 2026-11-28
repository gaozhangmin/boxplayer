import { afterEach, beforeEach, expect, test, setSystemTime } from 'bun:test'
import { Database } from 'bun:sqlite'
import { MockLanguageModelV3 } from 'ai/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openHost, closeHost, getBoxPlayerRepository, saveDriveTarget, getDriveTarget, getMultiDriveTargets } from '../host'
import { bindBoxPlayerRuntime, unbindBoxPlayerRuntime } from '../runtimeBindings'
import { createBoxPlayerRun, getBoxPlayerRunView, submitBoxPlayerReplaceRequest, retryBoxPlayerRun, listBoxPlayerTracking, listBoxPlayerRunViews, cancelBoxPlayerRun } from '../service'
import { runBoxPlayerPatrolNow, stopBoxPlayerHost } from '../engine'
import { executionModeKey, readExecutionPolicy, withCreationMode, withPatrolExecutionModes } from '../executionMode'
import { queueTrackingInitialization, reserveMovie } from '../upstream/commands'
import { FakeStorageExecutor } from '../upstream/fakes'
import type { MediaTitle, TrackedSeason } from '../upstream/domain'

let directory: string, database: string
let configPermits = 0, storageCalls = 0, metadataCalls = 0
const config = { model: null, boxplayerApiBaseURL: 'https://fixture.invalid' }
const title: MediaTitle = { id: 'tmdb_tv_42', tmdbId: 42, type: 'tv', title: 'Fixture', originalTitle: 'Fixture', aliases: [], year: 2026 }
const season: TrackedSeason = { id: title.id + '_s1', mediaTitleId: title.id, seasonNumber: 1, totalEpisodes: 2, latestAiredEpisode: 1, latestAiredSource: 'metadata', storageDirectoryId: 'folder-season', status: 'active', qualityPreference: '4K' }
const targetSpec = { platform: 'quark', userId: 'fixture-account', driveId: 'fixture-drive', folderId: 'root' }
const createInput = { kind: 'season' as const, mediaType: 'tv' as const, tmdbId: 42, seasonNumber: 1, title: 'Fixture', targetPlatform: 'quark', targetUserId: 'fixture-account', targetDriveId: 'fixture-drive', targetParentFileId: 'root' }
const model = new MockLanguageModelV3({ doGenerate: async () => ({ content: [{ type: 'tool-call', toolCallId: crypto.randomUUID(), toolName: 'reportNoCoverage', input: JSON.stringify({ reason: 'Fixture has no resources' }) }], finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage: { inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 0, text: 0, reasoning: 0 } }, warnings: [] }) })
beforeEach(async () => {
  setSystemTime(new Date('2026-11-20T02:00:00Z'))
  directory = mkdtempSync(join(tmpdir(), 'scout-mode-')); database = join(directory, 'host.db')
  await openHost(database)
  configPermits = storageCalls = metadataCalls = 0
  bindBoxPlayerRuntime({ requestConfig: async () => configPermits-- > 0 ? config : null,
    resolveStorage: () => { storageCalls++; return new FakeStorageExecutor() }, createModel: () => model,
    requestResource: async ({ url }) => {
      metadataCalls++
      const path = new URL(url).pathname
      const data = /\/season\//.test(path)
        ? { id: 421, season_number: Number(path.split('/').at(-1)), episodes: [{ episode_number: 1, air_date: '2026-11-01' }, { episode_number: 2, air_date: '2026-11-19' }] }
        : /\/tv\//.test(path)
          ? { id: 42, name: 'Fixture', original_name: 'Fixture', first_air_date: '2026-11-01', seasons: [{ season_number: 1, episode_count: 2, air_date: '2026-11-01' }, { season_number: 2, episode_count: 2, air_date: '2026-11-01' }], genres: [], origin_country: [] }
          : { code: 0, data: { results: {} } }
      return { ok: true, status: 200, data }
    }
  })
})
afterEach(() => { stopBoxPlayerHost(); unbindBoxPlayerRuntime(); closeHost(); setSystemTime(); rmSync(directory, { recursive: true, force: true }) })
async function seed(mode: 'download' | 'track' | undefined, drive = 'fixture-drive', seasonNumber = 1) {
  const target = await saveDriveTarget({ ...targetSpec, driveId: drive })
  const selectedSeason = { ...season, id: title.id + '_s' + seasonNumber, seasonNumber }
  const repo = getBoxPlayerRepository()
  const queued = await queueTrackingInitialization({ title, season: selectedSeason, keyword: title.title, connectedStorageId: target.id, repository: mode === undefined ? repo : withCreationMode(repo, mode) })
  const snapshot = (await repo.getWorkflowRunSnapshot(queued.workflowRunId!))!
  await repo.saveWorkflowRunSnapshot({ ...snapshot, workflowRun: { ...snapshot.workflowRun, status: 'no_coverage', finishedAt: new Date().toISOString() } })
  return { target, snapshot }
}

test('service consumes mode, rejects duplicates without policy changes, and keeps it across reopen', async () => {
  configPermits = 1
  const view = await createBoxPlayerRun({ ...createInput, mode: 'download', accountIdentity: 'fixture-primary-generation', secondaryTargets: [{ targetPlatform: 'quark', targetUserId: 'fixture-backup', targetDriveId: 'backup-drive', targetParentFileId: 'backup-folder', accountIdentity: 'fixture-backup-generation' }] })
  const repo = getBoxPlayerRepository()
  const snapshot = (await repo.getWorkflowRunSnapshot(view.id))!
  expect(await getDriveTarget(snapshot.connectedStorageId)).toMatchObject({ userId: createInput.targetUserId, accountIdentity: 'fixture-primary-generation' })
  const backupIds = await getMultiDriveTargets(snapshot.connectedStorageId)
  expect(backupIds).toHaveLength(1)
  expect(await getDriveTarget(backupIds[0])).toMatchObject({ userId: 'fixture-backup', accountIdentity: 'fixture-backup-generation' })
  expect((await readExecutionPolicy(repo, snapshot))!.mode).toBe('download')
  expect(view.target.trackingEnabled).toBe(false)
  const tracking = await listBoxPlayerTracking()
  expect(tracking).toEqual([expect.objectContaining({ status: 'ended' })])
  expect(tracking[0]!.nextCheckAt).toBeUndefined()
  configPermits = 1
  await createBoxPlayerRun({ ...createInput, mode: 'track', accountIdentity: 'fixture-primary-generation' }) // active duplicate returns the existing run
  expect((await readExecutionPolicy(repo, snapshot))!.mode).toBe('download')
  await repo.saveWorkflowRunSnapshot({ ...snapshot, workflowRun: { ...snapshot.workflowRun, status: 'succeeded', finishedAt: new Date().toISOString() } })
  configPermits = 1
  await expect(createBoxPlayerRun({ ...createInput, mode: 'track', accountIdentity: 'fixture-primary-generation' })).rejects.toThrow('不能重复创建')
  expect((await readExecutionPolicy(repo, snapshot))!.mode).toBe('download')
  closeHost(); await openHost(database)
  expect((await readExecutionPolicy(getBoxPlayerRepository(), snapshot))!.mode).toBe('download')
  expect(await getDriveTarget(snapshot.connectedStorageId)).toMatchObject({ accountIdentity: 'fixture-primary-generation' })
  expect(await getDriveTarget(backupIds[0])).toMatchObject({ accountIdentity: 'fixture-backup-generation' })
  expect((await getBoxPlayerRunView(view.id))!.target.trackingEnabled).toBe(false)
  expect(await withPatrolExecutionModes(getBoxPlayerRepository()).listAllTrackedSeasonStates()).toHaveLength(0)
  expect(await getBoxPlayerRepository().listAllTrackedSeasonStates()).toHaveLength(1)
})

test.each(['download', 'track', undefined] as const)('real host patrol consumes %s policy after restart', async mode => {
  const { snapshot } = await seed(mode)
  closeHost(); await openHost(database)
  configPermits = 1
  await runBoxPlayerPatrolNow()
  if (mode === 'download') {
    expect(storageCalls).toBe(0); expect(metadataCalls).toBe(0)
  } else {
    expect(storageCalls).toBeGreaterThan(0); expect(metadataCalls).toBeGreaterThan(0)
  }
  expect(await getBoxPlayerRepository().getWorkflowRunSnapshot(snapshot.workflowRun.id)).not.toBeNull()
}, 20000)

test('mode is isolated by drive and season; explicit replacement and dedup remain available', async () => {
  const first = await seed('download')
  await seed('track', 'other-drive')
  await seed('track', 'fixture-drive', 2)
  const repo = getBoxPlayerRepository()
  expect(await withPatrolExecutionModes(repo).listAllTrackedSeasonStates()).toHaveLength(2)
  const duplicate = await queueTrackingInitialization({ title, season, keyword: title.title, connectedStorageId: first.target.id, repository: withCreationMode(repo, 'track') })
  expect(duplicate.status).toBe('already_tracked')
  expect((await readExecutionPolicy(repo, first.snapshot))!.mode).toBe('download')
  const replacement = await submitBoxPlayerReplaceRequest({ titleKey: title.id, drive: first.target.id, body: 'Fixture replacement', episodeTags: ['S01E01'] })
  expect(replacement.messageId).toBeTruthy()
  expect((await repo.listAllTrackedSeasonStates()).length).toBe(3)
})

test.each(['download', 'reserve'] as const)('future movie %s keeps date gate, consumes its first released run once across restarts', async mode => {
  const repo = getBoxPlayerRepository()
  const target = await saveDriveTarget(targetSpec)
  const movie = { ...title, id: 'tmdb_movie_42', type: 'movie' as const, releaseDate: '2026-11-21' }
  await reserveMovie({ title: movie, repository: withCreationMode(repo, mode), connectedStorageId: target.id })
  let states = await repo.listAllTrackedSeasonStates()
  configPermits = 1; await runBoxPlayerPatrolNow()
  expect(metadataCalls).toBe(0)
  expect(storageCalls).toBeGreaterThan(0) // context resolution happens before upstream release gate
  expect((await readExecutionPolicy(repo, states[0]!))!.executionRunId).toBeNull()
  closeHost(); await openHost(database)
  setSystemTime(new Date('2026-11-22T02:00:00Z'))
  configPermits = 1; await runBoxPlayerPatrolNow()
  states = await getBoxPlayerRepository().listAllTrackedSeasonStates()
  expect((await readExecutionPolicy(getBoxPlayerRepository(), states[0]!))!.executionRunId).toBeTruthy()
  closeHost(); await openHost(database)
  expect(await withPatrolExecutionModes(getBoxPlayerRepository()).listAllTrackedSeasonStates()).toHaveLength(0)
  expect(await getBoxPlayerRepository().listAllTrackedSeasonStates()).toHaveLength(1)
}, 20000)

test('policy write failure rolls back task reservation instead of leaving runnable work without mode', async () => {
  const db = new Database(database)
  db.exec("CREATE TRIGGER reject_mode BEFORE INSERT ON app_settings WHEN NEW.key LIKE 'boxplayer_execution_mode:%' BEGIN SELECT RAISE(ABORT, 'fixture policy failure'); END")
  db.close()
  configPermits = 1
  await expect(createBoxPlayerRun({ ...createInput, mode: 'download' })).rejects.toThrow('fixture policy failure')
  expect(await getBoxPlayerRepository().listAllTrackedSeasonStates()).toHaveLength(0)
  expect(await getBoxPlayerRepository().listActiveWorkflowRuns()).toHaveLength(0)
})

test('invalid modes fail before config/metadata writes, and corrupt stored policy stops patrol', async () => {
  await expect(createBoxPlayerRun({ ...createInput, mode: 'invalid' as 'track' })).rejects.toThrow('无效')
  await expect(createBoxPlayerRun({ ...createInput, mode: 'reserve' })).rejects.toThrow('仅适用于电影')
  expect(metadataCalls).toBe(0)
  const { snapshot } = await seed('download')
  await getBoxPlayerRepository().setSetting(executionModeKey(snapshot), '{broken')
  configPermits = 1
  await expect(runBoxPlayerPatrolNow()).rejects.toThrow()
  expect(storageCalls).toBe(0)
})


test('completed download remains historical and deduplicated when later episodes air', async () => {
  const { snapshot, target } = await seed('download')
  const repo = getBoxPlayerRepository()
  await repo.saveWorkflowRunSnapshot({ ...snapshot, workflowRun: { ...snapshot.workflowRun, status: 'succeeded', finishedAt: new Date().toISOString() }, episodes: snapshot.episodes.map(episode => ({ ...episode, obtained: true })) })
  closeHost(); await openHost(database)
  setSystemTime(new Date('2026-12-20T02:00:00Z'))
  configPermits = 1; await runBoxPlayerPatrolNow()
  expect(storageCalls).toBe(0); expect(metadataCalls).toBe(0)
  const old = (await getBoxPlayerRepository().getWorkflowRunSnapshot(snapshot.workflowRun.id))!
  expect(old.workflowRun.status).toBe('succeeded')
  expect(old.episodes.every(episode => episode.obtained)).toBe(true)
  const duplicate = await queueTrackingInitialization({ title, season: { ...season, totalEpisodes: 5, latestAiredEpisode: 5 }, keyword: title.title, repository: getBoxPlayerRepository(), connectedStorageId: target.id })
  expect(duplicate.status).toBe('already_tracked')
})

test('explicit failed-run retry is queued and resumes after restart without enabling future tracking', async () => {
  const { snapshot } = await seed('download')
  const repo = getBoxPlayerRepository()
  await repo.saveWorkflowRunSnapshot({ ...snapshot, workflowRun: { ...snapshot.workflowRun, status: 'failed', finishedAt: new Date().toISOString() } })
  const retry = await retryBoxPlayerRun(snapshot.workflowRun.id)
  expect(retry!.status).toBe('queued')
  // Simulate an interrupted worker: openHost must requeue it without changing mode.
  await repo.saveWorkflowRunSnapshot({ ...snapshot, workflowRun: { ...snapshot.workflowRun, status: 'running' } })
  closeHost(); await openHost(database)
  expect((await getBoxPlayerRepository().getWorkflowRunSnapshot(snapshot.workflowRun.id))!.workflowRun.status).toBe('queued')
  expect((await readExecutionPolicy(getBoxPlayerRepository(), snapshot))!.mode).toBe('download')
  expect(await withPatrolExecutionModes(getBoxPlayerRepository()).listAllTrackedSeasonStates()).toHaveLength(0)
})

test('whole-series service creation persists mode for every selected season rather than only its lock season', async () => {
  configPermits = 1
  const { seasonNumber, ...input } = createInput
  const view = await createBoxPlayerRun({ ...input, mode: 'download' })
  const repo = getBoxPlayerRepository()
  const snapshot = (await repo.getWorkflowRunSnapshot(view.id))!
  expect(snapshot.workflowRun.kind).toBe('type1_package_init')
  const event = snapshot.workflowRun.auditEvents.find(event => event.type === 'series_init_queued')!
  const seasons = (event.data!.seasons as { seasonNumber: number }[])
  expect(seasons.map(season => season.seasonNumber)).toEqual([1, 2])
  for (const selected of seasons) expect((await readExecutionPolicy(repo, { ...snapshot, season: { ...snapshot.season, seasonNumber: selected.seasonNumber } }))!.mode).toBe('download')
})

test('unreleased reservations remain visible after restart and cancel only their own drive', async () => {
  const repo=getBoxPlayerRepository()
  const first=await saveDriveTarget(targetSpec)
  const second=await saveDriveTarget({...targetSpec,userId:'other-fixture-user',folderId:'other-fixture-folder'})
  const movie={...title,id:'tmdb_movie_42',type:'movie' as const,releaseDate:'2029-12-01'}
  const one=await reserveMovie({title:movie,repository:withCreationMode(repo,'reserve'),connectedStorageId:first.id})
  const two=await reserveMovie({title:movie,repository:withCreationMode(repo,'reserve'),connectedStorageId:second.id})
  closeHost();await openHost(database)
  const views=await listBoxPlayerRunViews()
  expect(views.filter(view=>view.status==='reserved')).toHaveLength(2)
  expect(await getBoxPlayerRepository().listActiveWorkflowRuns()).toHaveLength(0)
  await cancelBoxPlayerRun(one.workflowRunId!)
  expect(await getBoxPlayerRunView(one.workflowRunId!)).toBeNull()
  expect((await listBoxPlayerRunViews()).map(view=>view.id)).toEqual([two.workflowRunId!])
  expect((await getBoxPlayerRunView(two.workflowRunId!))!.status).toBe('reserved')
  expect(storageCalls).toBe(0)
})
