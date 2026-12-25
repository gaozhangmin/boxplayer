import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import App from '@/entries/settings/App.vue'
import { defaultSettings } from '@/platform/contracts'
import * as native from '@/platform/native'

const events = vi.hoisted(() => ({ handlers: new Map<string, (event: { payload: unknown }) => void>() }))
const catalogFixture = vi.hoisted(() => ({ ensureLoaded: vi.fn(), update: vi.fn(), load: vi.fn(async () => {}) }))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    events.handlers.set(name, handler)
    return () => events.handlers.delete(name)
  }),
  emit: vi.fn(async () => {}),
}))
vi.mock('@/features/sources/transport', async original => ({
  ...await original<object>(),
  accountsList: vi.fn(async () => []),
}))
vi.mock('@/features/library/catalog', async original => ({
  ...await original<object>(),
  useVideoCatalog: () => catalogFixture,
}))
vi.mock('@/platform/native', async importOriginal => {
  const actual = await importOriginal<typeof import('@/platform/native')>()
  return {
    ...actual,
    isNative: vi.fn(() => true),
    runtimeInfo: vi.fn(),
    listSystemFonts: vi.fn(async () => ['PingFang SC']),
    nativeCall: vi.fn(),
    localSources: vi.fn(async () => []),
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    onSettingsChanged: vi.fn(async () => () => {}),
    checkAppUpdate: vi.fn(async () => ({
      currentVersion: '6.0.0',
      latestVersion: '6.0.0',
      hasUpdate: false,
      canInstallInApp: true,
      releaseUrl: '',
      releaseNotes: '',
      publishedAt: '',
    })),
    onAppUpdateProgress: vi.fn(async () => () => {}),
    accountSyncStatus: vi.fn(),
    accountSyncPrepareRecovery: vi.fn(),
    accountSyncCancelRecovery: vi.fn(async () => {}),
    accountSyncUnlock: vi.fn(),
    accountSyncOverwriteCloud: vi.fn(),
    accountSyncOverwriteDevice: vi.fn(),
    accountSyncRollbackCloud: vi.fn(),
  }
})
vi.mock('vue-sonner', () => ({
  Toaster: { template: '<div />' },
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}))

beforeEach(() => {
  vi.clearAllMocks()
  events.handlers.clear()
  window.history.replaceState({}, '', '/settings.html?panel=sync')
  vi.mocked(native.isNative).mockReturnValue(true)
  vi.mocked(native.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(native.runtimeInfo).mockResolvedValue({
    schemaVersion: 1,
    platform: 'windows',
    dataDirectory: '/tmp/boxplayer',
    version: '6.0.0',
    pendingOpen: [],
  })
})

async function renderSync() {
  const pinia = createPinia()
  const wrapper = mount(App, { global: { plugins: [pinia] } })
  const { useSettingsStore } = await import('@/stores/settings')
  await useSettingsStore(pinia).initialize()
  await flushPromises()
  return wrapper
}

describe('Tauri settings sync panel', () => {
  it('renders cross-platform account sync and Trakt without iCloud controls or footnotes', async () => {
    vi.mocked(native.accountSyncStatus).mockResolvedValue({
      signedIn: true,
      email: 'user@example.com',
      userId: '00000000-0000-4000-8000-000000000001',
      hasLocalDek: true,
      localSourceCount: 2,
      localMediaCount: 5,
      cloudExists: true,
      revision: 3,
      hasRollback: false,
      cloudSourceCount: 2,
      cloudMediaCount: 5,
      devicePlatform: 'ios',
      committedAt: '2026-11-30T00:00:00Z',
      usedBytes: 2048,
      maxSnapshotBytes: 20 * 1024 * 1024,
      hasPassphrase: true,
      hasRecoveryEnvelope: true,
    })

    const wrapper = await renderSync()
    expect(wrapper.find('[data-testid="account-sync-section"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="account-sync-overwrite-cloud"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="account-sync-overwrite-device"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="account-sync-rollback"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="settings-open-trakt"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="account-sync-scope-note"]').text()).toContain('不含本机文件夹')
    expect(wrapper.text()).not.toContain('iCloud')
    wrapper.unmount()
  })

  it('shows a first recovery key before upload and waits for explicit acknowledgment', async () => {
    vi.mocked(native.accountSyncStatus).mockResolvedValue({
      signedIn: true,
      email: 'user@example.com',
      userId: '00000000-0000-4000-8000-000000000001',
      hasLocalDek: false,
      localSourceCount: 1,
      localMediaCount: 2,
      cloudExists: false,
      revision: 0,
      hasRollback: false,
      cloudSourceCount: 0,
      cloudMediaCount: 0,
      devicePlatform: null,
      committedAt: null,
      usedBytes: 0,
      maxSnapshotBytes: 20 * 1024 * 1024,
      hasPassphrase: false,
      hasRecoveryEnvelope: false,
    })
    vi.mocked(native.accountSyncPrepareRecovery).mockResolvedValue({ id: 'prepared-1', userId: '00000000-0000-4000-8000-000000000001', recoveryKey: 'BPXK-TEST-RECOVERY-KEY' })
    vi.mocked(native.accountSyncOverwriteCloud).mockResolvedValue({
      snapshotId: 'snap-1',
      revision: 1,
      sourceCount: 1,
      mediaWorkCount: 2,
      recoveryKeyCreated: null,
    })

    const wrapper = await renderSync()
    await wrapper.get('[data-testid="account-sync-overwrite-cloud"]').trigger('click')
    await wrapper.get('[data-testid="account-sync-confirm-submit"]').trigger('click')
    await flushPromises()

    expect(native.accountSyncOverwriteCloud).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="account-sync-recovery-key"]').text()).toContain('BPXK-TEST-RECOVERY-KEY')
    await wrapper.get('[data-testid="account-sync-recovery-cancel"]').trigger('click')
    expect(native.accountSyncCancelRecovery).toHaveBeenCalledWith('prepared-1')
    expect(native.accountSyncOverwriteCloud).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="account-sync-overwrite-cloud"]').trigger('click')
    await wrapper.get('[data-testid="account-sync-confirm-submit"]').trigger('click')
    await flushPromises()
    expect(native.accountSyncOverwriteCloud).not.toHaveBeenCalled()
    wrapper.unmount()
    const reopened = await renderSync()
    await reopened.get('[data-testid="account-sync-overwrite-cloud"]').trigger('click')
    await reopened.get('[data-testid="account-sync-confirm-submit"]').trigger('click')
    await flushPromises()
    expect(native.accountSyncOverwriteCloud).not.toHaveBeenCalled()
    await reopened.get('[data-testid="account-sync-recovery-confirm"]').trigger('click')
    await flushPromises()
    expect(native.accountSyncOverwriteCloud).toHaveBeenCalledWith(undefined, undefined, 'prepared-1')
    reopened.unmount()
  })

  it('refreshes cloud state after a lost acknowledged upload reply without retrying or reissuing the key', async () => {
    const initial = {
      signedIn: true, email: 'user@example.com', userId: 'fixture-user',
      hasLocalDek: false, localSourceCount: 1, localMediaCount: 2,
      cloudExists: false, revision: 0, hasRollback: false,
      cloudSourceCount: 0, cloudMediaCount: 0, devicePlatform: null, committedAt: null,
      usedBytes: 0, maxSnapshotBytes: 20 * 1024 * 1024, hasPassphrase: false,
      hasRecoveryEnvelope: false,
    }
    vi.mocked(native.accountSyncStatus).mockResolvedValue(initial)
    vi.mocked(native.accountSyncPrepareRecovery).mockResolvedValue({ id: 'fixture-token', userId: 'fixture-user', recoveryKey: 'BPXK-TEST-RECOVERY-KEY' })
    vi.mocked(native.accountSyncOverwriteCloud).mockRejectedValueOnce(new Error('reply lost'))
    const wrapper = await renderSync()
    await wrapper.get('[data-testid="account-sync-overwrite-cloud"]').trigger('click')
    await wrapper.get('[data-testid="account-sync-confirm-submit"]').trigger('click')
    await flushPromises()
    expect(native.accountSyncOverwriteCloud).not.toHaveBeenCalled()
    vi.mocked(native.accountSyncStatus).mockResolvedValue({ ...initial, cloudExists: true, revision: 1, hasLocalDek: true, hasRecoveryEnvelope: true })
    await wrapper.get('[data-testid="account-sync-recovery-confirm"]').trigger('click')
    await flushPromises()
    expect(native.accountSyncOverwriteCloud).toHaveBeenCalledTimes(1)
    expect(native.accountSyncPrepareRecovery).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="account-sync-recovery-key"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="account-sync-summary"]').text()).toContain('#1')
    wrapper.unmount()
  })

  it('prompts unlock when local DEK is missing on overwrite-device and renders N-1 rollback when available', async () => {
    vi.mocked(native.accountSyncStatus).mockResolvedValue({
      signedIn: true,
      email: 'user@example.com',
      userId: '00000000-0000-4000-8000-000000000001',
      hasLocalDek: false,
      localSourceCount: 0,
      localMediaCount: 0,
      cloudExists: true,
      revision: 4,
      hasRollback: true,
      cloudSourceCount: 3,
      cloudMediaCount: 10,
      devicePlatform: 'android',
      committedAt: '2026-11-30T00:00:00Z',
      usedBytes: 4096,
      maxSnapshotBytes: 20 * 1024 * 1024,
      hasPassphrase: false,
      hasRecoveryEnvelope: true,
    })
    vi.mocked(native.accountSyncUnlock).mockResolvedValue({ keyVersion: 1 })
    vi.mocked(native.accountSyncOverwriteDevice).mockResolvedValue({
      snapshotId: 'snap-4',
      revision: 4,
      sourceCount: 3,
      mediaWorkCount: 10,
    })
    vi.mocked(native.accountSyncRollbackCloud).mockResolvedValue({
      snapshotId: 'snap-3',
      revision: 5,
      hasRollback: false,
    })

    const wrapper = await renderSync()
    await wrapper.get('[data-testid="account-sync-overwrite-device"]').trigger('click')
    expect(wrapper.find('[data-testid="account-sync-unlock-dialog"]').exists()).toBe(true)

    await wrapper.get('[data-testid="account-sync-unlock-input"]').setValue('BPXK-6DQ5')
    await wrapper.get('[data-testid="account-sync-unlock-submit"]').trigger('click')
    await flushPromises()
    expect(native.accountSyncUnlock).toHaveBeenCalledWith('BPXK-6DQ5', false)

    expect(wrapper.find('[data-testid="account-sync-confirm-dialog"]').exists()).toBe(true)
    await wrapper.get('[data-testid="account-sync-confirm-submit"]').trigger('click')
    await flushPromises()
    expect(native.accountSyncOverwriteDevice).toHaveBeenCalled()

    await wrapper.get('[data-testid="account-sync-rollback"]').trigger('click')
    await wrapper.get('[data-testid="account-sync-confirm-submit"]').trigger('click')
    await flushPromises()
    expect(native.accountSyncRollbackCloud).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('restores remote favorite folders while preserving local bookmarks on overwrite-device', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    })
    localStorage.setItem('tauri.filePreferences', JSON.stringify({
      favorites: [
        { id: JSON.stringify(['local-1', '/Movies']), sourceId: 'local-1', path: '/Movies', name: 'Local', local: true },
        { id: JSON.stringify(['stale-1', '']), sourceId: 'stale-1', path: '', name: 'Stale', local: false },
      ],
    }))
    vi.mocked(native.accountSyncStatus).mockResolvedValue({
      signedIn: true,
      email: 'user@example.com',
      userId: '00000000-0000-4000-8000-000000000001',
      hasLocalDek: true,
      localSourceCount: 1,
      localMediaCount: 0,
      cloudExists: true,
      revision: 3,
      hasRollback: false,
      cloudSourceCount: 1,
      cloudMediaCount: 10,
      devicePlatform: 'android',
      committedAt: '2026-12-01T00:00:00Z',
      usedBytes: 4096,
      maxSnapshotBytes: 20 * 1024 * 1024,
      hasPassphrase: false,
      hasRecoveryEnvelope: true,
    })
    vi.mocked(native.accountSyncOverwriteDevice).mockResolvedValue({
      snapshotId: 'snap-3',
      revision: 3,
      sourceCount: 1,
      mediaWorkCount: 10,
      musicTrackCount: 433,
      favoriteFolders: [
        { sourceId: 'ali-restored', path: '', name: 'All files', local: false },
      ],
    })

    const wrapper = await renderSync()
    await wrapper.get('[data-testid="account-sync-overwrite-device"]').trigger('click')
    await wrapper.get('[data-testid="account-sync-confirm-submit"]').trigger('click')
    await flushPromises()

    const saved = JSON.parse(localStorage.getItem('tauri.filePreferences') || '{}')
    expect(saved.favorites).toEqual([
      { id: JSON.stringify(['local-1', '/Movies']), sourceId: 'local-1', path: '/Movies', name: 'Local', local: true },
      { id: JSON.stringify(['ali-restored', '']), sourceId: 'ali-restored', path: '', name: 'All files', local: false },
    ])
    expect(catalogFixture.load).toHaveBeenCalled()
    expect(wrapper.text()).toMatch(/433 (tracks|首音乐)/)
    vi.unstubAllGlobals()
    wrapper.unmount()
  })
})
