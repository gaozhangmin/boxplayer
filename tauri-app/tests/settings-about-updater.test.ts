import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import App from '@/entries/settings/App.vue'
import { defaultSettings } from '@/platform/contracts'
import * as native from '@/platform/native'

const events = vi.hoisted(() => ({ handlers: new Map<string, (event: { payload: unknown }) => void>() }))
const catalogFixture = vi.hoisted(() => ({ ensureLoaded: vi.fn(), update: vi.fn() }))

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
    checkAppUpdate: vi.fn(),
    installAppUpdate: vi.fn(),
    onAppUpdateProgress: vi.fn(async (handler: (progress: any) => void) => {
      events.handlers.set('app-update:progress', event => handler(event.payload))
      return () => events.handlers.delete('app-update:progress')
    }),
    openWebsite: vi.fn(),
  }
})
vi.mock('vue-sonner', () => ({
  Toaster: { template: '<div />' },
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}))

beforeEach(() => {
  vi.clearAllMocks()
  events.handlers.clear()
  window.history.replaceState({}, '', '/settings.html?panel=about')
  vi.mocked(native.isNative).mockReturnValue(true)
  vi.mocked(native.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(native.runtimeInfo).mockResolvedValue({
    schemaVersion: 1,
    platform: 'macos',
    dataDirectory: '/tmp/boxplayer',
    version: '6.0.0',
    pendingOpen: [],
  })
  vi.mocked(native.checkAppUpdate).mockResolvedValue({
    currentVersion: '6.0.0',
    latestVersion: '6.1.0',
    hasUpdate: true,
    canInstallInApp: true,
    releaseUrl: 'https://github.com/gaozhangmin/boxplayer/releases/tag/v6.1.0',
    releaseNotes: 'Fix playback and sync',
    publishedAt: '2026-12-01T10:00:00Z',
  })
  vi.mocked(native.installAppUpdate).mockResolvedValue()
  vi.mocked(native.openWebsite).mockResolvedValue()
})

async function renderAbout() {
  const pinia = createPinia()
  const wrapper = mount(App, { global: { plugins: [pinia] } })
  const { useSettingsStore } = await import('@/stores/settings')
  await useSettingsStore(pinia).initialize()
  await flushPromises()
  return wrapper
}

describe('settings about updater', () => {
  it('auto-checks updates, shows green sidebar dot, and installs silent in-app update', async () => {
    const wrapper = await renderAbout()
    expect(wrapper.find('[data-testid="about-update-dot"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="settings-nav-about"]').attributes('title')).toContain('有新版本')
    expect(wrapper.get('[data-testid="about-version"]').text()).toContain('6.0.0')
    expect(wrapper.get('[data-testid="about-status"]').text()).toContain('检测到新版本: 6.1.0')
    expect(wrapper.get('[data-testid="about-update-cta"]').text()).toContain('更新到 v6.1.0')

    await wrapper.get('[data-testid="about-link-recent"]').trigger('click')
    expect(wrapper.get('[data-testid="about-notes-panel"]').text()).toContain('Fix playback and sync')

    await wrapper.get('[data-testid="about-link-github"]').trigger('click')
    expect(native.openWebsite).toHaveBeenCalledWith('github')
    await wrapper.get('[data-testid="about-link-website"]').trigger('click')
    expect(native.openWebsite).toHaveBeenCalledWith('website')
    await wrapper.get('[data-testid="about-link-changelog"]').trigger('click')
    expect(native.openWebsite).toHaveBeenCalledWith('changelog')

    await wrapper.get('[data-testid="about-update-cta"]').trigger('click')
    expect(native.installAppUpdate).toHaveBeenCalledTimes(1)

    events.handlers.get('app-update:progress')?.({
      payload: { stage: 'downloading', downloaded: 50, total: 100, percent: 50 },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="about-update-cta"]').text()).toContain('50%')
    expect(wrapper.get('[data-testid="about-status"]').text()).toContain('正在下载更新… 50%')

    events.handlers.get('app-update:progress')?.({
      payload: { stage: 'installing', downloaded: 100, total: 100, percent: 100 },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="about-update-cta"]').text()).toContain('正在更新…')
    wrapper.unmount()
  })

  it('falls back to opening releases page when in-app installation is unavailable', async () => {
    vi.mocked(native.checkAppUpdate).mockResolvedValue({
      currentVersion: '6.0.0',
      latestVersion: '6.1.0',
      hasUpdate: true,
      canInstallInApp: false,
      releaseUrl: 'https://github.com/gaozhangmin/boxplayer/releases/tag/v6.1.0',
      releaseNotes: '',
      publishedAt: '',
    })
    const wrapper = await renderAbout()
    await wrapper.get('[data-testid="about-update-cta"]').trigger('click')
    expect(native.installAppUpdate).not.toHaveBeenCalled()
    expect(native.openWebsite).toHaveBeenCalledWith('releases')
    wrapper.unmount()
  })
})
