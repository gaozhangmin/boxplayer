import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const mockHost = vi.hoisted(() => ({
  calls: [] as Array<{ command: string; args: unknown }>,
  boxplayerCalls: [] as Array<{ method: string; args: unknown }>,
  memories: [
    {
      id: 'mem-1',
      scope: 'title' as const,
      titleKey: 'tmdb_tv_101',
      titleName: '三体',
      name: 'prefer-4k-hdr',
      description: '优先简中内封字幕',
      kind: 'works',
      body: '某某压制组双语准确',
      provider: 'src-quark',
      updatedAt: '2026-11-18T10:00:00Z',
    },
  ],
  messages: [
    {
      id: 'msg-1',
      titleKey: 'tmdb_tv_101',
      drive: 'src-quark',
      body: '第2集字幕不同步',
      episodeTags: ['S01E02'],
      status: 'pending' as const,
      urgent: true,
      runId: null,
      createdAt: '2026-11-18T10:00:00Z',
      processedAt: null,
    },
  ],
  rejected: [
    {
      id: 'rej-1',
      titleKey: 'tmdb_tv_101',
      titleName: '三体',
      episode: 'E02',
      label: 'Bad-Sub.mkv',
      sizeBytes: 2048,
      reason: '字幕错位',
      createdAt: '2026-11-18T10:00:00Z',
    },
  ],
  sessions: [
    {
      id: 'sess-existing',
      title: '我的夸克 / 动画目录',
      preferredMode: 'drawer',
      boundContextJson: null,
      contextLocked: false,
      activeRunId: null,
      archived: false,
      createdAt: '2026-11-18T10:00:00Z',
      updatedAt: '2026-11-18T10:00:00Z',
    },
  ],
  openWindowImpl: vi.fn(async () => {}),
}))

vi.mock('@/platform/native', () => ({
  isNative: () => true,
  openWindow: mockHost.openWindowImpl,
  localList: vi.fn(async () => ({ sourceId: 'local', entries: [] })),
  nativeCall: vi.fn(async (command: string, args?: any) => {
    mockHost.calls.push({ command, args })
    if (command === 'agent_session_list') return mockHost.sessions
    if (command === 'agent_session_create') {
      const s = {
        id: 'sess-new',
        title: args.input.title,
        preferredMode: args.input.preferredMode,
        boundContextJson: args.input.boundContextJson || null,
        contextLocked: Boolean(args.input.contextLocked),
        activeRunId: null,
        archived: false,
        createdAt: '2026-11-18T10:00:00Z',
        updatedAt: '2026-11-18T10:00:00Z',
      }
      mockHost.sessions = [s, ...mockHost.sessions]
      return s
    }
    if (command === 'agent_session_detail') {
      return {
        session: mockHost.sessions.find(s => s.id === args.sessionId) || mockHost.sessions[0],
        messages: [],
        runs: [{ id: 'run-hist-1', sessionId: args.sessionId, recipeId: null, subagentKind: 'planner', status: 'done', snapshotIdentitiesJson: '{}', errorCode: null, errorMessage: null, startedAt: '2026-11-18T10:00:00Z', finishedAt: '2026-11-18T10:00:05Z' }],
        plans: [],
        actions: [],
        receipts: [],
      }
    }
    if (command === 'agent_session_update_context') {
      const found = mockHost.sessions.find(s => s.id === args.input.sessionId) || mockHost.sessions[0]!
      return { ...found, preferredMode: args.input.preferredMode || found.preferredMode, contextLocked: args.input.contextLocked ?? found.contextLocked }
    }
    if (command === 'agent_run_begin') {
      return { id: 'run-ui-1', sessionId: args.input.sessionId, recipeId: null, subagentKind: args.input.subagentKind, status: 'planning', snapshotIdentitiesJson: '{}', errorCode: null, errorMessage: null, startedAt: '2026-11-18T10:00:00Z', finishedAt: null }
    }
    if (command === 'agent_run_append_message') {
      return { id: `msg-ui-${Date.now()}`, sessionId: args.input.sessionId, parentId: args.input.parentId || null, role: args.input.role, partsJson: args.input.partsJson, modelId: null, tokenUsageJson: null, createdAt: '2026-11-18T10:00:01Z' }
    }
    if (command === 'agent_run_finish') {
      const status = args.input?.status
      if (!['completed', 'partial', 'failed', 'cancelled', 'stale'].includes(status)) {
        throw new Error(`Invalid Rust finish status: ${status}`)
      }
      return { id: args.input.runId, status }
    }
    if (command === 'agent_run_cancel') {
      return { id: args.runId, status: 'cancelled' }
    }
    if (command === 'agent_plan_preview_validate') {
      return { runId: args.runId, planHash: 'sha256_preview_ok', actionCount: args.actions.length }
    }
    if (command === 'agent_wrap_untrusted') {
      return `<tool-result source="${args.source}" trust="untrusted">\n${args.payload}\n</tool-result>`
    }
    if (command === 'agent_active_summary') {
      return { awaitingApprovalPlans: 0, reconcilingRuns: 0, planningRuns: 0 }
    }
    if (command === 'agent_handoff') {
      return { session: { ...mockHost.sessions[0], id: 'sess-handoff', title: args.seed.title }, prompt: args.seed.prompt || null }
    }
    if (command === 'boxplayer_request') {
      if (!args.args || typeof args.args !== 'object' || Array.isArray(args.args)) {
        throw new Error(`boxplayer_request(${args.method}) missing object args`)
      }
      mockHost.boxplayerCalls.push(args)
      switch (args.method) {
        case 'listRuns':
          return [{ id: 'bp-run-1', status: 'completed', phase: 'finalize', progress: 1, activity: '完成', updatedAt: Date.now(), targetId: 't1', target: { id: 't1', title: '三体', mediaType: 'tv', tmdbId: 101, targetPlatform: 'quark', targetUserId: 'u1', targetDriveId: 'src-quark', targetParentFileId: '0' } }]
        case 'listTracking':
          return [{ id: 'trk-1', targetId: 't1', tmdbId: 101, title: '三体', mediaType: 'tv', seasonNumber: 1, totalEpisodes: 30, latestAiredEpisode: 30, obtainedEpisodes: 29, status: 'active' }]
        case 'listNotifications':
          return [{ id: 'n1', runId: 'bp-run-1', mediaKey: 'tmdb_tv_101', title: '三体', status: 'completed', message: '完成', read: false, createdAt: Date.now() }]
        case 'listAgentMemories':
          return mockHost.memories
        case 'deleteAgentMemory':
          mockHost.memories = mockHost.memories.filter(m => m.name !== args.args.name)
          return true
        case 'listWorkMessages':
          return mockHost.messages
        case 'listRejectedResources':
          return mockHost.rejected
        case 'submitReplaceRequest':
          return { titleKey: args.args.titleKey, drive: 'src-quark', messageId: 'msg-replace-new', status: 'pending' }
        case 'cleanStaging':
          return { scannedDrives: 2, removed: 3, removedUntracked: 0, queued: 1, skippedDeep: 0, skippedUnmatched: 0, notRemoved: 0 }
        case 'platformCapabilities':
          return [
            { platform: '115', brand: 'pan115', label: '115 网盘', status: 'enabled' },
            { platform: 'quark', brand: 'quark', label: '夸克网盘', status: 'enabled' },
            { platform: 'guangya', brand: 'guangya', label: '光鸭云盘', status: 'enabled' },
            { platform: 'cloud123', brand: 'cloud123', label: '123 云盘', status: 'enabled' },
            { platform: 'aliyun', brand: 'aliyun', label: '阿里云盘', status: 'enabled' },
            { platform: 'pikpak', brand: 'pikpak', label: 'PikPak', status: 'enabled' },
            { platform: '189', brand: 'cloud189', label: '天翼云盘', status: 'deferred', reason: 'NA-P1 延后评估' },
          ]
        default:
          return []
      }
    }
    return null
  }),
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}))

vi.mock('@/features/intelligence/secureConfig', () => ({
  readSecureAIConfig: () => ({ settings: {} }),
  loadSecureAIConfig: async () => ({ settings: {} }),
}))

vi.mock('@/features/intelligence/cc-switch/providerConfig', () => ({
  BUILT_IN_MODELS: [{ id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4' }],
  listProviders: async () => [],
}))

vi.mock('@/features/media/electron/utils/usageLimit', () => ({
  isPro: () => true,
  requireMediaAcquisitionPro: () => {},
}))

vi.mock('@/stores/fileSources', () => ({
  useFileSourcesStore: () => ({
    accounts: [
      { id: 'src-quark', providerId: 'quark', name: '主力夸克', baseUrl: '', authOrigins: [] },
      { id: 'src-115', providerId: '115', name: '备选115', baseUrl: '', authOrigins: [] },
    ],
    snapshot: { localFolders: [] },
    refresh: vi.fn(async () => {}),
  }),
}))

import AgentWorkspace from '@/features/netdisk-agent/components/AgentWorkspace.vue'
import FileAgentDrawer from '@/features/netdisk-agent/components/FileAgentDrawer.vue'
import { useAgentContextBridge } from '@/features/netdisk-agent/state/useAgentContextBridge'
import { useAgentStore } from '@/features/netdisk-agent/state/useAgentStore'

describe('FileAgentDrawer and AgentWorkspace integration (NA-P1.4 / NA-P1.5)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockHost.calls = []
    mockHost.boxplayerCalls = []
    mockHost.openWindowImpl.mockClear()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('restricts displayed messages and approval plan to the selected branch', () => {
    const store = useAgentStore()
    store.activeSessionId = 'branch-session'
    const message = (id: string, parentId: string | null, planId?: string) => ({
      id, sessionId: 'branch-session', parentId, role: 'assistant', modelId: null,
      tokenUsageJson: null, createdAt: 1,
      partsJson: JSON.stringify(planId ? [{ type: 'plan-preview', planId, runId: `run-${planId}`, previewOnly: false, summary: planId, items: [] }] : [{ type: 'text', text: id }]),
    })
    const plan = (id: string) => ({ id, runId: `run-${id}`, planHash: id, title: id, summary: id, riskSummary: '', status: 'draft', createdAt: 1, approvedAt: null })
    store.activeDetail = {
      session: { id: 'branch-session', title: 'test', preferredMode: 'workspace', boundContextJson: null, contextLocked: false, createdAt: 1, updatedAt: 1, archivedAt: null },
      messages: [message('root', null), message('a', 'root', 'plan-a'), message('b', 'root', 'plan-b')],
      plans: [plan('plan-b'), plan('plan-a')], runs: [], actions: [], receipts: [],
    }
    store.selectMessageBranch('a')
    expect(store.activeMessages.map(item => item.id)).toEqual(['root', 'a'])
    expect(store.activePlan?.id).toBe('plan-a')
    store.selectMessageBranch('b')
    expect(store.activeMessages.map(item => item.id)).toEqual(['root', 'b'])
    expect(store.activePlan?.id).toBe('plan-b')
    store.selectMessageBranch('root')
    expect(store.activeMessages.map(item => item.id)).toEqual(['root'])
    expect(store.activePlan).toBeNull()
    expect(store.activePreview).toBeNull()
    store.activeSessionId = 'another-session'
    expect(store.activeMessages).toEqual([])
    expect(store.activePlan).toBeNull()
    store.activeSessionId = 'branch-session'
    expect(store.activeMessages.map(item => item.id)).toEqual(['root'])
  })

  it('syncs directory selection in FileAgentDrawer and expands into AgentWorkspace preserving sessionId', async () => {
    const bridge = useAgentContextBridge()
    bridge.publishContext({
      kind: 'files_dir',
      sourceId: 'src-quark',
      providerId: 'quark',
      sourceName: '主力夸克',
      folderId: 'dir-42',
      folderName: '科幻4K',
      selectedItems: [{ fileId: 'f1', name: 'Dune.2024.mkv', isDir: false, sizeBytes: 4096 }],
      updatedAt: '2026-11-18T10:00:00Z',
    })

    const store = useAgentStore()
    await store.init()

    const drawer = mount(FileAgentDrawer, {
      props: { open: true },
    })
    await flushPromises()

    expect(drawer.text()).toContain('主力夸克 / 科幻4K')
    expect(drawer.text()).toContain('已选 1 项')

    await drawer.get('[data-testid="drawer-expand-workspace"]').trigger('click')
    await flushPromises()

    expect(store.openWorkspaceSignal.seq).toBe(1)
    expect(store.openWorkspaceSignal.sessionId).toBe('sess-existing')
    expect(store.activeSessionId).toBe('sess-existing')
  })

  it('opens an empty workbench without creating a conversation; an explicit New session still creates one', async () => {
    const store = useAgentStore()
    await store.init()
    store.sessions = []
    store.activeSessionId = ''
    const drawer = mount(FileAgentDrawer, { props: { open: true } })
    await flushPromises()
    const calls = () => mockHost.calls.filter(call => call.command === 'agent_session_create').length
    const before = calls()
    await drawer.get('[data-testid="drawer-expand-workspace"]').trigger('click')
    await flushPromises()
    expect(store.openWorkspaceSignal.seq).toBe(1)
    expect(calls()).toBe(before)
    const workspace = mount(AgentWorkspace)
    await flushPromises()
    await workspace.get('[data-testid="ws-new-session"]').trigger('click')
    await flushPromises()
    expect(calls()).toBe(before + 1)
    workspace.unmount(); drawer.unmount()
  })

  it('renders overlay handoff mode for 840px SourceDriveManager window without running execute inside overlay', async () => {
    const bridge = useAgentContextBridge()
    bridge.publishContext({
      kind: 'source_manager',
      sourceId: 'src-115',
      providerId: '115',
      sourceName: '115网盘',
      folderId: 'dir-99',
      folderName: '待整理电影',
      selectedItems: [],
      updatedAt: '2026-11-18T10:00:00Z',
    })

    const wrapper = mount(FileAgentDrawer, {
      props: { open: true, overlayOnly: true },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('预览交接模式')
    await wrapper.get('[data-testid="agent-composer-input"]').setValue('请帮我在主窗整理这个目录预览')
    await wrapper.get('[data-testid="agent-send-btn"]').trigger('click')
    await flushPromises()

    expect(mockHost.calls.some(c => c.command === 'agent_handoff')).toBe(true)
    expect(mockHost.calls.some(c => c.command === 'agent_run_begin')).toBe(false)
  })

  it('unifies readonly preview, MediaScout console, replace_request, memories and platform matrix inside AgentWorkspace', async () => {
    const store = useAgentStore()
    await store.init()

    const workspace = mount(AgentWorkspace, {
      global: {
        stubs: {
          AcquisitionWorkspace: {
            props: ['view'],
            template: '<div data-testid="stub-acquisition-workspace">{{ view }}</div>',
          },
        },
      },
    })
    await flushPromises()

    // Preview tab (NA-P1 readonly only)
    await workspace.get('[data-testid="ws-run-preview-btn"]').trigger('click')
    await flushPromises()
    expect(workspace.get('[data-testid="ws-last-preview"]').text()).toContain('只读检视')

    // Acquisition tab
    await workspace.get('[data-testid="ws-tab-acquisition"]').trigger('click')
    await flushPromises()
    expect(workspace.find('[data-testid="stub-acquisition-workspace"]').exists()).toBe(true)

    await workspace.get('[data-testid="scout-clean-staging-btn"]').trigger('click')
    await flushPromises()
    expect(workspace.get('[data-testid="staging-cleanup-report"]').text()).toContain('扫描 2 盘')

    // Switch subtab to replace_request
    await workspace.findAll('.na-acq-subtabs button').find(b => b.text().includes('换源'))!.trigger('click')
    await flushPromises()
    await workspace.get('[data-testid="replace-title-input"]').setValue('tmdb_tv_101')
    await workspace.get('[data-testid="replace-body-input"]').setValue('请替换第2集无杂音音轨')
    await workspace.get('[data-testid="replace-submit-btn"]').trigger('click')
    await flushPromises()
    expect(mockHost.boxplayerCalls.some(c => c.method === 'submitReplaceRequest')).toBe(true)
    expect(workspace.text()).toContain('Bad-Sub.mkv')

    // Switch subtab to AgentMemory and delete
    await workspace.findAll('.na-acq-subtabs button').find(b => b.text().includes('找源记忆'))!.trigger('click')
    await flushPromises()
    expect(workspace.text()).toContain('prefer-4k-hdr')
    await workspace.get('[data-testid="delete-memory-prefer-4k-hdr"]').trigger('click')
    await flushPromises()
    expect(mockHost.boxplayerCalls.some(c => c.method === 'deleteAgentMemory')).toBe(true)
    expect(workspace.find('[data-testid="delete-memory-prefer-4k-hdr"]').exists()).toBe(false)
    expect(workspace.text()).toContain('已删除记忆：prefer-4k-hdr')

    // Platform matrix tab
    await workspace.findAll('.na-acq-subtabs button').find(b => b.text().includes('多盘与能力'))!.trigger('click')
    await flushPromises()
    expect(workspace.text()).toContain('夸克网盘')
    expect(workspace.text()).toContain('天翼云盘')
    expect(workspace.text()).toContain('延后评估')
  })
})
