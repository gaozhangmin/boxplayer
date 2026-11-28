import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
const host = vi.hoisted(() => ({ list: vi.fn(), native: vi.fn() }))
vi.mock('@/features/sources/drivers', () => ({ driver: () => ({ list: host.list }) }))
vi.mock('@/platform/native', async original => ({ ...await original<object>(), isNative: () => true, nativeCall: host.native }))
import { useFileSourcesStore } from '@/stores/fileSources'
import { planAndQueueIncrementalUpload } from '@/features/netdisk-agent/tools/uploadPlanner'
const folder = { id: 'existing-dir', name: 'Bundle', isDirectory: true, size: 0, playable: false }
const existingFile = { id: 'existing-file', name: 'same.txt', isDirectory: false, size: 4, playable: false }
beforeEach(() => {
  vi.resetAllMocks(); setActivePinia(createPinia())
  useFileSourcesStore().accounts = [{ id: 'quark-source', providerId: 'quark', name: 'Fixture', baseUrl: 'https://fixture.invalid', authOrigins: [] }]
  host.list.mockResolvedValue({ entries: [] })
  host.native.mockResolvedValue(['native-recursive-job'])
})
it.each(['ignore', 'refuse', 'overwrite', 'auto_rename'] as const)('queues an existing directory for recursive child conflict handling with %s', async conflict => {
  host.list.mockResolvedValue({ entries: [folder] })
  const result = await planAndQueueIncrementalUpload({ accountId: 'quark-source', targetParentId: 'target', pickKind: 'folders', conflict, localPaths: ['/fixture/Bundle'] })
  expect(result.skippedExisting).toEqual([])
  expect(result.toUpload.map(item => item.path)).toEqual(['/fixture/Bundle'])
  expect(host.native).toHaveBeenCalledExactlyOnceWith('transfer_upload_create', { accountId: 'quark-source', parent: 'target', paths: ['/fixture/Bundle'], conflict })
})
it('does not drop a same-name remote directory when local paths came from an external authorized selection', async () => {
  host.list.mockResolvedValue({ entries: [folder] })
  expect((await planAndQueueIncrementalUpload({ accountId: 'quark-source', localPaths: ['/fixture/Bundle'] })).skippedExisting).toEqual([])
  expect(host.native).toHaveBeenCalledOnce()
})
it('compares every remote page before skipping duplicate files and queueing directory roots', async () => {
  host.list.mockResolvedValueOnce({ entries: [folder], nextCursor: 'page-2' }).mockResolvedValueOnce({ entries: [existingFile] })
  const result = await planAndQueueIncrementalUpload({ accountId: 'quark-source', targetParentId: 'target', localPaths: ['/fixture/Bundle', '/fixture/same.txt', '/fixture/new.txt'] })
  expect(host.list.mock.calls.map(call => call[2])).toEqual([undefined, 'page-2'])
  expect(result.skippedExisting.map(item => item.name)).toEqual(['same.txt'])
  expect(result.toUpload.map(item => item.name)).toEqual(['Bundle', 'new.txt'])
  expect(host.native).toHaveBeenCalledWith('transfer_upload_create', expect.objectContaining({ paths: ['/fixture/Bundle', '/fixture/new.txt'] }))
})
it.each(['page-failed', 'repeated-cursor'])('does not enqueue after incomplete remote pagination: %s', async mode => {
  host.list.mockResolvedValueOnce({ entries: [], nextCursor: 'page-2' })
  if (mode === 'page-failed') host.list.mockRejectedValueOnce(new Error('fixture page unavailable'))
  else host.list.mockResolvedValue({ entries: [], nextCursor: 'page-2' })
  await expect(planAndQueueIncrementalUpload({ accountId: 'quark-source', localPaths: ['/fixture/new.txt'] })).rejects.toThrow()
  expect(host.native).not.toHaveBeenCalled()
})
it('keeps directory dry-run non-writing and does not claim the whole directory is already present', async () => {
  host.list.mockResolvedValue({ entries: [folder] })
  const result = await planAndQueueIncrementalUpload({ accountId: 'quark-source', localPaths: ['/fixture/Bundle'], pickKind: 'folders', dryRun: true })
  expect(result.toUpload).toHaveLength(1)
  expect(result.toUpload[0]!.reason).toContain('原生递归')
  expect(result.skippedExisting).toEqual([])
  expect(host.native).not.toHaveBeenCalled()
})
it('does not enqueue when cancelled while reading a remote page', async () => {
  const abort = new AbortController()
  host.list.mockImplementationOnce(async () => { abort.abort(); return { entries: [] } })
  await expect(planAndQueueIncrementalUpload({ accountId: 'quark-source', localPaths: ['/fixture/new.txt'], signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' })
  expect(host.native).not.toHaveBeenCalled()
})
it('does not report upload success when native returned an invalid empty receipt', async () => {
  host.native.mockResolvedValueOnce([])
  await expect(planAndQueueIncrementalUpload({ accountId: 'quark-source', localPaths: ['/fixture/new.txt'] })).rejects.toThrow('回执无效')
})
it('resolves numeric Baidu fs_id parent into real directory path before diffing and enqueueing', async () => {
  useFileSourcesStore().accounts = [{ id: 'baidu-source', providerId: 'baidu', name: 'Baidu', baseUrl: 'https://pan.baidu.com', authOrigins: [] }]
  host.list.mockResolvedValue({ entries: [existingFile] })
  const resolveBaiduLocation = vi.fn().mockResolvedValue('/BoxPlayer-E2E')
  const result = await planAndQueueIncrementalUpload({
    accountId: 'baidu-source',
    targetParentId: '1094711482849030',
    conflict: 'auto_rename',
    localPaths: ['/fixture/same.txt'],
    deps: { resolveBaiduLocation },
  })
  expect(resolveBaiduLocation).toHaveBeenCalledWith(expect.objectContaining({ id: 'baidu-source' }), '1094711482849030')
  expect(host.list).toHaveBeenCalledWith(expect.objectContaining({ id: 'baidu-source' }), '/BoxPlayer-E2E', undefined, undefined)
  expect(result.parent).toBe('/BoxPlayer-E2E')
  expect(host.native).toHaveBeenCalledWith('transfer_upload_create', expect.objectContaining({ accountId: 'baidu-source', parent: '/BoxPlayer-E2E', conflict: 'auto_rename' }))
})
