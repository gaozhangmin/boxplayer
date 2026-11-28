import { beforeEach, expect, it, vi } from 'vitest'
import type { StartAgentRunInput } from '@/features/netdisk-agent/runtime/runPlanner'

const mocks = vi.hoisted(() => ({ append: vi.fn(), finish: vi.fn(), stream: vi.fn(), execute: vi.fn(), patrol: vi.fn() }))
vi.mock('@/features/netdisk-agent/agentClient', () => ({
  appendAgentMessage: mocks.append, beginAgentRun: async () => ({ id: 'qa-run' }),
  cancelAgentRun: vi.fn(), finishAgentRun: mocks.finish, getAgentSessionDetail: async () => { throw new Error('unavailable') },
  wrapUntrustedToolResult: async (_source: string, text: string) => `<tool-result trust="untrusted">${text}</tool-result>`,
}))
vi.mock('@/features/netdisk-agent/runtime/mediaScoutTools', () => ({
  AGENT_TOOL_DEFINITIONS: [
    'source_list_directory', 'organize_generate_diff', 'doc_insight_analyze', 'transfer_queue_downloads',
    'transfer_plan_upload', 'transfer_create_relay', 'scout_create_run', 'scout_submit_replace_request', 'scout_clean_staging',
  ].map(name => ({ name })),
  executeAgentTool: mocks.execute, scoutRpc: { patrol: mocks.patrol },
}))
vi.mock('@/features/netdisk-agent/runtime/modelResolver', () => ({
  resolveAgentModelWithOverride: async () => ({ configured: true, modelId: 'fixture-model' }),
  streamAgentGatewayTurn: mocks.stream,
}))
import { startAgentRunSession } from '@/features/netdisk-agent/runtime/runPlanner'

const context = { kind: 'files_dir' as const, sourceId: 'qa-quark', providerId: 'quark', folderId: 'qa-dir', folderName: 'QuarkQA', selectedItems: [], updatedAt: '2026-11-21T00:00:00Z' }
async function run(input: Partial<StartAgentRunInput> = {}) {
  const result = await startAgentRunSession({
    sessionId: 'qa-session', prompt: '生成待审批计划', parentMessageId: null,
    historyMessages: [], contextSnapshot: context, ...input,
  }, { onPartsUpdate: vi.fn(), onHandlesIssued: vi.fn(), onScoutRefreshHint: vi.fn() })
  await result.completion
}
function forgedCalls(names: string[]) {
  mocks.stream.mockResolvedValueOnce({ modelId: 'fixture-model', text: '', toolCalls: names.map((name, i) => ({ id: `call-${i}`, name, argumentsJson: '{}' })) })
}
const offeredNames = () => mocks.stream.mock.calls[0]![0].tools.map((tool: { name: string }) => tool.name)
beforeEach(() => {
  vi.resetAllMocks()
  mocks.append.mockResolvedValue({ id: 'qa-message' })
  mocks.finish.mockResolvedValue(undefined)
  mocks.stream.mockResolvedValue({ modelId: 'fixture-model', text: '完成检查', toolCalls: [] })
  mocks.execute.mockResolvedValue({ summary: '真实工具fixture结果', wrappedPayload: '<tool-result trust="untrusted">fixture</tool-result>' })
})

it('offers only the explicit Recipe whitelist and rejects a forged unlisted tool before dispatch while allowing the listed tool', async () => {
  forgedCalls(['scout_create_run', 'source_list_directory', 'invented_tool'])
  await run({ recipeId: 'qa-custom', allowedToolsJson: '["source_list_directory"]' })
  expect(offeredNames()).toEqual(['source_list_directory'])
  expect(mocks.execute.mock.calls.map(call => call[0])).toEqual(['source_list_directory'])
  const persisted = JSON.stringify(mocks.append.mock.calls)
  expect(persisted).toContain('RECIPE_TOOL_NOT_ALLOWED')
  expect(persisted).toContain('scout_create_run')
  expect(persisted).toContain('invented_tool')
  const feedback = mocks.stream.mock.calls[1]![0].messages.filter((message: { role: string }) => message.role === 'tool')
  expect(feedback.filter((message: { content: string }) => message.content.includes('RECIPE_TOOL_NOT_ALLOWED'))).toHaveLength(2)
})
it('intersects even an explicit broad whitelist with plan-only tools and rejects every immediate side-effect tool', async () => {
  const denied = ['transfer_queue_downloads', 'transfer_plan_upload', 'transfer_create_relay', 'scout_create_run', 'scout_submit_replace_request', 'scout_clean_staging']
  forgedCalls([...denied, 'organize_generate_diff'])
  await run({ recipeId: 'qa-scheduled', planOnly: true, allowedToolsJson: JSON.stringify([...denied, 'organize_generate_diff']) })
  expect(offeredNames()).toEqual(['organize_generate_diff'])
  expect(mocks.execute.mock.calls.map(call => call[0])).toEqual(['organize_generate_diff'])
  expect(JSON.stringify(mocks.append.mock.calls).match(/RECIPE_TOOL_NOT_ALLOWED/g)).toHaveLength(denied.length)
})
it('treats an explicit empty list as no authority rather than a legacy full-access fallback', async () => {
  forgedCalls(['source_list_directory'])
  await run({ recipeId: 'qa-empty', allowedToolsJson: '[]' })
  expect(offeredNames()).toEqual([])
  expect(mocks.execute).not.toHaveBeenCalled()
})
it.each(['{', '{}', 'null', '[1]', '[""]'])('rejects malformed Recipe whitelist %s before any model or direct tool invocation', async allowedToolsJson => {
  await run({ recipeId: 'qa-invalid', allowedToolsJson, directAction: 'doc_insight' })
  expect(mocks.stream).not.toHaveBeenCalled()
  expect(mocks.execute).not.toHaveBeenCalled()
  expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', errorMessage: expect.stringContaining('白名单') }))
})
it.each([undefined, null, '', '  '])('uses a safe fallback for legacy Recipe with missing whitelist %s', async allowedToolsJson => {
  forgedCalls(['transfer_plan_upload', 'doc_insight_analyze'])
  await run({ recipeId: 'qa-legacy', allowedToolsJson })
  expect(offeredNames()).toEqual(['source_list_directory', 'organize_generate_diff', 'doc_insight_analyze'])
  expect(mocks.execute.mock.calls.map(call => call[0])).toEqual(['doc_insight_analyze'])
})
it('keeps non-Recipe ordinary conversation tool access and manual explicit builtin upload compatible', async () => {
  await run()
  expect(offeredNames()).toContain('transfer_plan_upload')
  mocks.stream.mockClear()
  await run({ recipeId: 'builtin_incremental_upload', allowedToolsJson: '["transfer_plan_upload"]', directAction: 'plan_upload' })
  expect(mocks.stream).not.toHaveBeenCalled()
  expect(mocks.execute).toHaveBeenCalledWith('transfer_plan_upload', expect.anything(), expect.anything())
})
it.each(['plan_upload', 'clean_staging', 'patrol'] as const)('cannot bypass plan-only via directAction %s', async directAction => {
  await run({ recipeId: 'qa-direct', directAction, allowedToolsJson: '["transfer_plan_upload","scout_clean_staging","scout_patrol"]', planOnly: true })
  expect(mocks.execute).not.toHaveBeenCalled()
  expect(mocks.patrol).not.toHaveBeenCalled()
  expect(mocks.stream).not.toHaveBeenCalled()
  expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', errorMessage: expect.stringContaining('RECIPE_TOOL_NOT_ALLOWED') }))
})
it('honors explicit whitelist for deterministic safe tools too', async () => {
  await run({ recipeId: 'qa-direct-empty', directAction: 'doc_insight', allowedToolsJson: '[]' })
  expect(mocks.execute).not.toHaveBeenCalled()
  expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
  await run({ recipeId: 'qa-direct-doc', directAction: 'doc_insight', allowedToolsJson: '["doc_insight_analyze"]', planOnly: true })
  expect(mocks.execute.mock.calls.map(call => call[0])).toEqual(['doc_insight_analyze'])
})
