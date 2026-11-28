import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const mockState = vi.hoisted(() => {
  const listeners = new Map<string, Array<(event: { payload: unknown }) => void>>()
  return {
    listeners,
    emitEvent(name: string, payload: unknown) {
      for (const cb of listeners.get(name) || []) cb({ payload })
    },
    destinationAllowed: true,
    calls: [] as Array<{ command: string; args: unknown }>,
    downloadRecords: [
      {
        id: 'dl-1',
        accountId: 'src-ali',
        sourceId: 'src-ali',
        fileId: 'f1',
        destination: '/tmp/downloads/Show.S01E01.mkv',
        size: 1024000,
        offset: 512000,
        status: 'running' as const,
      },
    ],
    localEntries: [
      { relativePath: 'Show.S01E01.1080p.WEB-DL.mkv', name: 'Show.S01E01.1080p.WEB-DL.mkv', isDirectory: false, size: 150000000, playable: true },
      { relativePath: 'Show.S01E01.1080p.WEB-DL.ass', name: 'Show.S01E01.1080p.WEB-DL.ass', isDirectory: false, size: 32000, playable: false },
      { relativePath: 'Sample.ep01.mkv', name: 'Sample.ep01.mkv', isDirectory: false, size: 1200000, playable: true },
    ],
    remoteEntries: [
      { id: '{"driveId":"drv-ali-real","fileId":"ali-file-1"}', name: 'ThreeBody.S01E01.mkv', isDirectory: false, size: 2048000, playable: true },
    ],
    planState: null as any,
    actionsState: [] as any[],
    receiptsState: [] as any[],
    runStatus: 'planning' as string,
    nativeExecutionError: null as null | { code: string; message: string; retryable: boolean },
  }
})

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (eventName: string, handler: (event: { payload: unknown }) => void) => {
    const arr = mockState.listeners.get(eventName) || []
    arr.push(handler)
    mockState.listeners.set(eventName, arr)
    return () => {
      mockState.listeners.set(
        eventName,
        (mockState.listeners.get(eventName) || []).filter(fn => fn !== handler),
      )
    }
  }),
}))

vi.mock('@/platform/native', () => ({
  isNative: () => true,
  localList: vi.fn(async (sourceId: string, relativePath = '') => ({
    sourceId,
    relativePath,
    parentPath: '',
    entries: mockState.localEntries,
  })),
  playLocal: vi.fn(),
  asAppError: (err: unknown) => ({ message: err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err) }),
  nativeCall: vi.fn(async (command: string, args?: any) => {
    mockState.calls.push({ command, args })
    if (command === 'agent_session_list') {
      return [
        {
          id: 'sess-p2',
          title: '剧集整理测试',
          preferredMode: 'workspace',
          boundContextJson: null,
          contextLocked: false,
          createdAt: 1000,
          updatedAt: 1000,
          archivedAt: null,
        },
      ]
    }
    if (command === 'agent_session_detail') {
      return {
        session: {
          id: args.sessionId,
          title: '剧集整理测试',
          preferredMode: 'workspace',
          boundContextJson: null,
          contextLocked: false,
          createdAt: 1000,
          updatedAt: 1000,
          archivedAt: null,
        },
        messages: [],
        runs: [
          {
            id: 'run-p2-1',
            sessionId: args.sessionId,
            recipeId: null,
            subagentKind: 'organize_diff',
            status: mockState.runStatus,
            accountIdentitiesJson: '{}',
            errorCode: null,
            errorMessage: null,
            startedAt: 1000,
            finishedAt: null,
          },
        ],
        plans: mockState.planState ? [mockState.planState] : [],
        actions: mockState.actionsState,
        receipts: mockState.receiptsState,
      }
    }
    if (command === 'agent_session_update_context') {
      return {
        id: args.input.sessionId,
        title: '剧集整理测试',
        preferredMode: 'workspace',
        boundContextJson: args.input.boundContextJson || null,
        contextLocked: false,
        createdAt: 1000,
        updatedAt: 1001,
        archivedAt: null,
      }
    }
    if (command === 'agent_run_begin') {
      mockState.runStatus = 'planning'
      return {
        id: 'run-p2-1',
        sessionId: args.input.sessionId,
        recipeId: null,
        subagentKind: args.input.subagentKind,
        status: 'planning',
        accountIdentitiesJson: '{}',
        errorCode: null,
        errorMessage: null,
        startedAt: 1000,
        finishedAt: null,
      }
    }
    if (command === 'agent_run_append_message') {
      return {
        id: `msg-${Date.now()}`,
        sessionId: args.input.sessionId,
        parentId: args.input.parentId || null,
        role: args.input.role,
        partsJson: args.input.partsJson,
        modelId: args.input.modelId || null,
        tokenUsageJson: null,
        createdAt: 1002,
      }
    }
    if (command === 'agent_run_finish') {
      mockState.runStatus = args.input.status
      return { id: args.input.runId, status: args.input.status }
    }
    if (command === 'agent_issue_handles') {
      return (args.items as any[]).map((item, idx) => ({
        handleId: `hdl_${idx + 1}`,
        runId: args.runId,
        sourceId: item.sourceId,
        accountId: item.sourceId,
        accountIdentity: 'ident_1',
        providerId: item.sourceId === 'src-local' ? 'local' : 'aliyun',
        driveId: item.driveId,
        fileId: item.fileId,
        parentId: item.parentId,
        name: item.name,
        isDir: item.isDir,
        size: item.size,
        modified: null,
        contentHash: null,
        issuedAt: 1000,
      }))
    }
    if (command === 'agent_plan_create') {
      mockState.runStatus = 'awaiting_approval'
      mockState.planState = {
        id: 'plan-1',
        runId: args.input.runId,
        planHash: 'sha256_plan_hash_01',
        title: args.input.title,
        summary: args.input.summary,
        riskSummary: args.input.riskSummary,
        status: 'draft',
        createdAt: 1005,
        approvedAt: null,
      }
      mockState.actionsState = (args.input.actions as any[]).map((a, idx) => ({
        id: `act-${idx + 1}`,
        planId: 'plan-1',
        seq: idx + 1,
        kind: a.kind,
        permissionLevel: a.permissionLevel,
        selectedByUser: a.selectedByUser ?? true,
        sourceHandleId: a.sourceHandleId ?? null,
        targetScopeJson: a.targetScopeJson ?? null,
        paramsJson: a.paramsJson,
        inverseOpJson: a.kind === 'rename' ? '{"kind":"rename"}' : a.kind === 'move' ? '{"kind":"move"}' : a.kind === 'mkdir' ? '{"kind":"trash"}' : null,
        idempotencyKey: a.idempotencyKey || `k-${idx + 1}`,
      }))
      mockState.receiptsState = []
      return { plan: mockState.planState, actions: mockState.actionsState }
    }
    if (command === 'agent_plan_execute') {
      if (mockState.nativeExecutionError) { mockState.runStatus = 'stale'; throw mockState.nativeExecutionError }
      const selected = new Set<string>(args.selectedActionIds)
      mockState.receiptsState = mockState.actionsState
        .filter(a => selected.has(a.id))
        .map(a => ({
          id: `rcpt-${a.id}`,
          actionId: a.id,
          runId: 'run-p2-1',
          idempotencyKey: a.idempotencyKey,
          status: a.seq === 1 ? 'succeeded' : 'reconciling',
          preflightSnapshotJson: null,
          verificationJson: a.seq === 1 ? '{"path":"Season 01"}' : null,
          errorMessage: null,
          executedAt: 1010,
          settledAt: null,
        }))
      mockState.runStatus = mockState.receiptsState.some(r => r.status === 'reconciling') ? 'reconciling' : 'completed'
      return {
        planId: args.planId,
        runId: 'run-p2-1',
        runStatus: mockState.runStatus,
        receipts: mockState.receiptsState,
      }
    }
    if (command === 'agent_plan_reconcile') {
      mockState.receiptsState = mockState.receiptsState.map(r => ({
        ...r,
        status: 'succeeded',
        verificationJson: '{"reconciled":true}',
      }))
      mockState.runStatus = 'completed'
      return {
        planId: args.planId,
        runId: 'run-p2-1',
        runStatus: 'completed',
        receipts: mockState.receiptsState,
      }
    }
    if (command === 'agent_plan_undo') {
      if (mockState.nativeExecutionError) { mockState.runStatus = 'stale'; throw mockState.nativeExecutionError }
      mockState.receiptsState = mockState.receiptsState.map(r => ({
        ...r,
        status: 'reverted',
      }))
      mockState.runStatus = 'undone'
      return {
        planId: args.planId,
        runId: 'run-p2-1',
        runStatus: 'undone',
        receipts: mockState.receiptsState,
      }
    }
    if (command === 'agent_active_summary') {
      return { awaitingApprovalPlans: 1, reconcilingRuns: 0, planningRuns: 0 }
    }
    if (command === 'agent_wrap_untrusted') {
      return `<tool-result source="${args.source}" trust="untrusted">\n${args.payload}\n</tool-result>`
    }
    if (command === 'transfer_destination_allowed') {
      return mockState.destinationAllowed
    }
    if (command === 'transfer_download_create') {
      return (args.input.files as any[]).map((_, idx) => `dl-${idx + 1}`)
    }
    if (command === 'transfer_snapshot') {
      return { uploads: [], sequence: 1, downloads: mockState.downloadRecords, config: {} }
    }
    if (command === 'boxplayer_request') {
      return []
    }
    return null
  }),
}))

vi.mock('@/stores/membership', () => ({
  useMembershipStore: () => ({ membership: { isPro: true } }),
}))

vi.mock('@/stores/fileSources', () => ({
  useFileSourcesStore: () => ({
    snapshot: {
      localFolders: [{ id: 'src-local', name: '本地剧集', path: '/tmp/media' }],
    },
    accounts: [
      { id: 'src-ali', name: '备份盘', providerId: 'aliyun', userId: 'u-ali', baseUrl: '', authOrigins: [] },
      { id: 'src-dav', name: '只读WebDAV', providerId: 'webdav', userId: 'u-dav', baseUrl: '', authOrigins: [] },
    ],
    preferences: { sort: 'name', descending: false, favorites: [] },
    findBookmark: () => undefined,
  }),
}))

vi.mock('@/features/sources/drivers', () => ({
  driver: (account: any) => ({
    list: async () => ({
      entries: account.providerId === 'aliyun' ? mockState.remoteEntries : [],
      nextCursor: undefined,
    }),
  }),
  playSource: vi.fn(),
}))

vi.mock('@/features/library/catalog', () => ({
  useVideoCatalog: () => ({
    items: [],
    data: { playlists: {}, series: {} },
    load: vi.fn(async () => {}),
    play: vi.fn(),
    playMany: vi.fn(),
    update: vi.fn(),
    patch: vi.fn(),
  }),
}))

vi.mock('@/features/intelligence/initialize', () => ({
  ensureIntelligenceInitialized: vi.fn(async () => ({ configured: false })),
}))
vi.mock('@/features/intelligence/secureConfig', () => ({
  loadSecureAIConfig: vi.fn(async () => null),
  readSecureAIConfig: vi.fn(() => null),
}))

import { normalizeEntryIds } from '@/features/netdisk-agent/tools/readTools'
import { parseShareLinkPlatform } from '@/features/netdisk-agent/tools/shareInspect'
import { buildOrganizeDiffPlan } from '@/features/netdisk-agent/subagents/organizeDiff'
import { queueConditionalBatchDownload } from '@/features/netdisk-agent/tools/transferBridge'
import { useAgentContextBridge } from '@/features/netdisk-agent/state/useAgentContextBridge'
import { useAgentStore } from '@/features/netdisk-agent/state/useAgentStore'
import AgentRecipeBar from '@/features/netdisk-agent/components/AgentRecipeBar.vue'
import EvidenceAuditPanel from '@/features/netdisk-agent/components/EvidenceAuditPanel.vue'
import StagingDiffTree from '@/features/netdisk-agent/components/StagingDiffTree.vue'

describe('NA-P2 OrganizeDiff, Partial Execution, Reconcile, Undo & Batch Download', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockState.calls.length = 0
    mockState.listeners.clear()
    mockState.planState = null
    mockState.actionsState = []
    mockState.receiptsState = []
    mockState.runStatus = 'planning'
    mockState.nativeExecutionError = null
    mockState.destinationAllowed = true
  })

  it('restores an unapproved plan with no actions preselected', async () => {
    mockState.runStatus = 'awaiting_approval'
    mockState.planState = { id: 'plan-restored', runId: 'run-p2-1', planHash: 'hash', status: 'draft', title: 'fixture', summary: '', riskSummary: '' }
    mockState.actionsState = [{ id: 'action-restored', planId: 'plan-restored', seq: 1, kind: 'rename', permissionLevel: 'L2', selectedByUser: true }]
    const store = useAgentStore()
    await store.selectSession('sess-p2')
    expect(store.activePlan?.id).toBe('plan-restored')
    expect(store.activeSelectedActionIds).toEqual([])
    await store.executeCurrentPlan()
    expect(mockState.calls.some(call => call.command === 'agent_plan_execute')).toBe(false)
  })

  it('generates deterministic TV season diff & junk trash plan and blocks readonly WebDAV execution', () => {
    const tvPlan = buildOrganizeDiffPlan({
      recipe: 'organize_tv',
      runId: 'run-1',
      sourceId: 'src-local',
      providerId: 'local',
      folderId: '',
      folderName: 'Dark.S01',
      items: [
        { sourceId: 'src-local', providerId: 'local', driveId: 'local', fileId: 'Dark.S01E01.mkv', parentId: '', name: 'Dark.S01E01.mkv', isDir: false, size: 1000, modified: null, contentHash: null, handleId: 'hdl_1' },
        { sourceId: 'src-local', providerId: 'local', driveId: 'local', fileId: 'Dark.S01E01.ass', parentId: '', name: 'Dark.S01E01.ass', isDir: false, size: 200, modified: null, contentHash: null, handleId: 'hdl_2' },
      ],
    })
    expect(tvPlan.writable).toBe(true)
    expect(tvPlan.actions[0]?.kind).toBe('mkdir')
    expect(JSON.parse(tvPlan.actions[0]!.paramsJson)).toMatchObject({ name: 'Season 01', dirKey: 'mkdir:Season 01' })
    expect(tvPlan.actions.filter(a => a.kind === 'rename')).toHaveLength(2)
    expect(tvPlan.actions.filter(a => a.kind === 'move')).toHaveLength(2)

    const davPlan = buildOrganizeDiffPlan({
      recipe: 'clean_junk',
      runId: 'run-2',
      sourceId: 'src-dav',
      providerId: 'webdav',
      folderId: '/',
      folderName: 'WebDAV Root',
      items: [
        { sourceId: 'src-dav', providerId: 'webdav', driveId: 'src-dav', fileId: '/Sample.mkv', parentId: '/', name: 'Sample.mkv', isDir: false, size: 10, modified: null, contentHash: null, handleId: 'hdl_3' },
      ],
    })
    expect(davPlan.writable).toBe(false)
    expect(davPlan.capabilityNotice).toContain('只读')
    expect(davPlan.displayItems[0]?.blockedReason).toContain('只读')
  })

  it('extracts Aliyun real driveId + fileId cleanly without keeping JSON wrapper', () => {
    const normalized = normalizeEntryIds(
      'aliyun',
      'src-ali',
      '{"driveId":"drv-ali-real","fileId":"folder-123"}',
      mockState.remoteEntries[0]!,
    )
    expect(normalized.driveId).toBe('drv-ali-real')
    expect(normalized.fileId).toBe('ali-file-1')
    expect(normalized.parentId).toBe('folder-123')
  })

  it('supports Recipe -> partial Diff checkbox -> execute -> reconciling settle -> Undo rollback', async () => {
    const store = useAgentStore()
    const bridge = useAgentContextBridge()
    bridge.publishContext({
      kind: 'files_dir',
      sourceId: 'src-local',
      providerId: 'local',
      sourceName: '本地剧集',
      local: true,
      folderId: '',
      folderName: 'Dark',
      selectedItems: [],
      updatedAt: new Date().toISOString(),
    })

    await store.init()
    const recipeBar = mount(AgentRecipeBar)
    const stagingTree = mount(StagingDiffTree)

    await recipeBar.get('[data-testid="recipe-btn-organize_tv"]').trigger('click')
    await flushPromises()

    expect(store.activePlan?.planHash).toBe('sha256_plan_hash_01')
    expect(store.activePlanActions.length).toBeGreaterThanOrEqual(3)
    expect(stagingTree.text()).toContain('Season 01')

    // Uncheck action seq=2, verify partial selection updates count before execute
    const totalBefore = store.activeSelectedActionIds.length
    await stagingTree.get('[data-testid="diff-checkbox-2"]').trigger('change')
    expect(store.activeSelectedActionIds.length).toBe(totalBefore - 1)

    await stagingTree.get('[data-testid="approve-execute-plan-btn"]').trigger('click')
    await flushPromises()

    const execCall = mockState.calls.find(c => c.command === 'agent_plan_execute')
    expect(execCall?.args).toMatchObject({
      planId: 'plan-1',
      expectedHash: 'sha256_plan_hash_01',
    })
    expect((execCall?.args as any).selectedActionIds).toHaveLength(totalBefore - 1)

    // Since seq > 1 simulated timeout -> reconciling, Reconcile button must appear
    expect(stagingTree.find('[data-testid="reconcile-plan-btn"]').exists()).toBe(true)
    expect(stagingTree.get('[data-testid="undo-plan-btn"]').attributes('disabled')).toBeDefined()
    expect(stagingTree.get('[data-testid="undo-plan-btn"]').attributes('title')).toContain('先核销')
    await stagingTree.get('[data-testid="reconcile-plan-btn"]').trigger('click')
    await flushPromises()

    // Once settled as succeeded, Undo button appears and reverts actions
    expect(stagingTree.find('[data-testid="undo-plan-btn"]').exists()).toBe(true)
    await stagingTree.get('[data-testid="undo-plan-btn"]').trigger('click')
    await flushPromises()

    expect(mockState.calls.some(c => c.command === 'agent_plan_undo')).toBe(true)
    expect(store.activePlanReceipts.every(r => r.status === 'reverted')).toBe(true)
  })

  it('renders a structured native stale error as readable text and refreshes authoritative state', async () => {
    const store = useAgentStore()
    useAgentContextBridge().publishContext({ kind: 'files_dir', sourceId: 'src-local', providerId: 'local', sourceName: '测试', local: true, folderId: '', folderName: 'Test', selectedItems: [], updatedAt: new Date().toISOString() })
    await store.init()
    await store.runOrganizeRecipe('rename_episodes')
    mockState.nativeExecutionError = { code: 'AGENT_PREFLIGHT_STALE', message: '目标文件在执行前已变化，计划已标为 stale', retryable: false }
    const wrapper = mount(StagingDiffTree)
    await wrapper.get('[data-testid="approve-execute-plan-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('目标文件在执行前已变化')
    expect(wrapper.text()).not.toContain('[object Object]')
    expect(store.activePlanRun?.status).toBe('stale')
    wrapper.unmount()
    store.dispose()
  })

  it('refreshes stale ledger state and readable native errors when Undo is rejected', async () => {
    const store = useAgentStore()
    useAgentContextBridge().publishContext({ kind: 'files_dir', sourceId: 'src-local', providerId: 'local', local: true, folderId: '', folderName: 'Test', selectedItems: [], updatedAt: new Date().toISOString() })
    await store.init()
    await store.runOrganizeRecipe('rename_episodes')
    await store.executeCurrentPlan()
    await store.reconcileCurrentPlan()
    mockState.nativeExecutionError = { code: 'AGENT_UNDO_STALE', message: '文件在执行后已变化，无法安全撤销', retryable: false }
    await store.undoCurrentPlan()
    expect(store.executionError).toBe('文件在执行后已变化，无法安全撤销')
    expect(store.activePlanRun?.status).toBe('stale')
    store.dispose()
  })

  it('validates download destination via transfer_destination_allowed and queues transfer_download_create', async () => {
    const batch = await queueConditionalBatchDownload({
      accountId: 'src-ali',
      destination: '/tmp/downloads',
      candidates: [
        {
          sourceId: 'src-ali',
          fileId: '{"driveId":"drv-ali-real","fileId":"ali-file-1"}',
          name: 'ThreeBody.S01E01.mkv',
          isDir: false,
          size: 2048000,
        },
      ],
    })
    expect(batch.downloadIds).toEqual(['dl-1'])
    expect(mockState.calls.some(c => c.command === 'transfer_destination_allowed')).toBe(true)
    expect(mockState.calls.some(c => c.command === 'transfer_download_create')).toBe(true)
  })

  it('tracks agent:directory-dirty event revision cleanly for file list auto-refresh', async () => {
    const store = useAgentStore()
    await store.init()
    const beforeRev = store.directoryDirtyRevision

    mockState.emitEvent('agent:directory-dirty', {
      sourceId: 'src-local',
      driveId: 'local',
      affectedParentIds: [''],
    })
    await flushPromises()

    expect(store.directoryDirtyRevision).toBe(beforeRev + 1)
    expect(store.lastDirtyScope?.sourceId).toBe('src-local')
  })

  it('parses share link platforms, plans archive_movies diffs, and renders EvidenceAuditPanel download batches', async () => {
    expect(parseShareLinkPlatform('https://pan.quark.cn/s/ab12CD?pwd=xy99')).toMatchObject({
      platform: 'quark',
      shareId: 'ab12CD',
      passcode: 'xy99',
    })
    expect(parseShareLinkPlatform('https://www.alipan.com/s/Ali9981')).toMatchObject({
      platform: 'aliyun',
      shareId: 'Ali9981',
    })

    const moviePlan = buildOrganizeDiffPlan({
      recipe: 'archive_movies',
      runId: 'run-mv',
      sourceId: 'src-local',
      providerId: 'local',
      folderId: '',
      items: [
        { sourceId: 'src-local', providerId: 'local', driveId: 'src-local', fileId: 'Interstellar.2014.2160p.HEVC.mkv', parentId: '', name: 'Interstellar.2014.2160p.HEVC.mkv', isDir: false, size: 5000000, modified: null, contentHash: null, handleId: 'hdl_mv1' },
      ],
    })
    expect(moviePlan.actions.some(a => a.kind === 'mkdir' && JSON.parse(a.paramsJson).name === 'Interstellar (2014)')).toBe(true)
    expect(moviePlan.actions.some(a => a.kind === 'rename' && JSON.parse(a.paramsJson).newName === 'Interstellar (2014).mkv')).toBe(true)

    const store = useAgentStore()
    const bridge = useAgentContextBridge()
    bridge.publishContext({
      kind: 'files_dir',
      sourceId: 'src-ali',
      providerId: 'aliyun',
      sourceName: '备份盘',
      local: false,
      folderId: 'root',
      folderName: 'Movies',
      selectedItems: [{ fileId: 'ali-file-1', name: 'ThreeBody.S01E01.mkv', isDir: false, sizeBytes: 2048000 }],
      updatedAt: new Date().toISOString(),
    })

    await store.queueDownloadFromContext(undefined, '/tmp/downloads')
    const panel = mount(EvidenceAuditPanel)
    await flushPromises()
    expect(panel.text()).toContain('原生下载入队进度')
    expect(panel.text()).toContain('Show.S01E01.mkv')
  })
})
