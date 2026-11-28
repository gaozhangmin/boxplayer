import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openHost, closeHost, getBoxPlayerRepository, saveDriveTarget, saveMultiDriveTargets } from '../host'
import { createAccountContextResolver, stopBoxPlayerHost } from '../engine'
import { providerFolderId } from '../driveIdentity'
import { allowedResourceTypesForBrands } from '../resources'
import { bindBoxPlayerRuntime, unbindBoxPlayerRuntime } from '../runtimeBindings'
import { dispatch, request } from '../protocol'
import { queueTrackingInitialization } from '../upstream/commands'
import { FakeStorageExecutor } from '../upstream/fakes'
import type { MediaTitle, TrackedSeason } from '../upstream/domain'

let directory: string
const title: MediaTitle = { id: 'tmdb_tv_505', tmdbId: 505, type: 'tv', title: 'Capability Fixture', originalTitle: 'Capability Fixture', aliases: [], year: 2026 }
const season: TrackedSeason = { id: 'tmdb_tv_505_s1', mediaTitleId: title.id, seasonNumber: 1, totalEpisodes: 6, latestAiredEpisode: 3, latestAiredSource: 'metadata', storageDirectoryId: '', status: 'active', qualityPreference: '4K' }
const primarySpec = { platform: 'quark', userId: 'acct-primary', driveId: 'drive-primary', folderId: 'root-primary' }
const secondarySpec = { platform: '115', userId: 'acct-secondary', driveId: 'drive-secondary', folderId: '0' }

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'tauri-scout-caps-'))
  await openHost(join(directory, 'boxplayer.db'))
})

afterEach(() => {
  stopBoxPlayerHost()
  unbindBoxPlayerRuntime()
  closeHost()
  rmSync(directory, { recursive: true, force: true })
})

describe('mediary-scout host capability integration (NA-P1.5)', () => {
  it('exposes replace_request, work messages, rejected candidates, memories and staging cleanup', async () => {
    const repo = getBoxPlayerRepository()
    const target = await saveDriveTarget(primarySpec)
    await queueTrackingInitialization({
      title,
      season,
      keyword: title.title,
      repository: repo,
      connectedStorageId: target.id,
      createWorkflowRunId: () => 'run-cap-init',
    })

    await repo.addRejectedResources({
      accountId: 'acct_default',
      titleKey: title.id,
      now: '2026-11-18T10:00:00Z',
      items: [{ messageId: null, episode: 'E01', linkKey: 'pan115://bad', label: 'Wrong-Sub.mkv', sizeBytes: 1024, reason: '字幕错误' }],
    })
    await repo.upsertAgentMemory({
      accountId: 'acct_default',
      titleKey: title.id,
      entry: { scope: 'title', name: 'prefer-sub', description: '优先简中内嵌', kind: 'works', body: '该剧某字幕组稳定可用', provider: target.id },
      now: '2026-11-18T10:00:00Z',
    })

    const storage = new FakeStorageExecutor()
    await storage.createDirectory({ name: 'staging-oldrun', parentId: 'root-primary' })
    bindBoxPlayerRuntime({
      requestConfig: async () => null,
      resolveStorage: () => storage,
      requestResource: async () => ({ ok: true, status: 200, data: {} }),
    })

    const queuedReplace = await dispatch('submitReplaceRequest', {
      titleKey: title.id,
      drive: target.id,
      body: '第1集画质不对，换一个4K版本',
      episodeTags: ['S01E01'],
    }) as any
    expect(queuedReplace.titleKey).toBe(title.id)
    expect(queuedReplace.messageId).toMatch(/^msg_/)

    const msgs = await dispatch('listWorkMessages', { titleKey: title.id }) as any[]
    expect(msgs).toHaveLength(1)
    expect(msgs[0].body).toContain('4K')

    const rejected = await dispatch('listRejectedResources', { titleKey: title.id }) as any[]
    expect(rejected).toHaveLength(1)
    expect(rejected[0].label).toBe('Wrong-Sub.mkv')

    const memories = await dispatch('listAgentMemories', { scope: 'title', titleKey: title.id }) as any[]
    expect(memories).toHaveLength(1)
    expect(memories[0].name).toBe('prefer-sub')
    expect(memories[0].titleName).toBe('Capability Fixture')

    expect(await dispatch('deleteAgentMemory', { scope: 'title', titleKey: title.id, name: 'prefer-sub' })).toBe(true)
    expect(await dispatch('listAgentMemories', { scope: 'title', titleKey: title.id })).toEqual([])

    const cleanup = await dispatch('cleanStaging', { targetId: target.id }) as any
    expect(cleanup.scannedDrives).toBe(1)

    const caps = await dispatch('platformCapabilities', {}) as any[]
    expect(caps.filter(c => c.status === 'enabled').map(c => c.platform)).toEqual(['115', 'quark', 'guangya', 'cloud123', 'aliyun', 'pikpak'])
    expect(caps.find(c => c.platform === '189')?.status).toBe('deferred')
  })

  it('resolves ordered multi-drive contexts when secondary targets are bound', async () => {
    const primary = await saveDriveTarget(primarySpec)
    const secondary = await saveDriveTarget(secondarySpec)
    await saveMultiDriveTargets(primary.id, [secondary.id])

    const fakePrimary = Object.assign(new FakeStorageExecutor(), { getSpace: async () => ({ totalBytes: 1000, usedBytes: 900 }) })
    const fakeSecondary = Object.assign(new FakeStorageExecutor(), { getSpace: async () => ({ totalBytes: 2000, usedBytes: 100 }) })

    bindBoxPlayerRuntime({
      requestConfig: async () => ({ model: null, boxplayerApiBaseURL: 'https://fixture.invalid' }),
      resolveStorage: entry => entry.id === secondary.id ? fakeSecondary : fakePrimary,
      requestResource: async () => ({ ok: true, status: 200, data: {} }),
    })

    const ctx = await createAccountContextResolver({ model: null, boxplayerApiBaseURL: 'https://fixture.invalid' })('acct_default', primary.id)
    expect(ctx.drives?.map(d => [d.storageId, d.provider, d.space?.usedBytes])).toEqual([
      [primary.id, 'quark', 900],
      [secondary.id, 'pan115', 100],
    ])
    expect(allowedResourceTypesForBrands(['quark', 'guangya'])).toEqual(expect.arrayContaining(['quark', 'guangya', 'magnet']))
    expect(allowedResourceTypesForBrands(['quark', 'pan115'])).toEqual(['quark', 'magnet'])
    expect(providerFolderId('guangya', 'guangya_root')).toBe('')
    expect(providerFolderId('guangya', '0')).toBe('')
    expect(providerFolderId('guangya', '1971806295223246932')).toBe('1971806295223246932')
  })

  it('validates invalid arguments on new protocol methods safely', async () => {
    expect(await request({ id: 10, method: 'submitReplaceRequest', args: { body: '' } })).toMatchObject({ error: { code: 'BOXPLAYER_STORAGE', message: 'Invalid replace message' } })
    expect(await request({ id: 11, method: 'deleteAgentMemory', args: { scope: 'bad', name: 'x' } })).toMatchObject({ error: { code: 'BOXPLAYER_STORAGE', message: 'Invalid memory scope' } })
  })
})

it('queues real nonempty orphan recovery for an anime tracked under a shared library root', async () => {
  const repository=getBoxPlayerRepository(),target=await saveDriveTarget(primarySpec)
  const storage=new FakeStorageExecutor()
  const anime={...title,type:'anime' as const}
  const show=await storage.createDirectory({name:anime.title+' (2026) {tmdb-505}',parentId:primarySpec.folderId})
  const seasonDirectory=await storage.createDirectory({name:'Season 01',parentId:show})
  const staging=await storage.createDirectory({name:'staging-missing-fixture-run',parentId:show})
  const queued=await queueTrackingInitialization({title:anime,season:{...season,storageDirectoryId:seasonDirectory},keyword:anime.title,repository,connectedStorageId:target.id})
  const snapshot=(await repository.getWorkflowRunSnapshot(queued.workflowRunId!))!
  await repository.saveWorkflowRunSnapshot({...snapshot,workflowRun:{...snapshot.workflowRun,status:'succeeded',finishedAt:'2026-11-18T00:00:00Z'}})
  storage.listTree=async ({directoryId})=>directoryId===staging?[{path:'Fixture.S01E01.mp4',providerFileId:'fixture-video',sizeBytes:64}]:[]
  bindBoxPlayerRuntime({requestConfig:async()=>null,resolveStorage:()=>storage,requestResource:async()=>({ok:true,status:200,data:{}})})
  const report=await dispatch('cleanStaging',{targetId:target.id}) as any
  expect(report).toMatchObject({queued:1,removed:0,skippedUnmatched:0})
  const active=await repository.listActiveWorkflowRuns()
  expect(active).toHaveLength(1)
  expect(active[0]!.workflowRun.kind).toBe('staging_recovery')
  expect(active[0]!.title.type).toBe('anime')
  expect(active[0]!.workflowRun.auditEvents.some(event=>event.data?.stagingDirectoryId===staging)).toBe(true)
})
