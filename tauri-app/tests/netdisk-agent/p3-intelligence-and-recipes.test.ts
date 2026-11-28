import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const mockState = vi.hoisted(() => {
  const listeners = new Map<string, Array<(event: { payload: unknown }) => void>>()
  return {
    listeners,
    emitEvent(name: string, payload: unknown) {
      for (const cb of listeners.get(name) || []) cb({ payload })
    },
    calls: [] as Array<{ command: string; args: unknown }>,
    fetchCalls: [] as Array<{ url: string; headers: Record<string, string>; body: string }>,
    recipes: [
      {
        id: 'builtin_doc_insight',
        slug: 'doc-insight',
        title: '文档摘要与智能命名',
        description: '读取文档并生成摘要与重命名 Diff',
        schemaJson: JSON.stringify({ directAction: 'doc_insight', prompt: '分析当前目录文档' }),
        defaultModelTier: 'fast' as const,
        providerId: null as string | null,
        allowedToolsJson: JSON.stringify(['doc_insight_analyze']),
        isBuiltin: true,
        updatedAt: 1000,
      },
    ],
    schedules: [] as Array<{
      id: string
      recipeId: string
      scopeJson: string
      cronSlotsJson: string
      enabled: boolean
      lastRunAt: number | null
      nextRunAt: number | null
      lastSlotKey: string | null
    }>,
    providers: [
      {
        id: 'fast-deepseek',
        name: 'DeepSeek Fast',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-secret-fast-never-leak',
        modelId: 'deepseek-chat',
        apiFormat: 'openai_chat',
      },
      {
        id: 'strong-claude',
        name: 'Claude Sonnet',
        baseUrl: 'https://api.anthropic.com',
        apiKey: 'sk-ant-secret-never-leak',
        modelId: 'claude-sonnet-4-5',
        apiFormat: 'anthropic',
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

vi.mock('@/platform/native', async importOriginal => ({
  asAppError: (await importOriginal<typeof import('@/platform/native')>()).asAppError,
  isNative: () => true,
  openWindow: vi.fn(),
  localList: vi.fn(),
  nativeCall: vi.fn(async (command: string, args?: any) => {
    mockState.calls.push({ command, args })
    if (command === 'agent_session_list') return []
    if (command === 'agent_active_summary') {
      return { awaitingApprovalPlans: 0, reconcilingRuns: 0, planningRuns: 0 }
    }
    if (command === 'boxplayer_request') return []
    if (command === 'agent_recipe_list') return [...mockState.recipes]
    if (command === 'agent_recipe_upsert') {
      const input = args.input
      const saved = {
        id: input.id || `rcp_${mockState.recipes.length + 1}`,
        slug: input.slug,
        title: input.title,
        description: input.description,
        schemaJson: input.schemaJson,
        defaultModelTier: input.defaultModelTier || 'balanced',
        providerId: input.providerId ?? null,
        allowedToolsJson: input.allowedToolsJson,
        isBuiltin: false,
        updatedAt: Date.now(),
      }
      mockState.recipes = [saved, ...mockState.recipes.filter(r => r.id !== saved.id)]
      return saved
    }
    if (command === 'agent_recipe_delete') {
      mockState.recipes = mockState.recipes.filter(r => r.id !== args.recipeId)
      return true
    }
    if (command === 'agent_schedule_list') return [...mockState.schedules]
    if (command === 'agent_schedule_upsert') {
      const input = args.input
      const saved = {
        id: input.id || `sch_${mockState.schedules.length + 1}`,
        recipeId: input.recipeId,
        scopeJson: input.scopeJson,
        cronSlotsJson: input.cronSlotsJson,
        enabled: input.enabled ?? true,
        lastRunAt: null,
        nextRunAt: Date.now() + 3600_000,
        lastSlotKey: null,
      }
      mockState.schedules = [saved, ...mockState.schedules.filter(s => s.id !== saved.id)]
      return saved
    }
    if (command === 'agent_schedule_delete') {
      mockState.schedules = mockState.schedules.filter(s => s.id !== args.scheduleId)
      return true
    }
    if (command === 'agent_schedule_trigger_now') {
      const sch = mockState.schedules.find(s => s.id === args.scheduleId)!
      const rcp = mockState.recipes.find(r => r.id === sch.recipeId)!
      const event = {
        scheduleId: sch.id,
        recipeId: rcp.id,
        recipeSlug: rcp.slug,
        recipeTitle: rcp.title,
        providerId: rcp.providerId,
        defaultModelTier: rcp.defaultModelTier,
        scopeJson: sch.scopeJson,
        slotKey: `manual@${Date.now()}`,
        triggeredAt: Date.now(),
        diffOnly: true,
        manual: true,
      }
      mockState.emitEvent('agent:schedule-due', event)
      return event
    }
    if (command === 'transfer_upload_create') {
      return args.paths.map((_: string, i: number) => `up_job_${i + 1}`)
    }
    return null
  }),
}))

vi.mock('@/features/intelligence/streamFetch', () => ({
  intelligenceFetch: vi.fn(async (url: string | URL, init?: RequestInit) => {
    const hdrs: Record<string, string> = {}
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        hdrs[k.toLowerCase()] = v
      })
    }
    mockState.fetchCalls.push({
      url: String(url),
      headers: hdrs,
      body: String(init?.body || ''),
    })
    return new Response(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'BYOK_ROUTED_OK' } }],
        usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }),
}))

vi.mock('@/features/intelligence/cc-switch/providerConfig', () => ({
  BUILT_IN_MODELS: [{ id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro' }],
  listProviders: vi.fn(async () => mockState.providers),
}))

vi.mock('@/features/intelligence/secureConfig', () => ({
  readSecureAIConfig: vi.fn(() => ({
    settings: { apiAIModelProvider: 'cc-switch:strong-claude', apiAIModelId: 'claude-sonnet-4-5' },
  })),
  loadSecureAIConfig: vi.fn(async () => ({
    settings: { apiAIModelProvider: 'cc-switch:strong-claude', apiAIModelId: 'claude-sonnet-4-5' },
  })),
}))

vi.mock('@/features/media/electron/utils/usageLimit', () => ({
  isPro: vi.fn(() => true),
}))

vi.mock('@/stores/fileSources', () => ({
  useFileSourcesStore: vi.fn(() => ({
    snapshot: { localFolders: [] },
    accounts: [
      { id: 'acc-115', name: '我的 115', providerId: '115', userId: 'u115' },
      { id: 'acc-webdav', name: '只读 WebDAV', providerId: 'webdav', userId: 'uwd' },
    ],
  })),
}))

import { analyzeDocumentsForAgent, sha256Hex } from '@/features/netdisk-agent/subagents/docInsight'
import { buildHygieneDiffPlan, supportsRecycleBinTrash } from '@/features/netdisk-agent/recipes/hygieneRecipe'
import {
  buildMediaRepairDiffPlan,
  triggerPostExecuteMediaRescan,
} from '@/features/netdisk-agent/recipes/mediaRepairRecipe'
import { planAndQueueIncrementalUpload } from '@/features/netdisk-agent/tools/uploadPlanner'
import {
  listAvailableByokModels,
  resolveAgentModelWithOverride,
  streamAgentGatewayTurn,
} from '@/features/netdisk-agent/runtime/modelResolver'
import { useAgentStore } from '@/features/netdisk-agent/state/useAgentStore'
import AgentWorkspace from '@/features/netdisk-agent/components/AgentWorkspace.vue'
import RecipeManagerModal from '@/features/netdisk-agent/components/RecipeManagerModal.vue'
import { nativeCall } from '@/platform/native'
import * as plannerModels from '@/features/netdisk-agent/runtime/modelResolver'
import * as plannerTools from '@/features/netdisk-agent/runtime/mediaScoutTools'
import type { AgentScheduleDueEvent } from '@/features/netdisk-agent/types'
import type { NormalizedListingItem } from '@/features/netdisk-agent/tools/readTools'

function enc(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer as ArrayBuffer
}

describe('NA-P3 Intelligence, Recipes, Media Self-Healing, Incremental Upload & Multi-BYOK Routing', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockState.calls.length = 0
    mockState.fetchCalls.length = 0
    mockState.listeners.clear()
    mockState.schedules = []
  })

  it('NA-P3.1 analyzes multi-format docs with 200 MiB cap, SHA-256 verification, zero-embedding lexical Q&A & rename Diff', async () => {
    const mdText = '# 2026 Q4 云盘架构评审纪要\n\n核心结论：采用单写控制面与零明文密钥架构，彻底杜绝 L4 永久删除。'
    const pdfContent = '年度财务审计报告 2026\n本季度研发成本下降 18%，网盘存储复用率提升。'

    const items: NormalizedListingItem[] = [
      {
        sourceId: 'acc-115',
        providerId: '115',
        driveId: 'acc-115',
        fileId: 'doc-md-1',
        parentId: '0',
        name: 'IMG_20261119_note.md',
        isDir: false,
        size: enc(mdText).byteLength,
        modified: 1700000000,
        contentHash: null,
        handleId: 'hdl_doc_1',
      },
      {
        sourceId: 'acc-115',
        providerId: '115',
        driveId: 'acc-115',
        fileId: 'doc-pdf-2',
        parentId: '0',
        name: 'scan004.pdf',
        isDir: false,
        size: enc(pdfContent).byteLength,
        modified: 1700000100,
        contentHash: null,
        handleId: 'hdl_doc_2',
      },
      {
        sourceId: 'acc-115',
        providerId: '115',
        driveId: 'acc-115',
        fileId: 'doc-huge-3',
        parentId: '0',
        name: 'archive_over_200mb.pdf',
        isDir: false,
        size: 210 * 1024 * 1024, // > 200 MiB cap
        modified: 1700000200,
        contentHash: null,
        handleId: 'hdl_doc_3',
      },
    ]

    const report = await analyzeDocumentsForAgent({
      runId: 'run-doc-1',
      sourceId: 'acc-115',
      providerId: '115',
      folderId: '0',
      items,
      question: '研发成本和单写控制面的结论是什么？',
      deps: {
        readBytes: async (_src, fileId) => (fileId === 'doc-md-1' ? enc(mdText) : enc(pdfContent)),
        parseDoc: async (fileName, data) => {
          const text = new TextDecoder().decode(data)
          return {
            fileName,
            sections: [{ index: 0, title: '第 1 页', text, location: 'page:1' }],
            totalChars: text.length,
          }
        },
      },
    })

    expect(report.retrievalMode).toBe('lexical_fallback')
    expect(report.embeddingRequired).toBe(false)
    expect(report.documents).toHaveLength(3)

    const mdDoc = report.documents.find(d => d.fileId === 'doc-md-1')!
    expect(mdDoc.sha256).toBe(await sha256Hex(enc(mdText)))
    expect(mdDoc.suggestedFileName).toBe('2026 Q4 云盘架构评审纪要.md')

    const hugeDoc = report.documents.find(d => d.fileId === 'doc-huge-3')!
    expect(hugeDoc.skippedReason).toContain('200 MiB')
    expect(hugeDoc.sha256).toBeNull()
    const readOversize = vi.fn(async () => enc('unexpected'))
    const onlyOversize = await analyzeDocumentsForAgent({
      runId: 'run-doc-oversize', sourceId: 'acc-115', providerId: '115', folderId: '0',
      items: [{ ...items[2]!, size: 200 * 1024 * 1024 + 1 }],
      deps: { readBytes: readOversize },
    })
    expect(readOversize).not.toHaveBeenCalled()
    expect(onlyOversize.summary).toContain('未读取或核验任何文档')
    expect(onlyOversize.documents[0]?.skippedReason).toContain('209715201 字节')

    // Zero-embedding lexical search hits both relevant docs cleanly
    expect(report.rankedSnippets.length).toBeGreaterThanOrEqual(2)
    expect(report.actions).toHaveLength(2)
    expect(report.actions.every(a => a.kind === 'rename' && a.permissionLevel === 'L2')).toBe(true)

    // Read-only WebDAV still summarizes but produces ZERO writable actions
    const roReport = await analyzeDocumentsForAgent({
      runId: 'run-doc-ro',
      sourceId: 'acc-webdav',
      providerId: 'webdav',
      folderId: '/',
      items: [items[0]!],
      deps: {
        readBytes: async () => enc(mdText),
        parseDoc: async (fileName, data) => ({
          fileName,
          sections: [{ index: 0, title: '正文', text: new TextDecoder().decode(data), location: 'body' }],
          totalChars: mdText.length,
        }),
      },
    })
    expect(roReport.writable).toBe(false)
    expect(roReport.actions).toHaveLength(0)
    expect(roReport.capabilityNotice).toContain('只读')
    const baiduReport = await analyzeDocumentsForAgent({
      runId: 'run-doc-baidu-preview', sourceId: 'acc-baidu', providerId: 'baidu', folderId: '/',
      items: [items[0]!],
      deps: {
        readBytes: async () => enc(mdText),
        parseDoc: async fileName => ({ fileName, sections: [{ index: 0, title: '正文', text: mdText, location: 'body' }], totalChars: mdText.length }),
      },
    })
    expect(baiduReport.actions).toHaveLength(0)
    expect(baiduReport.displayItems[0]?.allowed).toBe(false)
    expect(baiduReport.displayItems[0]?.blockedReason).toContain('仅预览')
  })

  it('NA-P3.2 reports remote listing hashes as unverified, keeps large-file and empty-directory reporting, and defaults L3 unchecked', () => {
    const items: NormalizedListingItem[] = [
      {
        sourceId: 'acc-115',
        providerId: '115',
        driveId: 'acc-115',
        fileId: 'f-old',
        parentId: '0',
        name: 'Movie.copy.mkv',
        isDir: false,
        size: 3 * 1024 ** 3, // 3 GiB large file + older duplicate
        modified: 1700000000,
        contentHash: 'abc123deadbeef',
        handleId: 'hdl_old',
      },
      {
        sourceId: 'acc-115',
        providerId: '115',
        driveId: 'acc-115',
        fileId: 'f-new',
        parentId: '0',
        name: 'Movie.2026.mkv',
        isDir: false,
        size: 3 * 1024 ** 3,
        modified: 1700009999, // newer -> must be kept!
        contentHash: 'ABC123DEADBEEF',
        handleId: 'hdl_new',
      },
      {
        sourceId: 'acc-115',
        providerId: '115',
        driveId: 'acc-115',
        fileId: 'dir-empty',
        parentId: '0',
        name: 'EmptyFolder',
        isDir: true,
        size: 0,
        modified: 1700000000,
        contentHash: null,
        handleId: 'hdl_empty_dir',
      },
    ]

    expect(supportsRecycleBinTrash('115')).toBe(true)
    expect(supportsRecycleBinTrash('webdav')).toBe(false)

    const hygiene = buildHygieneDiffPlan({
      runId: 'run-hyg-1',
      sourceId: 'acc-115',
      providerId: '115',
      folderId: '0',
      items,
      childCountsByDirId: { 'dir-empty': 0 },
    })

    expect(hygiene.trashSupported).toBe(true)
    expect(hygiene.duplicateGroups).toHaveLength(0)
    expect(hygiene.unverifiedFiles).toHaveLength(2)
    expect(hygiene.duplicateCheckComplete).toBe(false)
    expect(hygiene.summary).toContain('重复检测未完成')
    expect(hygiene.largeFiles).toHaveLength(2)
    expect(hygiene.emptyDirs).toHaveLength(1)

    // Only the confirmed empty dir is actionable; remote cached hashes do not authorize duplicate trash.
    expect(hygiene.actions).toHaveLength(1)
    expect(hygiene.actions.every(a => a.kind === 'trash' && a.permissionLevel === 'L3' && a.selectedByUser === false)).toBe(true)

    // Provider without trash.move capability is blocked cleanly
    const unsupported = buildHygieneDiffPlan({
      runId: 'run-hyg-ro',
      sourceId: 'acc-webdav',
      providerId: 'webdav',
      folderId: '/',
      items,
      childCountsByDirId: { 'dir-empty': 0 },
    })
    expect(unsupported.trashSupported).toBe(false)
    expect(unsupported.actions).toHaveLength(0)
    expect(unsupported.capabilityNotice).toContain('trash.move')
    expect(unsupported.displayItems.every(d => d.allowed === false)).toBe(true)
  })

  it('NA-P3.3 repairs unmatched catalog items via TMDB rename Diff and triggers automatic single-folder catalog rescan after execution', async () => {
    const plan = await buildMediaRepairDiffPlan({
      runId: 'run-repair-1',
      sourceId: 'acc-115',
      deps: {
        getUnmatchedItems: () => [
          {
            id: 'unm-1',
            sourceId: 'acc-115',
            fileId: 'vid-1',
            fileName: 'santi.s01e02.2160p.raw.mkv',
            name: 'santi.s01e02.2160p.raw.mkv',
            type: 'unmatched',
            local: false,
            addedAt: '2026-11-19T00:00:00Z',
            genres: [],
            size: 1_500_000_000,
            folderPath: 'folder-tv',
          },
        ],
        listFolder: async () => ({
          providerId: '115',
          sourceName: '我的 115',
          folderId: 'folder-tv',
          totalEntries: 1,
          childFolderIds: [],
          allNames: ['Fallout.S01E01.mkv'],
          items: [
            {
              sourceId: 'acc-115',
              providerId: '115',
              driveId: 'acc-115',
              fileId: 'vid-1',
              parentId: 'folder-tv',
              name: 'santi.s01e02.2160p.raw.mkv',
              isDir: false,
              size: 1_500_000_000,
              modified: 1700000000,
              contentHash: null,
              handleId: 'hdl_vid_1',
            },
          ],
          handles: [],
        }),
        searchTmdb: async () => [
          { tmdbId: 108545, mediaType: 'tv', title: '三体', year: '2023' },
        ],
      },
    })

    expect(plan.repairedProposals).toHaveLength(1)
    expect(plan.repairedProposals[0]!.proposedName).toBe('三体 (2023) - S01E02.mkv')
    expect(plan.actions).toHaveLength(1)
    const params = JSON.parse(plan.actions[0]!.paramsJson)
    expect(params.rescanScope).toEqual({
      sourceId: 'acc-115',
      folderPath: 'folder-tv',
      local: false,
    })

    // Simulate post-execution hook triggering automatic single-folder rescan
    const scanned: Array<{ sourceId: string; folderPath: string }> = []
    const rescan = await triggerPostExecuteMediaRescan(
      [
        {
          id: 'act-1',
          planId: 'plan-1',
          seq: 1,
          kind: 'rename',
          permissionLevel: 'L2',
          selectedByUser: true,
          sourceHandleId: 'hdl_vid_1',
          targetScopeJson: null,
          paramsJson: plan.actions[0]!.paramsJson,
          inverseOpJson: null,
          idempotencyKey: 'k1',
        },
      ],
      {
        planId: 'plan-1',
        runId: 'run-repair-1',
        runStatus: 'completed',
        receipts: [
          {
            id: 'rcpt-1',
            actionId: 'act-1',
            runId: 'run-repair-1',
            idempotencyKey: 'k1',
            status: 'succeeded',
            preflightSnapshotJson: null,
            verificationJson: null,
            errorMessage: null,
            executedAt: 100,
            settledAt: 120,
          },
        ],
      },
      async (sourceId, folderPath) => {
        scanned.push({ sourceId, folderPath })
      },
    )

    expect(rescan.errors).toHaveLength(0)
    expect(scanned).toEqual([{ sourceId: 'acc-115', folderPath: 'folder-tv' }])
  })

  it('NA-P3.4 plans incremental uploads by skipping remote duplicates and enqueueing only delta paths via transfer_upload_create', async () => {
    const enqueued: Array<{ accountId: string; parent: string; paths: string[]; conflict: string }> = []

    const res = await planAndQueueIncrementalUpload({
      accountId: 'acc-115',
      targetParentId: 'dir-backup',
      conflict: 'ignore',
      localPaths: ['/Users/demo/existing.mkv', '/Users/demo/new_episode.mkv'],
      localSizesByPath: {
        '/Users/demo/existing.mkv': 5000,
        '/Users/demo/new_episode.mkv': 8000,
      },
      deps: {
        listRemote: async () => [
          { id: 'r1', name: 'existing.mkv', isDirectory: false, size: 5000, playable: true },
        ],
        enqueueUpload: async payload => {
          enqueued.push(payload)
          return ['up-delta-1']
        },
      },
    })

    expect(res.skippedExisting.map(x => x.name)).toEqual(['existing.mkv'])
    expect(res.toUpload.map(x => x.name)).toEqual(['new_episode.mkv'])
    expect(res.queuedJobIds).toEqual(['up-delta-1'])
    expect(enqueued).toEqual([
      {
        accountId: 'acc-115',
        parent: 'dir-backup',
        paths: ['/Users/demo/new_episode.mkv'],
        conflict: 'ignore',
      },
    ])

    // Read-only WebDAV upload is rejected cleanly
    await expect(
      planAndQueueIncrementalUpload({
        accountId: 'acc-webdav',
        localPaths: ['/Users/demo/a.txt'],
      }),
    ).rejects.toThrow('不支持原生本地上传')
  })

  it('NA-P3.5 routes per-Recipe BYOK via X-BoxPlayer-Provider-Id without exposing API keys and handles RecipeManagerModal CRUD + diff-only schedule notifications', async () => {
    // 1. Model options never leak apiKey
    const models = await listAvailableByokModels()
    expect(JSON.stringify(models)).not.toContain('sk-secret-fast-never-leak')
    expect(JSON.stringify(models)).not.toContain('sk-ant-secret-never-leak')
    expect(models.some(m => m.id === 'fast-deepseek')).toBe(true)

    // 2. Resolving an override sends X-BoxPlayer-Provider-Id to native gateway with zero plaintext key
    const descriptor = await resolveAgentModelWithOverride('fast-deepseek')
    expect(descriptor.providerOverrideId).toBe('fast-deepseek')
    const turn = await streamAgentGatewayTurn({
      descriptor,
      messages: [{ role: 'user', content: 'ping' }],
      tools: [],
    })
    expect(turn.text).toBe('BYOK_ROUTED_OK')
    expect(mockState.fetchCalls).toHaveLength(1)
    expect(mockState.fetchCalls[0]!.url).toBe('https://boxplayer-ai.local/v1/chat/completions')
    expect(mockState.fetchCalls[0]!.headers['x-boxplayer-provider-id']).toBe('fast-deepseek')
    expect(JSON.stringify(mockState.fetchCalls[0]!)).not.toContain('sk-secret-fast-never-leak')

    // 3. RecipeManagerModal creates custom Recipe + Beijing-time Schedule + triggers diff-only notification
    const store = useAgentStore()
    await store.init()

    const wrapper = mount(RecipeManagerModal)
    await flushPromises()

    await wrapper.get('[data-testid="rm-recipe-title"]').setValue('晚间合同归档')
    await wrapper.get('[data-testid="rm-recipe-slug"]').setValue('night-contracts')
    await wrapper.get('[data-testid="rm-recipe-tier"]').setValue('fast')
    await wrapper.get('[data-testid="rm-recipe-provider"]').setValue('fast-deepseek')
    await wrapper.get('[data-testid="rm-recipe-prompt"]').setValue('整理合同 PDF 生成待审批 Diff')
    await wrapper.get('[data-testid="rm-save-recipe"]').trigger('click')
    await flushPromises()

    const createdRecipe = store.recipes.find(r => r.slug === 'night-contracts')
    expect(createdRecipe?.providerId).toBe('fast-deepseek')

    // Switch to Schedules tab, save Beijing-time slots & trigger manual diff-only check
    await wrapper.get('[data-testid="rm-tab-schedules"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="rm-schedule-recipe"]').setValue(createdRecipe!.id)
    await wrapper.get('[data-testid="rm-schedule-slots"]').setValue('09:00, 21:00')
    await wrapper.get('[data-testid="rm-save-schedule"]').trigger('click')
    await flushPromises()

    expect(store.schedules).toHaveLength(1)
    const schId = store.schedules[0]!.id
    await wrapper.get(`[data-testid="schedule-trigger-${schId}"]`).trigger('click')
    await flushPromises()

    // Schedule notification arrived as pending-approval Diff ONLY, and NEVER executed any write plan!
    expect(store.pendingScheduleAlerts).toHaveLength(1)
    expect(store.pendingScheduleAlerts[0]!.diffOnly).toBe(true)
    expect(mockState.calls.some(c => c.command === 'agent_plan_execute')).toBe(false)
  })

  it('keeps different schedules at the same natural slot, deduplicates redelivery, and dismisses only the exact occurrence', async () => {
    const store = useAgentStore()
    await store.init()
    try {
      const first: AgentScheduleDueEvent = {
        scheduleId: 'schedule-a', recipeId: 'builtin_doc_insight',
        recipeSlug: 'doc-insight', recipeTitle: '文档摘要与智能命名',
        providerId: null, defaultModelTier: 'fast',
        scopeJson: JSON.stringify({ sourceId: 'acc-115', folderId: 'same-folder' }),
        slotKey: '2026-11-20@15:34', triggeredAt: 1795150440000,
        diffOnly: true, manual: false,
      }
      const second = { ...first, scheduleId: 'schedule-b' }
      const next = { ...first, slotKey: '2026-11-21@15:34' }
      for (const event of [first, second, { ...first }, { ...second }, next]) {
        mockState.emitEvent('agent:schedule-due', event)
      }
      await flushPromises()
      expect(store.pendingScheduleAlerts).toEqual([next, second, first])
      expect(mockState.calls.some(c => c.command === 'agent_schedule_trigger_now')).toBe(false)
      expect(mockState.calls.some(c => c.command === 'agent_plan_execute')).toBe(false)

      const workspace = shallowMount(AgentWorkspace)
      try {
        await flushPromises()
        const rows = workspace.findAll('.na-schedule-alert-row')
        expect(rows).toHaveLength(3)
        await rows[2]!.findAll('button')[1]!.trigger('click')
        expect(store.pendingScheduleAlerts).toEqual([next, second])
        expect(workspace.findAll('.na-schedule-alert-row')).toHaveLength(2)
      } finally {
        workspace.unmount()
      }
      store.dismissScheduleAlert('missing-schedule', second.slotKey)
      expect(store.pendingScheduleAlerts).toEqual([next, second])
      store.dismissScheduleAlert(second.scheduleId, second.slotKey)
      expect(store.pendingScheduleAlerts).toEqual([next])
    } finally {
      store.dispose()
    }
  })

  it('opening a scheduled Diff preserves another schedule at the same slot even when planning fails', async () => {
    const store = useAgentStore()
    await store.init()
    try {
      const first: AgentScheduleDueEvent = {
        scheduleId: 'schedule-a', recipeId: 'missing-recipe',
        recipeSlug: 'removed', recipeTitle: '已移除配方',
        providerId: null, defaultModelTier: 'fast', scopeJson: '{}',
        slotKey: '2026-11-20@15:34', triggeredAt: 1795150440000,
        diffOnly: true, manual: false,
      }
      const second = { ...first, scheduleId: 'schedule-b' }
      mockState.emitEvent('agent:schedule-due', first)
      mockState.emitEvent('agent:schedule-due', second)
      await flushPromises()
      await expect(store.openScheduleDueDiff(first)).rejects.toThrow('关联 Recipe 已不存在')
      expect(store.pendingScheduleAlerts).toEqual([second])
      expect(store.openWorkspaceSignal).toMatchObject({ seq: 1, tab: 'staging' })
      expect(mockState.calls.some(c => c.command === 'agent_plan_execute')).toBe(false)
    } finally {
      store.dispose()
    }
  })


  it('custom Recipe and natural due click carry whitelist, bound cloud scope and BYOK into the real planner; due alone starts nothing', async () => {
    const store = useAgentStore()
    await store.init()
    const session = { id: 'qa-session', title: 'QA', preferredMode: 'workspace', boundContextJson: null, contextLocked: false, createdAt: 1, updatedAt: 1, archivedAt: null }
    store.sessions = [session]
    store.activeSessionId = session.id
    const detail = { session, messages: [], runs: [], handles: [], plans: [], actions: [], receipts: [] }
    const previousNative = vi.mocked(nativeCall).getMockImplementation()!
    vi.mocked(nativeCall).mockImplementation((async (command: string, args?: any) => {
      if (command === 'agent_session_list') return [session]
      if (command === 'agent_recipe_list') return [...store.recipes]
      if (command === 'agent_session_detail') return detail
      if (command === 'agent_wrap_untrusted') return `<tool-result trust="untrusted">${args.payload}</tool-result>`
      if (command === 'agent_run_append_message') return { id: 'qa-message' }
      if (command === 'agent_run_begin') return { id: 'qa-run' }
      return previousNative(command, args)
    }) as typeof nativeCall)
    const stream = vi.spyOn(plannerModels, 'streamAgentGatewayTurn')
    const execute = vi.spyOn(plannerTools, 'executeAgentTool')
    execute.mockResolvedValue({ summary: 'QA listing', wrappedPayload: '<tool-result trust="untrusted">QA listing</tool-result>' })
    const turns: Array<{ tools: string[]; messages: string; provider: unknown }> = []
    let count = 0
    stream.mockImplementation(async input => {
      turns.push({ tools: input.tools.map(t => t.name), messages: JSON.stringify(input.messages), provider: input.descriptor.providerOverrideId })
      return { modelId: 'deepseek-chat', text: '', toolCalls: count++ % 2 === 0
        ? [{ id: 'forged', name: 'scout_create_run', argumentsJson: '{}' }, { id: 'read', name: 'source_list_directory', argumentsJson: '{}' }]
        : [] }
    })
    const custom = { ...mockState.recipes[0]!, id: 'qa-custom', slug: 'qa-custom', title: 'QA custom', isBuiltin: false,
      schemaJson: JSON.stringify({ prompt: '仅生成待审批计划' }), providerId: 'fast-deepseek',
      allowedToolsJson: '["source_list_directory","scout_create_run"]' }
    store.recipes = [custom]
    try {
      await store.runRecipeRecord(custom)
      expect(turns[0]!.tools).toEqual(['source_list_directory'])
      expect(turns[0]!.provider).toBe('fast-deepseek')
      expect(execute.mock.calls.map(call => call[0])).toEqual(['source_list_directory'])
      turns.length = 0
      execute.mockClear()
      const due: AgentScheduleDueEvent = { scheduleId: 'qa-timer', recipeId: custom.id, recipeSlug: custom.slug, recipeTitle: custom.title,
        providerId: custom.providerId, defaultModelTier: 'fast', scopeJson: JSON.stringify({ sourceId: 'qa-quark', folderId: 'qa-cloud-dir', folderName: 'QuarkQA' }),
        slotKey: '2026-11-21@00:15+08:00', triggeredAt: 1795191300000, diffOnly: true, manual: false }
      mockState.emitEvent('agent:schedule-due', due)
      await flushPromises()
      expect(store.pendingScheduleAlerts).toContainEqual(due)
      expect(stream).toHaveBeenCalledTimes(2) // Manual custom Recipe only; natural due did not start a model.
      expect(execute).not.toHaveBeenCalled()
      await store.openScheduleDueDiff(due)
      expect(turns[0]!.tools).toEqual(['source_list_directory'])
      expect(turns[0]!.provider).toBe('fast-deepseek')
      expect(turns[0]!.messages).toContain('qa-cloud-dir')
      expect(execute).toHaveBeenCalledExactlyOnceWith('source_list_directory', {}, expect.objectContaining({ contextSnapshot: expect.objectContaining({ sourceId: 'qa-quark', folderId: 'qa-cloud-dir' }) }))
      expect(store.pendingScheduleAlerts).not.toContainEqual(due)
      expect(mockState.calls.some(c => c.command === 'agent_plan_execute')).toBe(false)

      // Even a builtin with direct upload authority cannot execute from a scheduled Diff notification.
      execute.mockClear()
      const upload = { ...custom, id: 'qa-builtin-upload', isBuiltin: true, allowedToolsJson: '["transfer_plan_upload"]', schemaJson: JSON.stringify({ directAction: 'plan_upload' }) }
      store.recipes = [upload]
      await store.openScheduleDueDiff({ ...due, recipeId: upload.id })
      expect(execute).not.toHaveBeenCalled()
      expect(turns).toHaveLength(2)
      // Missing Recipe cannot fall back to a broader tool set than its removed whitelist.
      await expect(store.openScheduleDueDiff({ ...due, recipeId: 'deleted-recipe' })).rejects.toThrow('关联 Recipe 已不存在')
      expect(turns).toHaveLength(2)
      expect(execute).not.toHaveBeenCalled()
    } finally {
      stream.mockRestore()
      execute.mockRestore()
      vi.mocked(nativeCall).mockImplementation(previousNative)
      store.dispose()
    }
  })

})
