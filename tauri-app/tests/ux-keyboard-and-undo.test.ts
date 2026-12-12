import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SettingsApp from '@/entries/settings/App.vue'
import MediaDetailPage from '@/components/media-detail/MediaDetailPage.vue'
import ServerPerson from '@/features/servers/electron/ServerPerson.vue'
import TauriDirectoryController from '@/features/files/TauriDirectoryController.vue'
import MediaPanRight from '@/features/files/electron/MediaPanRight.vue'
import { defaultSettings } from '@/platform/contracts'
import * as native from '@/platform/native'
import { useSettingsStore } from '@/stores/settings'
import { useFileSourcesStore } from '@/stores/fileSources'
import { resetSystemFontsCache } from '@/features/settings/systemFonts'

const mockToastSuccess = vi.hoisted(() => vi.fn())
const mockMessageError = vi.hoisted(() => vi.fn())
const mockWindowClose = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ close: mockWindowClose, label: 'main' }),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
  emit: vi.fn(async () => {}),
}))
vi.mock('@/features/sources/transport', async orig => ({
  ...await orig<object>(),
  accountsList: vi.fn(async () => []),
}))
vi.mock('@/features/library/catalog', () => ({
  useVideoCatalog: () => ({
    items: [],
    data: { items: [], playlists: {}, series: {} },
    scanning: false,
    error: '',
    ensureLoaded: vi.fn(async () => {}),
    load: vi.fn(async () => {}),
    refreshIfChanged: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    play: vi.fn(async () => {}),
    playMany: vi.fn(async () => {}),
    scanFolder: vi.fn(async () => true),
    removeFolder: vi.fn(async () => {}),
  }),
}))
vi.mock('@/features/files/adapters/sourceServices', async orig => ({
  ...await orig<typeof import('@/features/files/adapters/sourceServices')>(),
  message: { error: mockMessageError, success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('@/platform/native', async orig => ({
  ...await orig<typeof import('@/platform/native')>(),
  isNative: vi.fn(() => true),
  runtimeInfo: vi.fn(async () => ({ schemaVersion: 1, platform: 'macos', dataDirectory: '/dev-only', version: '6.0.4', pendingOpen: [] })),
  localSources: vi.fn(async () => []),
  localList: vi.fn(async () => ({
    sourceId: 'local-1',
    relativePath: '',
    parentPath: '',
    entries: [{ name: 'Movies', relativePath: 'Movies', isDirectory: true, playable: false, size: 0, modified: 0 }],
  })),
  listSystemFonts: vi.fn(async () => ['PingFang SC']),
  nativeCall: vi.fn(async (cmd: string) => cmd === 'transfer_snapshot' ? { sequence: 0, uploads: [], downloads: [] } : undefined),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  onSettingsChanged: vi.fn(async () => () => {}),
}))
vi.mock('vue-sonner', () => ({
  Toaster: { template: '<div />' },
  toast: { dismiss: vi.fn(), success: mockToastSuccess, error: vi.fn(), info: vi.fn() },
}))

beforeEach(() => {
  vi.clearAllMocks()
  resetSystemFontsCache()
  window.history.replaceState({}, '', '/settings.html')
  vi.mocked(native.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(native.updateSettings).mockResolvedValue(defaultSettings())
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Tauri UX keyboard navigation and edge recovery', () => {
  it('filters settings panels with Cmd+F, navigates with arrows/Enter, resets empty state, and clears filter before closing on Escape', async () => {
    const pinia = createPinia()
    const wrapper = mount(SettingsApp, { attachTo: document.body, global: { plugins: [pinia] } })
    try {
      await useSettingsStore(pinia).initialize()
      await flushPromises()

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true, cancelable: true }))
      await flushPromises()
      const filterInput = wrapper.get<HTMLInputElement>('[data-testid="settings-panel-filter"]')
      expect(document.activeElement).toBe(filterInput.element)

      await filterInput.setValue('socks5')
      await flushPromises()
      const visibleTabs = wrapper.findAll('.settings-tab')
      expect(visibleTabs.map(tab => tab.attributes('data-testid'))).toEqual(['settings-nav-network'])

      await filterInput.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(wrapper.get('[data-testid="settings-nav-network"]').attributes('aria-current')).toBe('page')

      await filterInput.trigger('keydown', { key: 'Escape' })
      await flushPromises()
      expect(filterInput.element.value).toBe('')
      expect(mockWindowClose).not.toHaveBeenCalled()

      await filterInput.setValue('zzz-no-such-setting')
      await flushPromises()
      expect(wrapper.findAll('.settings-tab')).toHaveLength(0)
      expect(wrapper.get('.settings-nav-empty').text()).toContain('没有匹配的设置项')
      await wrapper.get('.settings-nav-empty button').trigger('click')
      await flushPromises()
      expect(filterInput.element.value).toBe('')
      expect(wrapper.findAll('.settings-tab').length).toBeGreaterThan(10)

      await filterInput.trigger('keydown', { key: 'ArrowDown' })
      expect(document.activeElement).toBe(wrapper.get('[data-testid="settings-nav-sync"]').element)
      await wrapper.get('[data-testid="settings-nav-sync"]').trigger('keydown', { key: 'ArrowDown' })
      expect(document.activeElement).toBe(wrapper.get('[data-testid="settings-nav-general"]').element)
      await wrapper.get('[data-testid="settings-nav-general"]').trigger('keydown', { key: 'End' })
      expect(document.activeElement).toBe(wrapper.get('[data-testid="settings-nav-about"]').element)
    } finally {
      wrapper.unmount()
    }
  })

  it('closes MediaDetailPage and ServerPerson on Escape even when focus rests on document.body', async () => {
    const detail = mount(MediaDetailPage, {
      attachTo: document.body,
      props: { itemKey: 'movie-1', title: 'Test Movie', playLabel: 'Play' },
    })
    try {
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(detail.emitted('back')).toHaveLength(1)
    } finally {
      detail.unmount()
    }

    const person = mount(ServerPerson, {
      attachTo: document.body,
      props: {
        person: { id: 'p1', name: 'Test Actor', role: 'Actor' } as any,
        items: [],
      },
    })
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(person.emitted('back')).toHaveLength(1)
    } finally {
      person.unmount()
    }
  })

  it('offers one-click undo when removing a folder bookmark and preserves directory listing on transient action errors', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const sources = useFileSourcesStore(pinia)
    sources.replaceSnapshot({
      localFolders: [{ id: 'local-1', name: 'Local' }],
      drives: [],
      mediaServers: [],
      hasDirectURLs: false,
    })
    sources.bookmark('local-1', 'Movies', 'My Movies', true)
    const folderCatalog = {
      scanFolder: vi.fn(async () => {}),
      removeFolder: vi.fn(async () => {}),
    }
    const wrapper = mount(TauriDirectoryController, {
      attachTo: document.body,
      global: {
        plugins: [pinia],
        stubs: {
          FilesFolderToolbar: true,
          SavedVideoPlaylists: true,
          MediaEmptyFolder: true,
          NativeFilesDialogs: true,
          MediaCollectionPicker: true,
          MediaMetadataEditorModal: true,
          MediaPersonalRatingModal: true,
          MediaShareModal: true,
          LocalMediaFileCard: { props: ['name'], template: '<button>{{ name }}</button>' },
        },
      },
      props: {
        source: { id: 'local:local-1', kind: 'localFolder', sourceId: 'local-1', title: 'Local' },
        folderCatalog,
      },
    })
    try {
      await flushPromises()
      const browser = wrapper.getComponent(MediaPanRight)
      const file = browser.props('files')[0]!
      expect(file.name).toBe('Movies')

      browser.vm.$emit('fileAction', 'favorite', file)
      await flushPromises()
      expect(sources.preferences.favorites).toHaveLength(0)
      expect(mockToastSuccess).toHaveBeenCalledTimes(1)
      const [, toastOptions] = mockToastSuccess.mock.calls[0]!
      expect(toastOptions.action.label).toBe('撤销')

      toastOptions.action.onClick()
      await flushPromises()
      expect(sources.preferences.favorites).toHaveLength(1)
      expect(sources.preferences.favorites[0]?.name).toBe('My Movies')

      folderCatalog.removeFolder.mockRejectedValueOnce(new Error('Catalog busy'))
      browser.vm.$emit('fileAction', 'favorite', file)
      await flushPromises()
      expect(mockMessageError).toHaveBeenCalledWith('Catalog busy')
      expect(wrapper.find('.browser-error').exists()).toBe(false)
      expect(wrapper.findComponent(MediaPanRight).exists()).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })
})
