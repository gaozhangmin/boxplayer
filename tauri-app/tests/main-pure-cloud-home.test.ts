import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import LibraryWorkspace from '@/features/library/LibraryWorkspace.vue'
import { useFileSourcesStore } from '@/stores/fileSources'

const remoteLeadTitle = ref('')
vi.mock('@/features/servers/ServerHomeSections.vue', () => ({
  default: {
    name: 'ServerHomeSections',
    props: { hideFavorites: Boolean, hasLocalResume: Boolean },
    setup: () => ({ remoteLeadTitle }),
    template: '<div />',
  },
}))
vi.mock('vue-sonner', () => ({ toast: { error: vi.fn(), dismiss: vi.fn() } }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}))
vi.mock('@/platform/native', async original => ({
  ...(await original<object>()),
  isNative: () => false,
  nativeCall: vi.fn(async (command: string) => {
    if (command === 'media_library_load') {
      return { revision: 0, data: { music: [], books: [], notes: [], bookmarks: [], sources: [] } }
    }
    if (command === 'player_direct_video_history') return []
    return undefined
  }),
}))
vi.mock('@/features/library/catalog', async original => ({
  ...(await original<object>()),
  useVideoCatalog: () => ({
    scanning: false,
    scanCount: 0,
    scanMediaCounts: { music: 0, book: 0 },
    items: [],
    dailyRanking: [],
    data: { playlists: {}, series: {} },
    ensureLoaded: vi.fn().mockResolvedValue(undefined),
    load: vi.fn().mockResolvedValue(undefined),
    loadRanking: vi.fn().mockResolvedValue(undefined),
    refresh: vi.fn().mockResolvedValue(undefined),
    update: vi.fn(),
  }),
}))

let wrapper: ReturnType<typeof mount> | undefined

beforeEach(() => {
  vi.clearAllMocks()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  setActivePinia(createPinia())
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
})

it('shows connected cloud drives on Home instead of the empty-home dead end and emits cloud navigation', async () => {
  const sources = useFileSourcesStore()
  sources.accounts = [
    { id: 'ali-1', name: '我的阿里云盘', providerId: 'aliyun', baseUrl: '', authOrigins: [] },
  ]
  sources.replaceSnapshot({
    localFolders: [],
    drives: [{ id: 'ali-1', name: '我的阿里云盘', kind: 'remote', favorites: [] }],
    mediaServers: [],
    hasDirectURLs: false,
  })

  wrapper = mount(LibraryWorkspace, {
    props: { route: 'home', origin: 'home' },
    global: {
      stubs: {
        SourceManager: { template: '<div />' },
        UnifiedFilesPage: { template: '<div />' },
        NativeFilesDialogs: { template: '<div />' },
      },
    },
    attachTo: document.body,
  })
  await flushPromises()

  expect(wrapper.find('[data-testid="home-cloud-guide"]').exists()).toBe(true)
  expect(wrapper.text()).toContain('打开 我的阿里云盘')
  expect(wrapper.text()).not.toContain('主屏幕为空')

  await wrapper.get('[data-testid="home-open-cloud-ali-1"]').trigger('click')
  expect(wrapper.emitted('cloud')).toEqual([['ali-1']])
})

it('keeps regular SourceEmptyState when home layout is empty and no remote drives exist', async () => {
  const { default: usePlacement } = await import('@/stores/categoryPlacement')
  const sources = useFileSourcesStore()
  sources.replaceSnapshot({
    localFolders: [],
    drives: [],
    mediaServers: [],
    hasDirectURLs: false,
  })
  const placement = usePlacement()
  placement.ensureLoaded()
  await placement.applyHome({ hidden: ['sources', 'library', 'movies', 'tv', 'other'], order: [], titles: {} })

  wrapper = mount(LibraryWorkspace, {
    props: { route: 'home', origin: 'home' },
    global: {
      stubs: {
        SourceManager: { template: '<div />' },
        UnifiedFilesPage: { template: '<div />' },
        NativeFilesDialogs: { template: '<div />' },
      },
    },
    attachTo: document.body,
  })
  await flushPromises()

  expect(wrapper.find('[data-testid="home-cloud-guide"]').exists()).toBe(false)
  expect(wrapper.text()).toContain('主屏幕为空')
})
