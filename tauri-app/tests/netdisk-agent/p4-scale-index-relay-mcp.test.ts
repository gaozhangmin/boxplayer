import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const mockState = vi.hoisted(() => {
  const listeners = new Map<string, Array<(event: { payload: unknown }) => void>>()
  return {
    handlePatch: {} as Record<string, unknown>,
    resolveFailure: null as unknown,
    download: vi.fn(),
    listeners,
    emitEvent(name: string, payload: unknown) {
      for (const cb of listeners.get(name) || []) cb({ payload })
    },
    calls: [] as Array<{ command: string; args: unknown }>,
    planStatus: 'draft',
    mcpRunning: false,
    mcpPort: 45123,
    mcpToken: 'bp_mcp_initialtoken111122223333444455556666',
    indexStats: [
      { sourceId: 'src-115', entryCount: 12450, dirCount: 310, totalBytes: 8_500_000_000, lastIndexedAt: 1700000000 },
      { sourceId: 'src-ali', entryCount: 420, dirCount: 15, totalBytes: 512_000_000, lastIndexedAt: 1700000000 },
    ],
    relayJobs: [
      {
        id: 'rly-1',
        sourceAccountId: 'src-115',
        sourceProviderId: '115',
        sourceFileId: 'fid-1',
        sourceName: 'Dune.2160p.mkv',
        expectedSize: 1024000,
        expectedSha256: 'abcdef1234567890',
        targetAccountId: 'src-ali',
        targetProviderId: 'aliyun',
        targetParentId: 'root',
        conflict: 'ignore',
        stage: 'paused' as 'paused' | 'uploading',
        stagingPath: '/tmp/cache/rly-1/Dune.2160p.mkv',
        downloadTaskId: 'dl-1',
        uploadJobId: 'up-1',
        verifiedSize: 1024000,
        verifiedSha256: 'abcdef1234567890abcdef1234567890',
        errorMessage: '目标盘上传中断（已保留本地缓存可续传）' as string | null,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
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
  openWindow: vi.fn(),
  localList: vi.fn(),
  nativeCall: vi.fn(async (command: string, args?: any) => {
    mockState.calls.push({ command, args })
    if (command === 'agent_session_list') {
      return [
        {
          id: 'sess-mcp-1',
          title: '[MCP] 整理沙丘目录',
          preferredMode: 'workspace',
          boundContextJson: null,
          contextLocked: true,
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
          title: '[MCP] 整理沙丘目录',
          preferredMode: 'workspace',
          boundContextJson: null,
          contextLocked: true,
          createdAt: 1000,
          updatedAt: 1000,
          archivedAt: null,
        },
        messages: [],
        runs: [],
        plans: [
          {
            id: 'plan-mcp-1',
            runId: 'run-mcp-1',
            planHash: 'hash_mcp_1234567890',
            title: '整理沙丘目录',
            summary: '外部 MCP 客户端提案',
            riskSummary: '需桌面确认',
            status: mockState.planStatus,
            createdAt: 1000,
            approvedAt: null,
          },
        ],
        actions: [],
        receipts: [],
      }
    }
    if (command === 'agent_active_summary') {
      return { awaitingApprovalPlans: 1, reconcilingRuns: 0, planningRuns: 0 }
    }
    if (command === 'agent_recipe_list' || command === 'agent_schedule_list' || command === 'boxplayer_request') {
      return []
    }
    if (command === 'agent_wrap_untrusted') {
      return `<tool-result trust="untrusted" source="${args.source}">\n${args.payload}\n</tool-result>`
    }
    if (command === 'agent_index_search') {
      return {
        entries: [
          {
            entryKey: 'k1',
            sourceId: 'src-115',
            driveId: 'src-115',
            fileId: 'f-1',
            parentId: '0',
            name: 'ThreeBody.S01E05.2160p.mkv',
            ext: 'mkv',
            isDir: false,
            size: 4096000,
            modified: 1700000000,
            contentHash: 'h1',
            indexedAt: 1700000100,
          },
        ],
        elapsedMs: 4,
        totalIndexed: 12450,
        requiresLivePreflight: true,
      }
    }
    if (command === 'agent_index_stats') {
      return [...mockState.indexStats]
    }
    if (command === 'agent_index_clear_source') {
      mockState.indexStats = mockState.indexStats.filter(s => s.sourceId !== args.sourceId)
      return 12450
    }
    if (command === 'agent_relay_list') {
      return [...mockState.relayJobs]
    }
    if (command === 'agent_relay_create') {
      const created = {
        id: 'rly-new',
        sourceAccountId: args.input.sourceAccountId,
        sourceProviderId: '115',
        sourceFileId: args.input.sourceFileId,
        sourceName: args.input.sourceName,
        expectedSize: args.input.expectedSize,
        expectedSha256: args.input.expectedSha256 ?? null,
        targetAccountId: args.input.targetAccountId,
        targetProviderId: 'aliyun',
        targetParentId: args.input.targetParentId,
        conflict: args.input.conflict || 'ignore',
        stage: 'downloading' as const,
        stagingPath: '/tmp/cache/rly-new/file.mkv',
        downloadTaskId: 'dl-new',
        uploadJobId: null,
        verifiedSize: null,
        verifiedSha256: null,
        errorMessage: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      return created
    }
    if (command === 'agent_resolve_handle') {
      if (mockState.resolveFailure) throw mockState.resolveFailure
      return {
        handleId: 'hdl_relay_fixture', runId: 'run-p4-1', sourceId: 'src-115', accountId: 'src-115',
        accountIdentity: 'fixture-generation', providerId: '115', driveId: 'src-115', fileId: 'fid-9',
        parentId: '0', name: 'TransferMovie.mkv', isDir: false, size: 2048000,
        modified: null, contentHash: null, issuedAt: 1000, ...mockState.handlePatch,
      }
    }
    if (command === 'agent_relay_resume') {
      mockState.relayJobs = mockState.relayJobs.map(j =>
        j.id === args.jobId ? { ...j, stage: 'uploading', errorMessage: null } : j,
      )
      return mockState.relayJobs.find(j => j.id === args.jobId)
    }
    if (command === 'agent_mcp_status') {
      return {
        enabled: mockState.mcpRunning,
        running: mockState.mcpRunning,
        bindAddr: mockState.mcpRunning ? `http://127.0.0.1:${mockState.mcpPort}/mcp` : null,
        port: mockState.mcpRunning ? mockState.mcpPort : null,
        pairingToken: mockState.mcpRunning ? mockState.mcpToken : null,
        pendingApprovals: 1,
      }
    }
    if (command === 'agent_mcp_set_enabled') {
      mockState.mcpRunning = Boolean(args.enabled)
      if (args.port && args.port >= 1024) mockState.mcpPort = args.port
      return {
        enabled: mockState.mcpRunning,
        running: mockState.mcpRunning,
        bindAddr: mockState.mcpRunning ? `http://127.0.0.1:${mockState.mcpPort}/mcp` : null,
        port: mockState.mcpRunning ? mockState.mcpPort : null,
        pairingToken: mockState.mcpRunning ? mockState.mcpToken : null,
        pendingApprovals: 1,
      }
    }
    if (command === 'agent_mcp_rotate_token') {
      mockState.mcpToken = 'bp_mcp_rotatedtoken999988887777666655554444'
      return {
        enabled: mockState.mcpRunning,
        running: mockState.mcpRunning,
        bindAddr: mockState.mcpRunning ? `http://127.0.0.1:${mockState.mcpPort}/mcp` : null,
        port: mockState.mcpRunning ? mockState.mcpPort : null,
        pairingToken: mockState.mcpRunning ? mockState.mcpToken : null,
        pendingApprovals: 1,
      }
    }
    return null
  }),
}))

vi.mock('@/features/intelligence/cc-switch/providerConfig', () => ({
  BUILT_IN_MODELS: [{ id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro' }],
  listProviders: vi.fn(async () => []),
}))

vi.mock('@/features/intelligence/secureConfig', () => ({
  readSecureAIConfig: vi.fn(() => ({ settings: {} })),
  loadSecureAIConfig: vi.fn(async () => ({ settings: {} })),
}))

vi.mock('@/features/media/electron/utils/usageLimit', () => ({
  isPro: vi.fn(() => true),
}))

import { executeAgentTool } from '@/features/netdisk-agent/runtime/mediaScoutTools'
import { AGENT_TOOL_DEFINITIONS } from '@/features/netdisk-agent/runtime/mediaScoutTools'
import { useFileSourcesStore } from '@/stores/fileSources'
import { useAgentStore } from '@/features/netdisk-agent/state/useAgentStore'
import { useAgentContextBridge } from '@/features/netdisk-agent/state/useAgentContextBridge'
import EvidenceAuditPanel from '@/features/netdisk-agent/components/EvidenceAuditPanel.vue'
import LocalMcpSettingsCard from '@/features/netdisk-agent/components/LocalMcpSettingsCard.vue'

vi.mock('@/features/netdisk-agent/tools/transferBridge', () => ({ queueConditionalBatchDownload: (...args: unknown[]) => mockState.download(...args) }))

describe('NA-P4 Local FTS5 Indexer, Cross-Drive Relay & Opt-in Local MCP Server', () => {
  beforeEach(() => {
    mockState.planStatus = 'draft'
    setActivePinia(createPinia())
    useFileSourcesStore().accounts = [{ id: 'src-115', providerId: '115', name: 'fixture', baseUrl: '', authOrigins: [] }]
    mockState.handlePatch = {}
    mockState.resolveFailure = null
    mockState.download.mockReset().mockResolvedValue({ id: 'batch', destination: '/fixture', downloadIds: ['download-1'] })
    mockState.calls.length = 0
    mockState.listeners.clear()
    mockState.mcpRunning = false
    mockState.mcpToken = 'bp_mcp_initialtoken111122223333444455556666'
    mockState.indexStats = [
      { sourceId: 'src-115', entryCount: 12450, dirCount: 310, totalBytes: 8_500_000_000, lastIndexedAt: 1700000000 },
      { sourceId: 'src-ali', entryCount: 420, dirCount: 15, totalBytes: 512_000_000, lastIndexedAt: 1700000000 },
    ]
    mockState.relayJobs[0]!.stage = 'paused'
  })

  it('NA-P4.1 & NA-P4.2 expose FTS5 local index search, single-source index clear, relay creation and checkpoint resume', async () => {
    const ftsRes = await executeAgentTool(
      'source_local_index_search',
      { query: 'ThreeBody 2160p', ext: 'mkv' },
      { runId: 'run-p4-1', contextSnapshot: null },
    )
    expect(ftsRes.summary).toContain('耗时 4ms')
    expect(ftsRes.wrappedPayload).toContain('trust="untrusted"')
    expect(ftsRes.wrappedPayload).toContain('ThreeBody.S01E05.2160p.mkv')

    const relayRes = await executeAgentTool(
      'transfer_create_relay',
      {
        sourceAccountId: 'src-115',
        sourceHandleId: 'hdl_relay_fixture',
        sourceName: 'TransferMovie.mkv',
        expectedSize: 2048000,
        targetAccountId: 'src-ali',
        targetParentId: 'root',
        conflict: 'ignore',
      },
      { runId: 'run-p4-1', contextSnapshot: null },
    )
    expect(relayRes.summary).toContain('115 → aliyun')
    expect(relayRes.summary).toContain('downloading')
    expect(mockState.calls).toContainEqual({ command: 'agent_resolve_handle', args: { runId: 'run-p4-1', handleId: 'hdl_relay_fixture' } })
    expect(mockState.calls.find(call => call.command === 'agent_relay_create')?.args).toMatchObject({ input: { sourceFileId: 'fid-9', sourceName: 'TransferMovie.mkv', expectedSize: 2048000 } })

    const store = useAgentStore()
    await store.init()
    const wrapper = mount(EvidenceAuditPanel)
    await flushPromises()

    // Offline entry point invokes only native SQLite, with explicit source scope.
    await wrapper.get('input[aria-label="快照关键词"]').setValue('ThreeBody')
    await wrapper.get('button[data-source-id="src-115"]').trigger('click')
    const beforeSearch=mockState.calls.length
    await wrapper.get('form.na-index-search').trigger('submit')
    await flushPromises()
    expect(mockState.calls.slice(beforeSearch)).toEqual([{command:'agent_index_search',args:{query:{query:'ThreeBody',sourceId:'src-115',limit:100}}}])
    expect(wrapper.text()).toContain('ThreeBody.S01E05.2160p.mkv')
    expect(wrapper.text()).toContain('4 ms')
    expect(wrapper.text()).toContain('写入前仍需实时校验')
    await wrapper.get('button[data-source-id="src-ali"]').trigger('click')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)

    // Single-source FTS5 index clearing leaves other sources intact
    expect(wrapper.find('[data-testid="clear-source-index-src-115"]').exists()).toBe(true)
    await wrapper.get('[data-testid="clear-source-index-src-115"]').trigger('click')
    await flushPromises()
    expect(store.indexStats.map(s => s.sourceId)).toEqual(['src-ali'])

    // Paused relay job resumes directly from checkpoint
    await wrapper.get('[data-testid="relay-resume-rly-1"]').trigger('click')
    await flushPromises()
    expect(store.relayJobs[0]!.stage).toBe('uploading')
  })

  const relayArgs = { sourceAccountId: 'src-115', sourceHandleId: 'hdl_relay_fixture', targetAccountId: 'src-ali', targetParentId: 'root' }
  const ctx = { runId: 'run-p4-1', contextSnapshot: null }

  it('advertises scoped handles instead of raw file IDs to models', () => {
    const relay = JSON.stringify(AGENT_TOOL_DEFINITIONS.find(tool => tool.name === 'transfer_create_relay')?.parameters)
    const download = JSON.stringify(AGENT_TOOL_DEFINITIONS.find(tool => tool.name === 'transfer_queue_downloads')?.parameters)
    expect(relay).toContain('sourceHandleId')
    expect(relay).not.toContain('sourceFileId')
    expect(download).toContain('handleId')
    expect(download).not.toContain('fileId')
  })

  it('resolves legacy sourceFileId=hdl_ before creating a relay, deriving omitted metadata', async () => {
    await executeAgentTool('transfer_create_relay', { ...relayArgs, sourceHandleId: undefined, sourceFileId: 'hdl_relay_fixture' }, ctx)
    expect(mockState.calls.find(call => call.command === 'agent_relay_create')?.args).toMatchObject({ input: {
      sourceAccountId: 'src-115', sourceFileId: 'fid-9', sourceName: 'TransferMovie.mkv', expectedSize: 2048000,
    } })
  })

  it.each([
    [{ runId: 'other-run' }, '当前任务'],
    [{ handleId: 'hdl_other' }, '当前任务'],
    [{ sourceId: 'other-source' }, '源账号'],
    [{ accountId: 'other-account' }, '源账号'],
    [{ providerId: 'quark' }, '提供商'],
    [{ isDir: true }, '目录'],
    [{ fileId: 'hdl_unresolved' }, '文件信息无效'],
    [{ size: -1 }, '文件信息无效'],
  ])('rejects inconsistent relay handles before creation: %j', async (patch, message) => {
    mockState.handlePatch = patch
    await expect(executeAgentTool('transfer_create_relay', relayArgs, ctx)).rejects.toThrow(message)
    expect(mockState.calls.some(call => call.command === 'agent_relay_create')).toBe(false)
  })

  it.each([
    [{ sourceName: 'guessed.mkv' }, '名称'],
    [{ expectedSize: 0 }, '大小'],
    [{ expectedSize: '2048000' }, '大小'],
    [{ sourceAccountId: 'other-source' }, '源账号'],
    [{ sourceHandleId: 'fid-9' }, '资源句柄'],
    [{ sourceHandleId: undefined, sourceFileId: 'fid-9' }, '资源句柄'],
  ])('rejects conflicting or raw-ID relay arguments: %j', async (patch, message) => {
    await expect(executeAgentTool('transfer_create_relay', { ...relayArgs, ...patch }, ctx)).rejects.toThrow(message)
    expect(mockState.calls.some(call => call.command === 'agent_relay_create')).toBe(false)
  })

  it('preserves native run/identity rejection without enqueueing', async () => {
    mockState.resolveFailure = { code: 'AGENT_IDENTITY_STALE', message: '账号已切换，旧句柄已失效', retryable: false }
    await expect(executeAgentTool('transfer_create_relay', relayArgs, ctx)).rejects.toEqual(mockState.resolveFailure)
    expect(mockState.calls.some(call => call.command === 'agent_relay_create')).toBe(false)
  })

  it.each(['handleId', 'fileId'])('resolves download %s handles to authoritative provider IDs', async field => {
    mockState.handlePatch = { isDir: true }
    await executeAgentTool('transfer_queue_downloads', { accountId: 'src-115', candidates: [{ [field]: 'hdl_relay_fixture' }] }, ctx)
    expect(mockState.download).toHaveBeenCalledWith({ accountId: 'src-115', destination: undefined, candidates: [
      { sourceId: 'src-115', fileId: 'fid-9', name: 'TransferMovie.mkv', isDir: true, size: 2048000 },
    ] })
    expect(mockState.calls).toContainEqual({ command: 'agent_resolve_handle', args: { runId: ctx.runId, handleId: 'hdl_relay_fixture' } })
  })

  it('keeps the UI selected-item download path compatible with real file IDs', async () => {
    useAgentContextBridge().publishContext({
      kind: 'files_dir', sourceId: 'src-115', providerId: '115', sourceName: 'fixture', folderId: '0', folderName: 'fixture',
      selectedItems: [{ fileId: 'fid-ui-selection', name: 'Selected.mkv', isDir: false, sizeBytes: 1024 }],
      updatedAt: '2026-11-20T10:00:00Z',
    })
    await useAgentStore().queueDownloadFromContext(undefined, '/fixture')
    expect(mockState.download).toHaveBeenCalledWith({ accountId: 'src-115', destination: '/fixture', candidates: [
      { sourceId: 'src-115', fileId: 'fid-ui-selection', name: 'Selected.mkv', isDir: false, size: 1024 },
    ] })
    expect(mockState.calls.some(call => call.command === 'agent_resolve_handle')).toBe(false)
  })

  it.each([
    { fileId: 'fid-9' }, { handleId: 'hdl_relay_fixture', sourceId: 'other-source' },
    { handleId: 'hdl_relay_fixture', name: 'guessed.mkv' }, { handleId: 'hdl_relay_fixture', size: 0 },
    { handleId: 'hdl_relay_fixture', isDir: true },
  ])('rejects invalid download candidates without queue side effects: %j', async candidate => {
    await expect(executeAgentTool('transfer_queue_downloads', { accountId: 'src-115', candidates: [{ handleId: 'hdl_relay_fixture' }, candidate] }, ctx)).rejects.toThrow()
    expect(mockState.download).not.toHaveBeenCalled()
  })

  it.each([{ runId: 'other-run' }, { sourceId: 'other-source' }, { providerId: 'quark' }, { fileId: 'hdl_unresolved' }])('binds download handles to run and source: %j', async patch => {
    mockState.handlePatch = patch
    await expect(executeAgentTool('transfer_queue_downloads', { accountId: 'src-115', candidates: [{ handleId: 'hdl_relay_fixture' }] }, ctx)).rejects.toThrow()
    expect(mockState.download).not.toHaveBeenCalled()
  })

  it('NA-P4.3 keeps Local MCP Server off by default, toggles loopback binding + token rotation, and routes external write proposals to desktop approval only', async () => {
    const card = mount(LocalMcpSettingsCard)
    await flushPromises()

    // Closed by default -> zero port bound, no pairing token exposed
    expect(card.get('[data-testid="mcp-bind-state"]').text()).toContain('未监听任何端口')
    expect(card.find('[data-testid="mcp-pairing-token"]').exists()).toBe(false)

    // Enable -> binds 127.0.0.1 and masks pairing token until revealed
    await card.get('[data-testid="mcp-enable-toggle"]').setValue(true)
    await flushPromises()
    expect(card.get('[data-testid="mcp-bind-state"]').text()).toContain('http://127.0.0.1:45123/mcp')
    expect(card.get('[data-testid="mcp-pairing-token"]').text()).toContain('••••')

    // Rotate pairing token
    await card.get('[data-testid="mcp-rotate-token"]').trigger('click')
    await flushPromises()
    expect(card.get('[data-testid="mcp-feedback"]').text()).toContain('轮换')

    // Reveal token confirms rotated value
    await card.get('[data-testid="mcp-toggle-token"]').trigger('click')
    await flushPromises()
    expect(card.get('[data-testid="mcp-pairing-token"]').text()).toBe(
      'bp_mcp_rotatedtoken999988887777666655554444',
    )

    // External MCP client proposes a write plan -> wakes desktop staging Diff, NEVER auto-executes!
    const store = useAgentStore()
    await store.init()
    mockState.emitEvent('agent:mcp-approval-requested', {
      sessionId: 'sess-mcp-1',
      runId: 'run-mcp-1',
      planId: 'plan-mcp-1',
      planHash: 'hash_mcp_1234567890',
      title: '整理沙丘目录',
      summary: '外部 MCP 提案',
      actionCount: 1,
      clientName: 'Claude Code',
    })
    await flushPromises()

    expect(store.mcpApprovalAlerts).toHaveLength(1)
    expect(store.workspaceRightTab).toBe('staging')
    expect(mockState.calls.some(c => c.command === 'agent_plan_execute')).toBe(false)
    // Refreshing a still-pending plan preserves the notice; a native-approved
    // plan must not keep showing a misleading pending-approval banner.
    await store.selectSession('sess-mcp-1')
    expect(store.mcpApprovalAlerts).toHaveLength(1)
    mockState.planStatus = 'approved'
    await store.selectSession('sess-mcp-1')
    expect(store.mcpApprovalAlerts).toHaveLength(0)
    expect(mockState.calls.some(c => c.command === 'agent_plan_execute')).toBe(false)
  })
})
