import MediaDetailPage from '@/components/media-detail/MediaDetailPage.vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import type { VideoItem } from '@/features/library/catalog'

const fixture = vi.hoisted(() => ({
  nativeCalls: [] as Array<{ command: string; args: unknown }>,
  catalog: null as any,
  emitDuringHandoff: false,
  handoffListeners: [] as Array<(event: { payload: unknown }) => void>,
}))

vi.mock('@/platform/native', async original => {
  const actual = await original<typeof import('@/platform/native')>()
  return {
    ...actual,
    isNative: () => true,
    localList: vi.fn(async (sourceId: string, path: string) => ({ sourceId, relativePath: path, parentPath: null, entries: [] })),
    nativeCall: vi.fn(async (command: string, args?: any) => {
      fixture.nativeCalls.push({ command, args })
      if (command === 'agent_session_list') return []
      if (command === 'agent_active_summary') return { awaitingApprovalPlans: 0, reconcilingRuns: 0, planningRuns: 0 }
      if (command === 'agent_session_detail') {
        return {
          session: {
            id: args.sessionId,
            title: '交接会话',
            preferredMode: 'workspace',
            boundContextJson: null,
            contextLocked: true,
            activeRunId: null,
            archived: false,
            createdAt: '2026-11-18T10:00:00Z',
            updatedAt: '2026-11-18T10:00:00Z',
          },
          messages: [],
          runs: [],
          plans: [],
          actions: [],
          receipts: [],
        }
      }
      if (command === 'agent_handoff') {
        const receipt = {
          session: {
            id: 'sess-handoff-1',
            title: args.seed.title,
            preferredMode: 'workspace',
            boundContextJson: args.seed.boundContextJson,
            contextLocked: true,
            activeRunId: null,
            archived: false,
            createdAt: '2026-11-18T10:00:00Z',
            updatedAt: '2026-11-18T10:00:00Z',
          },
          prompt: args.seed.prompt || null,
        }
        if (fixture.emitDuringHandoff) for (const listener of fixture.handoffListeners) listener({ payload: receipt })
        return receipt
      }
      if (command === 'agent_run_begin') {
        return {
          id: 'run-handoff-1',
          sessionId: args.input.sessionId,
          recipeId: null,
          subagentKind: args.input.subagentKind,
          status: 'planning',
          snapshotIdentitiesJson: '{}',
          errorCode: null,
          errorMessage: null,
          startedAt: '2026-11-18T10:00:00Z',
          finishedAt: null,
        }
      }
      if (command === 'agent_run_append_message') {
        return {
          id: `msg-${Date.now()}`,
          sessionId: args.input.sessionId,
          parentId: null,
          role: args.input.role,
          partsJson: args.input.partsJson,
          modelId: null,
          tokenUsageJson: null,
          createdAt: '2026-11-18T10:00:01Z',
        }
      }
      if (command === 'agent_run_finish') return { id: args.input.runId, status: args.input.status }
      if (command === 'trakt_status') return { connected: false, settings: { enabled: true, range: -1 } }
      if (command === 'accounts_list' || command === 'local_sources') return []
      if (command === 'preferences_load') return { favorites: [] }
      if (command === 'settings_load') return { sidebarCollapsed: false }
      if (command === 'intelligence_config') return { settings: {} }
      return []
    }),
  }
})

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, callback: (event: { payload: unknown }) => void) => {
    if (event === 'agent:handoff') fixture.handoffListeners.push(callback)
    return () => { fixture.handoffListeners = fixture.handoffListeners.filter(item => item !== callback) }
  }),
}))

vi.mock('vue-sonner', () => ({
  Toaster: { template: '<div/>' },
  toast: { info: vi.fn(), error: vi.fn(), success: vi.fn(), dismiss: vi.fn() },
}))

vi.mock('@/features/servers/ServerHomeSections.vue', () => ({
  default: { name: 'ServerHomeSections', template: '<div/>' },
}))

vi.mock('@/features/library/catalog', async original => ({
  ...(await original<typeof import('@/features/library/catalog')>()),
  useVideoCatalog: () => fixture.catalog,
}))

vi.mock('@/features/media/electron/utils/usageLimit', () => ({
  isPro: () => false,
  requireMediaAcquisitionPro: () => {
    throw new Error('Pro required')
  },
}))

vi.mock('@/features/intelligence/secureConfig', () => ({
  readSecureAIConfig: () => ({ settings: {} }),
  loadSecureAIConfig: async () => ({ settings: {} }),
  saveSecureAIConfig: vi.fn(async () => {}),
}))

vi.mock('@/features/intelligence/cc-switch/providerConfig', () => ({
  BUILT_IN_MODELS: [{ id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4' }],
  listProviders: async () => [],
}))

import Main from '@/entries/main/App.vue'
import GlobalSearchWorkspace from '@/features/intelligence/GlobalSearchWorkspace.vue'
import LibraryWorkspace from '@/features/library/LibraryWorkspace.vue'
import MainSidebarNav from '@/features/files/MainSidebarNav.vue'
import { useAgentContextBridge } from '@/features/netdisk-agent/state/useAgentContextBridge'
import { useAgentStore } from '@/features/netdisk-agent/state/useAgentStore'

let wrappers: Array<ReturnType<typeof mount>> = []
const savedStorage = new Map<string, string>()

describe('netdisk-agent handoff and sidebar integration (NA-P1.5 / NA-P1.6)', () => {
  beforeEach(() => {
    savedStorage.clear()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => savedStorage.get(k) ?? null,
      setItem: (k: string, v: string) => savedStorage.set(k, v),
      removeItem: (k: string) => savedStorage.delete(k),
      clear: () => savedStorage.clear(),
    })
    setActivePinia(createPinia())
    fixture.nativeCalls = []
    fixture.emitDuringHandoff = false
    fixture.handoffListeners = []
    const item: VideoItem = {
      id: 'tmdb-tv-909',
      sourceId: 'src-quark',
      fileId: 'file-909',
      fileName: 'Andor.S01E01.mkv',
      name: '安多',
      seriesName: '安多',
      type: 'tv',
      local: false,
      addedAt: '2026-11-18T00:00:00Z',
      genres: ['Sci-Fi'],
      size: 1024,
      tmdbId: 83867,
      seasonNumber: 1,
      folderPath: '/美剧/安多',
    }
    const data = reactive({
      revision: 1,
      items: [item],
      playlists: {} as Record<string, string[]>,
      series: {} as Record<string, string[]>,
    })
    fixture.catalog = reactive({
      data,
      get items() {
        return data.items
      },
      dailyRanking: [],
      load: vi.fn(),
      loadRanking: vi.fn(),
      cancelScan: vi.fn(),
      play: vi.fn(),
      playMany: vi.fn(),
      patch: vi.fn(),
      update: vi.fn(),
      scan: vi.fn(),
      remove: vi.fn(),
    })
  })

  afterEach(() => {
    for (const w of wrappers) w.unmount()
    wrappers = []
    document.body.innerHTML = ''
    vi.clearAllMocks()
  })

  it('submits a handoff prompt once when the event arrives before its IPC reply', async () => {
    const store = useAgentStore()
    await store.init()
    fixture.emitDuringHandoff = true
    await store.handoffToMainAgent({ title: '验收', prompt: '仅做只读检查', preferredMode: 'workspace', boundContextJson: JSON.stringify({ kind: 'global_search', selectedItems: [], searchQuery: '验收', updatedAt: new Date().toISOString() }) })
    await flushPromises()
    expect(fixture.nativeCalls.filter(call => call.command === 'agent_run_begin')).toHaveLength(1)
    expect(fixture.nativeCalls.filter(call => call.command === 'agent_run_append_message' && (call.args as any).input.role === 'user')).toHaveLength(1)
    store.dispose()
  })

  it('hands off GlobalSearch query cleanly without mutating PageGlobalSearch into a chat UI', async () => {
    const bridge = useAgentContextBridge()
    const wrapper = mount(GlobalSearchWorkspace, {
      props: { query: '流浪地球' },
      global: {
        stubs: {
          PageGlobalSearch: {
            props: ['query'],
            data: () => ({ currentQuery: '流浪地球' }),
            methods: {
              setQuery(v: string) {
                ;(this as any).currentQuery = v
              },
            },
            template: '<div data-testid="pure-global-search"><input :value="currentQuery" /><slot name="actions" /></div>',
          },
        },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()

    expect(wrapper.find('[data-testid="agent-composer-input"]').exists()).toBe(false)
    await wrapper.get('[data-testid="global-search-handoff-btn"]').trigger('click')
    await flushPromises()

    const handoffCall = fixture.nativeCalls.find(c => c.command === 'agent_handoff')
    expect(handoffCall).toBeTruthy()
    expect(bridge.activeContext?.kind).toBe('global_search')
    expect(bridge.activeContext?.searchQuery).toBe('流浪地球')
  })

  it('hands off MediaDetail missing/repair context from LibraryWorkspace without editing upstream MediaDetail.vue', async () => {
    const bridge = useAgentContextBridge()
    const wrapper = mount(LibraryWorkspace, {
      props: { route: 'tv/all' },
      attachTo: document.body,
      global: {
        stubs: {
          MediaDetail: {
            props: ['mediaItem'],
            emits: ['back'],
            components: { MediaDetailPage },
            // Keep the actual detail header-actions host used by the workspace Teleport.
            template: `<MediaDetailPage data-testid="stub-media-detail" :item-key="String(mediaItem.id)" :title="mediaItem.name" play-label="开始播放" @back="$emit('back')" />`,
          },
        },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()

    await wrapper.get('.media-card').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="media-detail-agent-handoff"]').exists()).toBe(true))

    expect(wrapper.findAll('[data-testid="media-detail-agent-handoff"]')).toHaveLength(1)
    const handoffBtn = wrapper.get('.detail-header .detail-header-actions [data-testid="media-detail-agent-handoff"]')
    await handoffBtn.trigger('click')
    await flushPromises()

    const handoffCall = fixture.nativeCalls.find(c => c.command === 'agent_handoff')
    expect(handoffCall).toBeTruthy()
    expect(bridge.activeContext?.kind).toBe('media_detail')
    expect(bridge.activeContext?.mediaSeed?.tmdbId).toBe(83867)
    expect(bridge.activeContext?.mediaSeed?.title).toBe('安多')
    expect(fixture.nativeCalls.filter(c => c.command === 'agent_handoff')).toHaveLength(1)
    expect(bridge.activeContext?.mediaSeed).toMatchObject({ mediaType: 'tv', seasonNumber: 1, sourceId: 'src-quark', folderPath: '/美剧/安多' })
  })

  it('omits the sidebar 网盘助手 entry and keeps the toolbar button & Cmd/Ctrl+I drawer toggle', async () => {
    const wrapper = mount(Main, {
      attachTo: document.body,
      global: {
        stubs: {
          LibraryWorkspace: { template: '<div/>' },
          FileBrowser: { template: '<div data-testid="stub-file-browser"/>' },
          AgentWorkspace: { template: '<div data-testid="stub-agent-workspace"/>' },
          FileAgentDrawer: {
            props: ['open'],
            template: '<div v-if="open" data-testid="stub-file-agent-drawer"/>',
          },
        },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()

    // MainSidebarNav remains intact; the sidebar has no assistant entry.
    const sidebarNav = wrapper.findComponent(MainSidebarNav)
    expect(sidebarNav.find('[data-testid="sidebar-netdisk-agent"]').exists()).toBe(false)
    const sectionTitles = sidebarNav.findAll('.group-heading, .nav-section-title, nav button').map(b => b.text().trim())
    expect(sectionTitles).toContain('媒体库')
    expect(sectionTitles).toContain('文件与来源')
    expect(wrapper.find('[data-testid="sidebar-netdisk-agent"]').exists()).toBe(false)
    expect(wrapper.find('aside.sidebar').text()).not.toContain('网盘助手')

    // Switch to Files view and verify the retained toolbar button + Cmd/Ctrl+I.
    await wrapper.findAll('nav button').find(b => b.text().trim() === '文件与来源')!.trigger('click')
    await flushPromises()

    const agentStore = useAgentStore()
    expect(agentStore.drawerOpen).toBe(false)
    await wrapper.get('[data-testid="files-agent-toggle"]').trigger('click')
    await flushPromises()
    expect(agentStore.drawerOpen).toBe(true)
    expect(wrapper.find('[data-testid="stub-file-agent-drawer"]').exists()).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', ctrlKey: true }))
    await flushPromises()
    expect(agentStore.drawerOpen).toBe(false)
  })
})
