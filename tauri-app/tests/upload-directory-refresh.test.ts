import { beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { completedUploadChanges, useUploadDirectoryRefresh } from '@/features/files/uploadDirectoryRefresh'
import { snapshot, type TransferSnapshot, type UploadRecord } from '@/features/files/drive/nativeTransfers'
import { listen } from '@tauri-apps/api/event'
vi.mock('@/features/files/drive/nativeTransfers', () => ({ snapshot: vi.fn() }))
vi.mock('@/platform/native', () => ({ isNative: () => true, asAppError: (e: Error) => e }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
const data = (status: UploadRecord['status'] = 'completed', accountId = 'quark-test', parentId = 'folder'): TransferSnapshot => ({
  sequence: 1, uploads: [{ id: 'upload', status, accountId, parentId, taskId: 1, groupId: 1, providerId: 'quark', source: '/tmp/disposable', name: 'fixture.txt', size: 4, mtime: 0, isDirectory: false, offset: status === 'completed' ? 4 : 0, fileId: 'remote-fixture', rapid: false }], downloads: [],
  config: { schemaVersion: 1, revision: 0, downFileMax: 1, downThreadMax: 1, downGlobalSpeed: 0, downTaskSpeed: 0, uploadFileMax: 1, uploadGlobalSpeed: 0, uploadTaskSpeed: 0, notify: false, preventSleep: false, shutdownWhenFinished: false }
})
beforeEach(() => { vi.clearAllMocks(); vi.mocked(snapshot).mockResolvedValue(data('running')); vi.mocked(listen).mockResolvedValue(vi.fn()) })
it('refreshes only newly completed uploads in the displayed account and folder', () => {
  const scope = { sourceId: 'quark-test', parentId: 'folder' }
  expect(completedUploadChanges(new Set(), data('running'), scope).changed).toBe(false)
  const finished = completedUploadChanges(new Set(), data(), scope)
  expect(finished.changed).toBe(true)
  expect(completedUploadChanges(finished.completed, data(), scope).changed).toBe(false)
  expect(completedUploadChanges(new Set(), data('completed', 'other'), scope).changed).toBe(false)
  expect(completedUploadChanges(new Set(), data('completed', 'quark-test', 'other'), scope).changed).toBe(false)
})
it('observes native completion after the drawer closes and unsubscribes on unmount', async () => {
  let changed!: () => void
  const stop = vi.fn(), refresh = vi.fn(), failure = vi.fn()
  vi.mocked(listen).mockImplementation(async (_event, handler) => { changed = () => handler({} as never); return stop })
  const view = mount(defineComponent({ setup() { useUploadDirectoryRefresh(() => ({ sourceId: 'quark-test', parentId: 'folder' }), refresh, failure); return () => null } }))
  await flushPromises(); expect(refresh).not.toHaveBeenCalled()
  vi.mocked(snapshot).mockResolvedValue(data())
  changed(); await flushPromises(); expect(refresh).toHaveBeenCalledOnce(); expect(failure).not.toHaveBeenCalled()
  changed(); await flushPromises(); expect(refresh).toHaveBeenCalledOnce()
  view.unmount(); expect(stop).toHaveBeenCalledOnce()
})
it('coalesces in-flight updates and reads the current scope instead of refreshing the departed folder', async () => {
  let changed!: () => void, finish!: (v: TransferSnapshot) => void
  let scope = { sourceId: 'quark-test', parentId: 'folder' }
  const refresh = vi.fn(), failure = vi.fn()
  vi.mocked(listen).mockImplementation(async (_event, handler) => { changed = () => handler({} as never); return () => {} })
  vi.mocked(snapshot).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const view = mount(defineComponent({ setup() { useUploadDirectoryRefresh(() => scope, refresh, failure); return () => null } }))
  await flushPromises(); changed(); scope = { sourceId: 'other', parentId: 'other' }; finish(data())
  await flushPromises(); expect(refresh).not.toHaveBeenCalled(); expect(snapshot).toHaveBeenCalledTimes(2)
  view.unmount()
})
