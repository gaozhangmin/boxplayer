import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createHash } from 'node:crypto'

const mockState = vi.hoisted(() => ({
  mediaRepairImpl: vi.fn(),
  hygieneHashImpl: vi.fn(),
  scoutFailure: false,
  nativeCalls: [] as Array<{ command: string; args: unknown }>,
  providers: [] as Array<{
    id: string
    name: string
    baseUrl: string
    apiKey: string
    modelId: string
    embeddingModelId?: string
    apiFormat: string
  }>,
  secureConfig: {} as Record<string, any>,
  isProValue: false,
  fetchImpl: vi.fn(),
  openWindowImpl: vi.fn(async () => {}),
  sessionCounter: 0,
  runCounter: 0,
  msgCounter: 0,
  persistedMessages: [] as any[],
  contextUpdateWait: null as Promise<void> | null,
  failRunBegin: false,
  runBeginWait: null as Promise<void> | null,
}))

vi.mock('@/features/netdisk-agent/recipes/mediaRepairRecipe', () => ({
  buildMediaRepairDiffPlan: (...args: unknown[]) => mockState.mediaRepairImpl(...args),
}))

vi.mock('@/platform/native', () => ({
  isNative: () => true,
  asAppError: (error: unknown) => ({ message: error instanceof Error ? error.message : String(error) }),
  localList: vi.fn(async () => ({
    sourceId: 'src-local',
    entries: [{ id: 'a.mkv', relativePath: 'Season 1/a.mkv', name: 'a.mkv', isDirectory: false, size: 1024, playable: true }],
  })),
  openWindow: mockState.openWindowImpl,
  nativeCall: vi.fn(async (command: string, args?: unknown) => {
    mockState.nativeCalls.push({ command, args })
    if (command === 'agent_hygiene_hash_handles') return mockState.hygieneHashImpl(args)
    if (command === 'agent_plan_create') {
      const input = (args as any).input
      return { plan: { id: 'hygiene-plan', planHash: 'hygiene-hash' }, actions: input.actions }
    }
    if (command === 'agent_session_list') return []
    if (command === 'agent_session_create') {
      const id = `sess_${++mockState.sessionCounter}`
      const input = (args as any).input
      return {
        id,
        title: input.title,
        preferredMode: input.preferredMode,
        boundContextJson: input.boundContextJson || null,
        contextLocked: Boolean(input.contextLocked),
        activeRunId: null,
        archived: false,
        createdAt: '2026-11-18T10:00:00Z',
        updatedAt: '2026-11-18T10:00:00Z',
      }
    }
    if (command === 'agent_session_update_context') {
      const input = (args as any).input
      if (mockState.contextUpdateWait) await mockState.contextUpdateWait
      return {
        id: input.sessionId,
        title: input.title || '测试会话',
        preferredMode: input.preferredMode || 'drawer',
        boundContextJson: input.boundContextJson || null,
        contextLocked: Boolean(input.contextLocked),
        activeRunId: null,
        archived: false,
        createdAt: '2026-11-18T10:00:00Z',
        updatedAt: '2026-11-18T10:00:01Z',
      }
    }
    if (command === 'agent_session_detail') {
      return {
        session: {
          id: (args as any).sessionId,
          title: '测试会话',
          preferredMode: 'drawer',
          boundContextJson: null,
          contextLocked: false,
          activeRunId: null,
          archived: false,
          createdAt: '2026-11-18T10:00:00Z',
          updatedAt: '2026-11-18T10:00:00Z',
        },
        messages: mockState.persistedMessages.filter(message => message.sessionId === (args as any).sessionId),
        runs: [],
        plans: [],
        actions: [],
        receipts: [],
      }
    }
    if (command === 'agent_run_begin') {
      if (mockState.runBeginWait) await mockState.runBeginWait
      if (mockState.failRunBegin) throw new Error('synthetic startup failure')
      const id = `run_${++mockState.runCounter}`
      return {
        id,
        sessionId: (args as any).input.sessionId,
        recipeId: null,
        subagentKind: (args as any).input.subagentKind,
        status: 'planning',
        snapshotIdentitiesJson: '{}',
        errorCode: null,
        errorMessage: null,
        startedAt: '2026-11-18T10:00:00Z',
        finishedAt: null,
      }
    }
    if (command === 'agent_run_append_message') {
      const input = (args as any).input
      const record = {
        id: `msg_${++mockState.msgCounter}`,
        sessionId: input.sessionId,
        parentId: input.parentId || null,
        role: input.role,
        partsJson: input.partsJson,
        modelId: input.modelId || null,
        tokenUsageJson: input.tokenUsageJson || null,
        createdAt: '2026-11-18T10:00:01Z',
      }
      mockState.persistedMessages.push(record)
      return record
    }
    if (command === 'agent_run_finish') {
      const status = (args as any).input?.status
      if (!['planning', 'awaiting_approval', 'executing', 'reconciling', 'completed', 'partial', 'failed', 'cancelled', 'stale'].includes(status)) {
        throw new Error(`Invalid Rust run status: ${status}`)
      }
      return { id: (args as any).input?.runId, status }
    }
    if (command === 'agent_run_cancel') {
      return { id: (args as any).runId, status: 'cancelled' }
    }
    if (command === 'agent_issue_handles') {
      const { runId, items } = args as any
      for (const item of items) {
        if (typeof item.driveId !== 'string' || typeof item.parentId !== 'string' || typeof item.size !== 'number') {
          throw new Error('HandleIssueItem does not match Rust sandbox::HandleIssueItem')
        }
      }
      return items.map((item: any, idx: number) => ({
        handleId: `hdl_${idx + 1}`,
        runId,
        sourceId: item.sourceId,
        accountId: item.sourceId,
        accountIdentity: 'acct-1',
        providerId: 'local',
        driveId: item.driveId,
        fileId: item.fileId,
        parentId: item.parentId,
        name: item.name,
        isDir: item.isDir,
        size: item.size,
        modified: item.modified ?? null,
        contentHash: item.contentHash ?? null,
        issuedAt: 1795000000000,
      }))
    }
    if (command === 'agent_wrap_untrusted') {
      const { source, payload } = args as any
      const safe = String(payload).replace(/<\/?tool-result\b/gi, m => `&lt;${m.slice(1)}`)
      return `<tool-result source="${source}" trust="untrusted">\n${safe}\n</tool-result>`
    }
    if (command === 'agent_plan_preview_validate') {
      const { runId, actions } = args as any
      for (const a of actions as any[]) {
        if (typeof a.kind !== 'string' || typeof a.permissionLevel !== 'string' || typeof a.paramsJson !== 'string') {
          throw new Error('PlanPreviewActionInput does not match Rust commands::PlanPreviewActionInput')
        }
      }
      return {
        runId,
        planHash: 'sha256_fixture_plan_hash_0123456789',
        actionCount: (actions as any[]).length,
      }
    }
    if (command === 'agent_active_summary') {
      return { awaitingApprovalPlans: 0, reconcilingRuns: 0, planningRuns: 0 }
    }
    if (command === 'boxplayer_request') {
      if (mockState.scoutFailure) throw new Error('Sidecar unavailable')
      if ((args as any).method === 'driveOp') return { space: { totalBytes: 2 * 1024 ** 3, usedBytes: 1024 ** 3 } }
      if (!(args as any).args || typeof (args as any).args !== 'object' || Array.isArray((args as any).args)) {
        throw new Error('boxplayer_request requires JSON object args')
      }
      return []
    }
    return null
  }),
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}))

vi.mock('@/features/intelligence/secureConfig', () => ({
  readSecureAIConfig: () => mockState.secureConfig,
  loadSecureAIConfig: async () => mockState.secureConfig,
  saveSecureAIConfig: vi.fn(async () => {}),
}))

vi.mock('@/features/intelligence/cc-switch/providerConfig', () => ({
  BUILT_IN_MODELS: [{ id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4' }],
  listProviders: async () => mockState.providers,
}))

vi.mock('@/features/intelligence/streamFetch', () => ({
  intelligenceFetch: (...args: any[]) => mockState.fetchImpl(...args),
}))

vi.mock('@/features/media/electron/utils/usageLimit', () => ({
  isPro: () => mockState.isProValue,
  requireMediaAcquisitionPro: () => {
    if (!mockState.isProValue) throw new Error('媒体自动获取需要有效的 BoxPlayer Pro')
  },
}))

vi.mock('@/features/media/electron/setting/settingstore', () => ({
  default: () => mockState.secureConfig.settings || { apiAIModelProvider: '', apiAIModelId: '', apiAIModelKey: '' },
}))

import { localList } from '@/platform/native'
import { executeAgentTool, scoutRpc } from '@/features/netdisk-agent/runtime/mediaScoutTools'
import { openAiModelSettings, resolveActiveAgentModel } from '@/features/netdisk-agent/runtime/modelResolver'
import { useAgentContextBridge } from '@/features/netdisk-agent/state/useAgentContextBridge'
import { useAgentStore } from '@/features/netdisk-agent/state/useAgentStore'
import { useFileSourcesStore } from '@/stores/fileSources'

describe('netdisk-agent runtime contracts (NA-P1.3 / NA-P1.4)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockState.nativeCalls = []
    vi.mocked(localList).mockImplementation(async () => ({
      sourceId: 'src-local', relativePath: '', parentPath: null,
      entries: [{ id: 'a.mkv', relativePath: 'Season 1/a.mkv', name: 'a.mkv', isDirectory: false, size: 1024, modified: 0, playable: true }],
    }))
    mockState.hygieneHashImpl.mockReset()
    mockState.scoutFailure = false
    mockState.providers = []
    mockState.secureConfig = { settings: { apiAIModelProvider: '', apiAIModelId: '', apiAIModelKey: '' } }
    mockState.isProValue = false
    mockState.sessionCounter = 0
    mockState.runCounter = 0
    mockState.msgCounter = 0
    mockState.persistedMessages = []
    mockState.contextUpdateWait = null
    mockState.failRunBegin = false
    mockState.runBeginWait = null
    mockState.fetchImpl.mockReset()
    mockState.openWindowImpl.mockClear()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('reports media repair mappings and write limitations to the model without exposing internal ids', async () => {
    mockState.mediaRepairImpl.mockResolvedValueOnce({
      title: 'Repair', summary: 'Preview', riskSummary: '', unmatchedCount: 1,
      repairedProposals: [{ itemId: 'internal-item', sourceId: 'internal-source', folderPath: 'private-path', beforeName: 'Fixture.S01E02.mkv', proposedName: 'Fixture - S01E02.mkv', tmdbMatch: { tmdbId: 42, mediaType: 'tv', title: 'Fixture', year: '2024' } }],
      unresolvedItems: [], writable: false, capabilityNotice: '仅提供预览', issuedHandles: [], markdownReport: '', actions: [], displayItems: [],
    })
    const result = await executeAgentTool('recipe_media_repair', { sourceId: 'fixture' }, { runId: 'run-fixture', contextSnapshot: null })
    expect(result.wrappedPayload).toContain('Fixture.S01E02.mkv')
    expect(result.wrappedPayload).toContain('Fixture - S01E02.mkv')
    expect(result.wrappedPayload).toContain('"tmdbId": 42')
    expect(result.wrappedPayload).toContain('"writable": false')
    expect(result.wrappedPayload).toContain('仅提供预览')
    expect(result.wrappedPayload).not.toContain('private-path')
    expect(result.wrappedPayload).not.toContain('internal-item')
    expect(result.planCreated).toBeUndefined()
  })

  it('sends only the selected branch history and persists the chosen parent', async () => {
    mockState.providers = [{ id: 'prov-1', name: 'Fixture', baseUrl: 'https://example.invalid/v1', apiKey: 'k', modelId: 'fixture', apiFormat: 'openai_chat' }]
    mockState.secureConfig = { settings: { apiAIModelProvider: 'cc-switch:prov-1', apiAIModelId: 'fixture' } }
    const node = (id: string, parentId: string | null, text: string) => ({ id, sessionId: 'branch-session', parentId, role: 'assistant', partsJson: JSON.stringify([{ type: 'text', text }]), modelId: null, tokenUsageJson: null, createdAt: 1 })
    mockState.persistedMessages = [node('root', null, 'ROOT_CONTEXT'), node('branch-a', 'root', 'SELECTED_BRANCH_A'), node('branch-b', 'root', 'OTHER_BRANCH_B')]
    mockState.fetchImpl.mockResolvedValue(new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } }))
    const store = useAgentStore()
    await store.selectSession('branch-session')
    store.selectMessageBranch('branch-a')
    await store.sendPrompt('继续这个分支', { sessionId: 'branch-session' })
    const user = mockState.persistedMessages.find(message => message.role === 'user')
    expect(user.parentId).toBe('branch-a')
    const request = JSON.stringify(mockState.fetchImpl.mock.calls)
    expect(request).toContain('SELECTED_BRANCH_A')
    expect(request).not.toContain('OTHER_BRANCH_B')
    expect(request).toContain('不能单凭状态码断言原因、持续时间、账号鉴权状态或无需重新登录')
  })

  it('loads the target session before sending rather than reusing another session history', async () => {
    mockState.providers = [{ id: 'prov-1', name: 'Fixture', baseUrl: 'https://example.invalid/v1', apiKey: 'k', modelId: 'fixture', apiFormat: 'openai_chat' }]
    mockState.secureConfig = { settings: { apiAIModelProvider: 'cc-switch:prov-1', apiAIModelId: 'fixture' } }
    const node = (id: string, sessionId: string, text: string) => ({ id, sessionId, parentId: null, role: 'assistant', partsJson: JSON.stringify([{ type: 'text', text }]), modelId: null, tokenUsageJson: null, createdAt: 1 })
    mockState.persistedMessages = [node('a', 'session-a', 'SESSION_A_ONLY'), node('b', 'session-b', 'SESSION_B_ONLY')]
    mockState.fetchImpl.mockResolvedValue(new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } }))
    const store = useAgentStore()
    await store.selectSession('session-a')
    await store.sendPrompt('目标会话', { sessionId: 'session-b' })
    const user = mockState.persistedMessages.find(message => message.role === 'user')
    expect(user).toMatchObject({ sessionId: 'session-b', parentId: 'b' })
    const request = JSON.stringify(mockState.fetchImpl.mock.calls)
    expect(request).toContain('SESSION_B_ONLY')
    expect(request).not.toContain('SESSION_A_ONLY')
  })

  it('freezes branch and directory when navigation occurs during context persistence', async () => {
    const node = (id: string, sessionId: string) => ({ id, sessionId, parentId: null, role: 'assistant', partsJson: JSON.stringify([{ type: 'text', text: id }]), modelId: null, tokenUsageJson: null, createdAt: 1 })
    mockState.persistedMessages = [node('parent-a', 'session-a'), node('parent-b', 'session-b')]
    const bridge = useAgentContextBridge()
    bridge.publishContext({ kind: 'files_dir', sourceId: 'source-a', providerId: 'quark', sourceName: 'A', folderId: 'folder-a', folderName: 'A', selectedItems: [], updatedAt: '2026-11-25T00:00:00Z' })
    const store = useAgentStore()
    await store.selectSession('session-a')
    let release!: () => void
    mockState.contextUpdateWait = new Promise<void>(resolve => { release = resolve })
    const sending = store.sendPrompt('分支测试', { sessionId: 'session-a' })
    await Promise.resolve()
    await store.selectSession('session-b')
    bridge.publishContext({ kind: 'files_dir', sourceId: 'source-b', providerId: 'quark', sourceName: 'B', folderId: 'folder-b', folderName: 'B', selectedItems: [], updatedAt: '2026-11-25T00:00:01Z' })
    release()
    await sending
    const user = mockState.persistedMessages.find(message => message.role === 'user')
    expect(user).toMatchObject({ sessionId: 'session-a', parentId: 'parent-a' })
    const begin = mockState.nativeCalls.find(call => call.command === 'agent_run_begin')
    expect(JSON.stringify(begin?.args)).toContain('source-a')
    expect(JSON.stringify(begin?.args)).not.toContain('source-b')
  })

  it('freezes the model override before asynchronous context persistence', async () => {
    mockState.providers = ['first', 'second'].map(id => ({ id, name: id, baseUrl: 'https://example.invalid/v1', apiKey: 'k', modelId: id, apiFormat: 'openai_chat' }))
    mockState.secureConfig = { settings: { apiAIModelProvider: 'cc-switch:first', apiAIModelId: 'first' } }
    mockState.fetchImpl.mockResolvedValue(new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } }))
    const bridge = useAgentContextBridge()
    bridge.publishContext({ kind: 'files_dir', sourceId: 'source-a', providerId: 'quark', sourceName: 'A', folderId: 'folder-a', folderName: 'A', selectedItems: [], updatedAt: '2026-11-25T00:00:00Z' })
    const store = useAgentStore()
    await store.selectSession('session-a')
    store.setSessionProviderOverride('first')
    let release!: () => void
    mockState.contextUpdateWait = new Promise<void>(resolve => { release = resolve })
    const sending = store.sendPrompt('测试模型', { sessionId: 'session-a' })
    await Promise.resolve()
    store.setSessionProviderOverride('second')
    release()
    await sending
    const init = mockState.fetchImpl.mock.calls[0]?.[1] as RequestInit
    expect(new Headers(init.headers).get('X-BoxPlayer-Provider-Id')).toBe('first')
  })

  it('accepts only one send while the first run is starting', async () => {
    const bridge = useAgentContextBridge()
    bridge.publishContext({ kind: 'files_dir', sourceId: 'source-a', providerId: 'quark', sourceName: 'A', folderId: 'folder-a', folderName: 'A', selectedItems: [], updatedAt: '2026-11-25T00:00:00Z' })
    const store = useAgentStore()
    await store.selectSession('session-a')
    let release!: () => void
    mockState.contextUpdateWait = new Promise<void>(resolve => { release = resolve })
    const first = store.sendPrompt('first', { sessionId: 'session-a' })
    await Promise.resolve()
    expect(store.isRunning).toBe(true)
    await store.sendPrompt('second', { sessionId: 'session-a' })
    release()
    await first
    expect(mockState.persistedMessages.filter(message => message.role === 'user')).toHaveLength(1)
  })

  it('honors stop during asynchronous startup before creating a run', async () => {
    const bridge = useAgentContextBridge()
    bridge.publishContext({ kind: 'files_dir', sourceId: 'source-a', providerId: 'quark', sourceName: 'A', folderId: 'folder-a', folderName: 'A', selectedItems: [], updatedAt: '2026-11-25T00:00:00Z' })
    const store = useAgentStore()
    await store.selectSession('session-a')
    let release!: () => void
    mockState.contextUpdateWait = new Promise<void>(resolve => { release = resolve })
    const sending = store.sendPrompt('cancel me', { sessionId: 'session-a' })
    await Promise.resolve()
    await store.stopActiveRun()
    release()
    await sending
    expect(mockState.nativeCalls.some(call => call.command === 'agent_run_begin')).toBe(false)
    expect(mockState.persistedMessages).toHaveLength(0)
    expect(store.isRunning).toBe(false)
  })

  it('cancels a run if stop arrives while the native run is being created', async () => {
    const store = useAgentStore()
    await store.selectSession('session-a')
    let release!: () => void
    mockState.runBeginWait = new Promise<void>(resolve => { release = resolve })
    const sending = store.sendPrompt('cancel while starting', { sessionId: 'session-a', directAction: 'space_overview' })
    for (let i = 0; i < 10 && !mockState.nativeCalls.some(call => call.command === 'agent_run_begin'); i++) await Promise.resolve()
    expect(mockState.nativeCalls.some(call => call.command === 'agent_run_begin')).toBe(true)
    await store.stopActiveRun()
    release()
    await sending
    expect(mockState.nativeCalls.some(call => call.command === 'agent_run_cancel')).toBe(true)
    expect(mockState.nativeCalls.some(call => call.command === 'agent_wrap_untrusted')).toBe(false)
    expect(store.isRunning).toBe(false)
  })

  it('releases startup state after a run creation failure', async () => {
    const store = useAgentStore()
    await store.selectSession('session-a')
    mockState.failRunBegin = true
    await expect(store.sendPrompt('failed start', { sessionId: 'session-a' })).rejects.toThrow('synthetic startup failure')
    expect(store.isRunning).toBe(false)
    const failedUser = mockState.persistedMessages.find(message => message.role === 'user')
    const failure = mockState.persistedMessages.find(message => message.role === 'assistant')
    expect(failure.parentId).toBe(failedUser.id)
    expect(failure.partsJson).toContain('任务未能启动')
    expect(JSON.stringify(store.activeMessages)).toContain('任务未能启动')
    mockState.failRunBegin = false
    await store.sendPrompt('retry', { sessionId: 'session-a' })
    expect(mockState.nativeCalls.filter(call => call.command === 'agent_run_begin')).toHaveLength(2)
  })

  it.each(['verified', 'failed', 'cancelled'] as const)('hygiene uses run-scoped local digests and reports %s safely', async mode => {
    useFileSourcesStore().replaceSnapshot({ localFolders: [{ id: 'src-local', name: 'LocalTest' }], drives: [], mediaServers: [], hasDirectURLs: false })
    const abort = new AbortController()
    mockState.hygieneHashImpl.mockImplementation(async ({ runId, handleIds }) => {
      expect(runId).toBe('run-hygiene')
      expect(handleIds).toEqual(['hdl_1', 'hdl_2'])
      if (mode === 'failed') throw new Error('cannot read file')
      if (mode === 'cancelled') abort.abort()
      return handleIds.map((handleId: string) => ({ handleId, sha256: 'a'.repeat(64), unknownReason: null }))
    })
    await vi.mocked(localList).withImplementation(async (_sourceId, relativePath = '') => ({
      sourceId: 'src-local', relativePath, parentPath: null,
      entries: relativePath.endsWith('empty-check') ? [] : [
        ...['keep.txt', 'duplicate.txt'].map((name, i) => ({ id: name, relativePath: `m7/${name}`, name, isDirectory: false, size: 4, modified: 2 - i, playable: false })),
        { id: 'empty-check', relativePath: 'm7/empty-check', name: 'empty-check', isDirectory: true, size: 0, modified: 0, playable: false },
      ],
    }), async () => {
      const task = executeAgentTool('recipe_hygiene_scan', { sourceId: 'src-local', folderId: 'm7' }, { runId: 'run-hygiene', contextSnapshot: null, signal: abort.signal })
      if (mode === 'cancelled') {
        await expect(task).rejects.toMatchObject({ name: 'AbortError' })
        expect(mockState.nativeCalls.some(c => c.command === 'agent_plan_create')).toBe(false)
        return
      }
      const result = await task
      expect(result.markdownReport).toContain('确认空目录：**1**')
      if (mode === 'verified') {
        expect(result.wrappedPayload).toMatch(/"duplicateGroups":\s*1/)
        const create = mockState.nativeCalls.find(c => c.command === 'agent_plan_create')!
        const actions = (create.args as any).input.actions
        expect(actions).toHaveLength(2)
        expect(JSON.parse(actions[0].paramsJson)).toMatchObject({ keptHandleId: 'hdl_1', contentSha256: 'a'.repeat(64) })
        expect(actions[0].sourceHandleId).toBe('hdl_2')
      } else {
        expect(result.summary).toContain('重复检测未完成')
        expect(result.wrappedPayload).toMatch(/"duplicateGroups":\s*null/)
        expect(result.wrappedPayload).toContain('实时摘要读取失败，未核验')
        expect(result.summary).not.toContain('0 组重复')
      }
      expect(mockState.nativeCalls.some(c => c.command === 'agent_plan_execute')).toBe(false)
    })
  })

  it('hygiene limits the local digest batch to 32 small files and marks the remainder unknown', async () => {
    useFileSourcesStore().replaceSnapshot({ localFolders: [{ id: 'src-local', name: 'LocalTest' }], drives: [], mediaServers: [], hasDirectURLs: false })
    mockState.hygieneHashImpl.mockImplementation(async ({ handleIds }) => {
      expect(handleIds).toHaveLength(32)
      return handleIds.map((handleId: string) => ({ handleId, sha256: null, unknownReason: 'AGENT_HASH_LIMIT' }))
    })
    await vi.mocked(localList).withImplementation(async () => ({ sourceId: 'src-local', relativePath: '', parentPath: null,
      entries: Array.from({ length: 35 }, (_, i) => ({ id: `${i}.txt`, relativePath: `${i}.txt`, name: `${i}.txt`, isDirectory: false, size: i === 34 ? 5 * 1024 * 1024 : 4, modified: 0, playable: false })),
    }), async () => {
      const result = await executeAgentTool('recipe_hygiene_scan', { sourceId: 'src-local' }, { runId: 'run-hygiene', contextSnapshot: null })
      expect(result.summary).toContain('35 个文件未核验')
      expect(result.wrappedPayload).toMatch(/"duplicateGroups":\s*null/)
      expect(mockState.nativeCalls.some(c => c.command === 'agent_plan_create')).toBe(false)
    })
  })

  it('uses native streaming HTTP for PanHub and propagates cancellation instead of WebView fetch', async () => {
    const abort = new AbortController()
    mockState.fetchImpl.mockResolvedValueOnce(new Response('{"type":"done","data":{}}\n', { status: 200 }))
    const result = await executeAgentTool('panhub_search', { keyword: 'Acceptance Fixture' }, { runId: 'run-1', contextSnapshot: null, signal: abort.signal })
    expect(mockState.fetchImpl).toHaveBeenCalledWith('https://api.boxplayer.cc/api/search/stream', expect.objectContaining({ method: 'POST', signal: abort.signal }))
    expect(result.summary).toContain('0 条公开线索')
    mockState.fetchImpl.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
    await expect(executeAgentTool('panhub_search', { keyword: 'Acceptance Fixture' }, { runId: 'run-1', contextSnapshot: null, signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('exposes connected source IDs without account metadata even when no directory is active', async () => {
    useFileSourcesStore().accounts = [
      { id: 'tianyi-fixture', providerId: '189', name: 'Tianyi QA', userId: 'private-user', baseUrl: 'https://private-origin.test', authOrigins: ['https://private-origin.test'] },
      { id: 'app-account', providerId: 'boxplayer', name: 'Private app account', userId: 'private-app-user', baseUrl: '', authOrigins: [] },
    ]
    const result = await executeAgentTool('get_active_context', {}, { runId: 'run-context', contextSnapshot: null })
    expect(result.wrappedPayload).toContain('connectedSources')
    expect(result.wrappedPayload).toContain('tianyi-fixture')
    expect(result.wrappedPayload).toContain('Tianyi QA')
    expect(result.wrappedPayload).not.toContain('private-user')
    expect(result.wrappedPayload).not.toContain('private-origin')
    expect(result.wrappedPayload).not.toContain('app-account')
  })

  it('never reports an empty successful MediaScout queue when the Sidecar request failed', async () => {
    mockState.scoutFailure = true
    await expect(executeAgentTool('scout_status_overview', {}, { runId: 'run-1', contextSnapshot: null })).rejects.toThrow('Sidecar unavailable')
  })

  it.each([['download', 'tv'], ['track', 'tv'], ['reserve', 'movie']] as const)('Agent creation forwards %s mode to the host creation client', async (mode, type) => {
    useFileSourcesStore().accounts = [{ id: 'quark-fixture', providerId: 'quark', name: 'Fixture drive', userId: 'remote-primary-user', baseUrl: 'https://pan.quark.cn', authOrigins: [] }, { id: 'backup-quark', providerId: 'quark', name: 'Backup drive', userId: 'remote-backup-user', baseUrl: 'https://pan.quark.cn', authOrigins: [] }]
    const create = vi.spyOn(scoutRpc, 'createRun').mockResolvedValue({ id: 'fixture-run', target: { title: 'Fixture work' } } as any)
    try {
      await executeAgentTool('scout_create_run', { mode, type, tmdbId: 42, title: 'Fixture work', targetSourceId: 'quark-fixture', targetFolderId: 'fixture-specific-folder', secondarySourceIds: ['backup-quark'] }, { runId: 'agent-run', contextSnapshot: null })
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ mode, mediaType: type, tmdbId: 42, targetDriveId: 'quark-fixture', targetUserId: 'quark-fixture', targetParentFileId: 'fixture-specific-folder', secondaryTargets: [expect.objectContaining({ targetUserId: 'backup-quark', targetDriveId: 'backup-quark' })] }))
    } finally { create.mockRestore() }
  })

  it.each([{}, { mode: 'invented' }, { mode: 'reserve', type: 'tv' }])('rejects unsupported Agent modes before creation: %j', async args => {
    const create = vi.spyOn(scoutRpc, 'createRun')
    try {
      await expect(executeAgentTool('scout_create_run', args, { runId: 'agent-run', contextSnapshot: null })).rejects.toThrow()
      expect(create).not.toHaveBeenCalled()
    } finally { create.mockRestore() }
  })

  it('renders actual space details for the direct space-overview button', async () => {
    const sources = useFileSourcesStore()
    sources.accounts = [{ id: 'quark-fixture', providerId: 'quark', name: '验收盘', userId: 'fixture', baseUrl: 'https://pan.quark.cn', authOrigins: [] }]
    const store = useAgentStore()
    await store.init()
    await store.sendPrompt('容量验收', { directAction: 'space_overview' })
    const text = store.activeMessages.flatMap(message => message.parts).filter(part => part.type === 'text').map(part => part.type === 'text' ? part.text : '').join('\n')
    expect(text).toContain('验收盘')
    expect(text).toContain('剩余 1.00 GB / 共 2.00 GB')
    store.dispose()
  })

  it('allows BYOK models without BoxPlayer Pro while gating only boxplayer-cloud on Pro', async () => {
    mockState.isProValue = false
    mockState.providers = [
      {
        id: 'prov-ds',
        name: 'DeepSeek Direct',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'redacted',
        modelId: 'deepseek-chat',
        apiFormat: 'openai_chat',
      },
    ]
    mockState.secureConfig = {
      settings: {
        apiAIModelProvider: 'cc-switch:prov-ds',
        apiAIModelId: 'deepseek-chat',
      },
    }

    const byokModel = await resolveActiveAgentModel()
    expect(byokModel.configured).toBe(true)
    expect(byokModel.source).toBe('byok')
    expect(byokModel.proRequired).toBe(false)
    expect(byokModel.proSatisfied).toBe(true)

    mockState.secureConfig = {
      settings: {
        apiAIModelProvider: 'boxplayer-cloud',
        apiAIModelId: 'deepseek/deepseek-v4-pro',
      },
    }
    const cloudNoPro = await resolveActiveAgentModel()
    expect(cloudNoPro.configured).toBe(false)
    expect(cloudNoPro.proRequired).toBe(true)
    expect(cloudNoPro.reason).toBe('pro_required')
  })

  it('surfaces model-guide CTA and opens settings providers panel when unconfigured', async () => {
    const store = useAgentStore()
    await store.sendPrompt('帮我分析当前目录')

    const assistantMsg = store.activeMessages.find(m => m.role === 'assistant')
    expect(assistantMsg).toBeTruthy()
    expect(assistantMsg!.parts[0]).toMatchObject({
      type: 'model-guide',
      reason: 'unconfigured',
    })

    await openAiModelSettings('providers')
    expect(mockState.openWindowImpl).toHaveBeenCalledWith('settings', 'providers')
  })

  it('aborts active stream cleanly and discards late chunks emitted after stop', async () => {
    mockState.providers = [
      {
        id: 'prov-1',
        name: 'Fixture OpenAI',
        baseUrl: 'https://example.invalid/v1',
        apiKey: 'k',
        modelId: 'gpt-4o-mini',
        apiFormat: 'openai_chat',
      },
    ]
    mockState.secureConfig = {
      settings: { apiAIModelProvider: 'cc-switch:prov-1', apiAIModelId: 'gpt-4o-mini' },
    }

    let pushSecondChunk: (() => void) | undefined
    mockState.fetchImpl.mockImplementation((_url: string, init: RequestInit) => {
      const encoder = new TextEncoder()
      let controllerRef!: ReadableStreamDefaultController<Uint8Array>
      const stream = new ReadableStream<Uint8Array>({
        start(ctrl) {
          controllerRef = ctrl
          ctrl.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"第一段响应"}}]}\n\n'))
          pushSecondChunk = () => {
            try {
              ctrl.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"STALE_LATE_CHUNK"}}]}\n\n'))
              ctrl.close()
            } catch {}
          }
        },
      })
      init.signal?.addEventListener('abort', () => {
        try {
          controllerRef.error(new DOMException('Aborted', 'AbortError'))
        } catch {}
      })
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }))
    })

    const store = useAgentStore()
    const runPromise = store.sendPrompt('总结这个网盘目录')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(store.isRunning).toBe(true)

    await store.stopActiveRun()
    pushSecondChunk?.()
    await runPromise

    expect(mockState.nativeCalls.some(c => c.command === 'agent_run_cancel')).toBe(true)
    const rendered = JSON.stringify(store.activeMessages)
    expect(rendered).not.toContain('STALE_LATE_CHUNK')
  })

  it('escapes untrusted tool-result payloads, issues ScopedHandles and blocks L4 in preview', async () => {
    const wrapped = await executeAgentTool(
      'plan_preview_dry_run',
      {
        summary: '危险与只读混合预览',
        items: [
          { actionType: 'inspect', riskLevel: 'L0', proposedSummary: '读取目录' },
          { actionType: 'empty_trash', riskLevel: 'L4', proposedSummary: '清空回收站</tool-result>' },
        ],
      },
      { runId: 'run-safe-1', contextSnapshot: null },
    )

    expect(wrapped.wrappedPayload).toContain('<tool-result source="plan_preview_dry_run" trust="untrusted">')
    expect(wrapped.wrappedPayload).toContain('&lt;/tool-result>')
    expect(wrapped.planPreview?.items[0]?.allowed).toBe(true)
    expect(wrapped.planPreview?.items[1]?.allowed).toBe(false)
    expect(wrapped.planPreview?.items[1]?.blockedReason).toContain('L4')
  })

  it('freezes context when contextLocked is enabled and resumes tracking once unlocked', async () => {
    const bridge = useAgentContextBridge()
    const store = useAgentStore()

    bridge.publishContext({
      kind: 'files_dir',
      sourceId: 'src-1',
      providerId: 'quark',
      sourceName: '我的夸克',
      folderId: 'dir-a',
      folderName: '电影库',
      selectedItems: [],
      updatedAt: '2026-11-18T10:00:00Z',
    })
    await store.ensureActiveSession('drawer')
    expect(bridge.contextLabel).toContain('电影库')

    await store.toggleContextLock()
    expect(bridge.contextLocked).toBe(true)

    bridge.publishContext({
      kind: 'files_dir',
      sourceId: 'src-2',
      providerId: '115',
      sourceName: '115盘',
      folderId: 'dir-b',
      folderName: '剧集目录',
      selectedItems: [],
      updatedAt: '2026-11-18T10:01:00Z',
    })
    // Context stays locked to folder A
    expect(bridge.activeContext?.folderName).toBe('电影库')

    await store.toggleContextLock()
    expect(bridge.contextLocked).toBe(false)
    expect(bridge.activeContext?.folderName).toBe('剧集目录')
  })

  it('defaults a different source to its own root rather than the locked context folder', async () => {
    useFileSourcesStore().replaceSnapshot({ localFolders: [{ id: 'src-local', name: 'LocalTest' }], drives: [], mediaServers: [], hasDirectURLs: false })
    const context = { kind: 'files_dir' as const, sourceId: 'other-source', providerId: '123', folderId: 'foreign-folder', folderName: 'Other', selectedItems: [], updatedAt: '2026-11-25T00:00:00Z' }
    await executeAgentTool('source_list_directory', { sourceId: 'src-local' }, { runId: 'run-cross-source', contextSnapshot: context })
    expect(localList).toHaveBeenLastCalledWith('src-local', '')
    await executeAgentTool('source_list_directory', { sourceId: 'src-local' }, { runId: 'run-same-source', contextSnapshot: { ...context, sourceId: 'src-local', folderId: 'Season 1' } })
    expect(localList).toHaveBeenLastCalledWith('src-local', 'Season 1')
  })
  it('requires an explicit folder for cross-source plans and write-oriented tasks', async () => {
    const context = { kind: 'files_dir' as const, sourceId: 'source-a', providerId: '123', folderId: 'folder-a', folderName: 'A', selectedItems: [], updatedAt: '2026-11-25T00:00:00Z' }
    const ctx = { runId: 'run-cross-source', contextSnapshot: context }
    for (const [tool, args] of [
      ['organize_generate_diff', { sourceId: 'source-b' }],
      ['doc_insight_analyze', { sourceId: 'source-b' }],
      ['recipe_hygiene_scan', { sourceId: 'source-b' }],
      ['transfer_plan_upload', { accountId: 'source-b' }],
      ['scout_create_run', { targetSourceId: 'source-b', mode: 'download', type: 'movie' }],
    ] as const) {
      await expect(executeAgentTool(tool, args, ctx)).rejects.toThrow('目标来源与当前目录不同')
    }
  })
  it('sends exact Rust serde payloads for agent_issue_handles, agent_run_finish completed, and boxplayer_request RPCs', async () => {
    const sources = useFileSourcesStore()
    sources.replaceSnapshot({
      localFolders: [{ id: 'src-local', name: 'LocalTest' }],
      drives: [],
      mediaServers: [],
      hasDirectURLs: false,
    })

    const listed = await executeAgentTool(
      'source_list_directory',
      { sourceId: 'src-local', folderId: 'Season 1' },
      { runId: 'run-contract-1', contextSnapshot: null },
    )
    expect(listed.issuedHandles).toHaveLength(1)
    expect(listed.wrappedPayload).toMatch(/"totalEntries":\s*1/)
    expect(listed.wrappedPayload).toMatch(/"truncated":\s*false/)
    expect(listed.wrappedPayload).toMatch(/"entryKey":\s*"[a-f0-9]{64}"/)
    const identity = listed.issuedHandles![0]!
    const indexKey = createHash('sha256').update(`${identity.sourceId}\0${identity.driveId}\0${identity.fileId}`).digest('hex')
    expect(listed.wrappedPayload).toContain(indexKey)
    const repeated = await executeAgentTool('source_list_directory', { sourceId: 'src-local', folderId: 'Season 1' }, { runId: 'run-contract-2', contextSnapshot: null })
    expect(repeated.wrappedPayload.match(/"entryKey":\s*"([a-f0-9]{64})"/)?.[1]).toBe(listed.wrappedPayload.match(/"entryKey":\s*"([a-f0-9]{64})"/)?.[1])
    expect(listed.issuedHandles![0]).toMatchObject({
      sourceId: 'src-local',
      driveId: 'src-local',
      parentId: 'Season 1',
      size: 1024,
    })

    await scoutRpc.patrol()
    await scoutRpc.listTracking()
    await scoutRpc.endTracking('trk-1')
    expect(mockState.nativeCalls).toContainEqual({ command: 'boxplayer_request', args: { method: 'patrol', args: {} } })
    expect(mockState.nativeCalls).toContainEqual({ command: 'boxplayer_request', args: { method: 'listTracking', args: {} } })
    expect(mockState.nativeCalls).toContainEqual({ command: 'boxplayer_request', args: { method: 'endTracking', args: { id: 'trk-1' } } })

    const store = useAgentStore()
    await store.sendPrompt('清理异常暂存', { directAction: 'clean_staging' })
    expect(mockState.nativeCalls.some(c => c.command === 'agent_run_finish' && (c.args as any)?.input?.status === 'completed')).toBe(true)
  })
})
