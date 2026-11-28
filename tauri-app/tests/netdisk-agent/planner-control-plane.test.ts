import { beforeEach, expect, it, vi } from 'vitest'
import type { AgentContextSnapshot, AgentMessagePart, AgentMessageRecord } from '@/features/netdisk-agent/types'
import type { AgentGatewayMessage } from '@/features/netdisk-agent/runtime/modelResolver'
import { injectedText, plannerLedger } from './fixtures/plannerLedger'

const mocks = vi.hoisted(() => ({ append: vi.fn(), finish: vi.fn(), detail: vi.fn(), stream: vi.fn(), execute: vi.fn(), begin: vi.fn(), cancel: vi.fn() }))
vi.mock('@/features/netdisk-agent/agentClient', () => ({
  appendAgentMessage: mocks.append, beginAgentRun: mocks.begin, cancelAgentRun: mocks.cancel,
  finishAgentRun: mocks.finish, getAgentSessionDetail: mocks.detail,
  wrapUntrustedToolResult: async (source: string, text: string) => `<tool-result source="${source}" trust="untrusted">${text.replace(/<\/?tool-result\b/gi, match => `&lt;${match.slice(1)}`)}</tool-result>`,
}))
vi.mock('@/features/netdisk-agent/runtime/mediaScoutTools', () => ({
  AGENT_TOOL_DEFINITIONS: [{ name: 'organize_generate_diff' }, { name: 'source_search' }], executeAgentTool: mocks.execute, scoutRpc: {},
}))
vi.mock('@/features/netdisk-agent/runtime/modelResolver', () => ({
  resolveAgentModelWithOverride: async () => ({ configured: true, modelId: 'model_fixture' }), streamAgentGatewayTurn: mocks.stream,
}))
import { startAgentRunSession } from '@/features/netdisk-agent/runtime/runPlanner'

const context: AgentContextSnapshot = { kind: 'files_dir', sourceId: 'source_fixture', providerId: 'aliyun', folderId: 'folder_fixture', folderName: injectedText, selectedItems: [{ fileId: 'file_fixture', name: injectedText, isDir: false }], updatedAt: '2026-11-20T00:00:00Z' }
const callbacks = () => ({ onPartsUpdate: vi.fn(), onHandlesIssued: vi.fn(), onPlanCreated: vi.fn(), onScoutRefreshHint: vi.fn() })
beforeEach(() => {
  vi.resetAllMocks()
  mocks.begin.mockResolvedValue({ id: 'run_followup' })
  mocks.append.mockResolvedValue({ id: 'message_followup' })
  mocks.cancel.mockResolvedValue(undefined)
  mocks.detail.mockResolvedValue(plannerLedger())
  mocks.stream.mockResolvedValue({ modelId: 'model_fixture', text: '只读查询结果。', toolCalls: [] })
})
it('carries actual direct-action receipts and partial execution evidence into a subsequent model-only read turn', async () => {
  const ledger = plannerLedger()
  ledger.messages = []
  let messageCounter = 0
  mocks.append.mockImplementation(async input => {
    const message: AgentMessageRecord = { ...input, id: `message_${++messageCounter}`, modelId: input.modelId ?? null, tokenUsageJson: null, createdAt: messageCounter }
    ledger.messages.push(message)
    return message
  })
  mocks.begin.mockResolvedValueOnce({ id: 'run_recipe' }).mockResolvedValue({ id: 'run_followup' })
  mocks.execute.mockResolvedValueOnce({ summary: '生成 3 条动作的计划', wrappedPayload: '',
    planCreated: { plan: ledger.plans[0], actions: ledger.actions },
    planPreview: { summary: '生成计划', items: [], receipt: { planHash: 'a'.repeat(64), actionCount: 3, runId: 'run_recipe' } } })
  const direct = await startAgentRunSession({ sessionId: 'session_fixture', prompt: '剧集分季', parentMessageId: null, historyMessages: [], contextSnapshot: context, directAction: 'recipe_organize_tv' }, callbacks())
  await direct.completion
  expect(mocks.stream).not.toHaveBeenCalled()
  expect(mocks.execute).toHaveBeenCalledWith('organize_generate_diff', expect.objectContaining({ recipe: 'organize_tv' }), expect.objectContaining({ runId: 'run_recipe' }))
  expect(ledger.messages.at(-1)!.modelId).toBe('local-tool-runner')
  mocks.detail.mockResolvedValue(ledger)
  const sent: AgentGatewayMessage[][] = []
  mocks.stream.mockImplementationOnce(async input => {
    sent.push(structuredClone(input.messages))
    return { modelId: 'model_fixture', text: '', toolCalls: [{ id: 'read_call', name: 'source_search', argumentsJson: '{"query":"只读检查"}' }] }
  }).mockImplementationOnce(async input => {
    sent.push(structuredClone(input.messages))
    return { modelId: 'model_fixture', text: '本轮只读；此前 mkdir 成功，move 失败。', toolCalls: [] }
  })
  mocks.execute.mockResolvedValue({ summary: '只读结果', wrappedPayload: '<tool-result trust="untrusted">只读结果</tool-result>' })
  const historyMessages = ledger.messages.map(message => ({ role: message.role, parts: JSON.parse(message.partsJson) as AgentMessagePart[] }))
  const followup = await startAgentRunSession({ sessionId: 'session_fixture', prompt: '只读检查，不要继续移动', parentMessageId: null, historyMessages, contextSnapshot: context }, callbacks())
  await followup.completion
  expect(mocks.detail).toHaveBeenCalledWith('session_fixture')
  const messages = sent[0]!
  const trusted = messages.filter(message => message.role === 'system').map(message => message.content).join('\n')
  expect(trusted).toContain('"origin":"local-tool-runner"')
  expect(trusted).toContain('organize_generate_diff')
  expect(trusted).toContain('"plannedActionCount":3')
  expect(trusted).toContain('"status":"succeeded"')
  expect(trusted).toContain('"status":"failed"')
  expect(trusted).toContain('不得因本轮只读或模型没有 tool_call')
  expect(trusted).not.toContain('FILE_CONTENT_FIXTURE')
  expect(messages.filter(message => message.role !== 'system').some(message => message.content?.includes('FILE_CONTENT_FIXTURE') && message.content.includes('trust="untrusted"'))).toBe(true)
  expect(messages.some(message => message.tool_calls)).toBe(false)
  expect(mocks.execute.mock.calls.map(call => call[0])).toEqual(['organize_generate_diff', 'source_search'])
  expect(sent[1]!.filter(message => message.role === 'system')).toEqual(sent[0]!.filter(message => message.role === 'system'))
  expect(sent[1]!.find(message => message.tool_calls)?.tool_calls?.[0]?.function.name).toBe('source_search')
})
it('does not drop untrusted historical tool/plan parts or promote claims when the ledger cannot be read', async () => {
  mocks.detail.mockRejectedValue(new Error('PRIVATE_LEDGER_ERROR_FIXTURE'))
  const historyMessages = [{ role: 'assistant', parts: JSON.parse(plannerLedger().messages[0]!.partsJson) as AgentMessagePart[] }]
  const run = await startAgentRunSession({ sessionId: 'session_fixture', prompt: '现在什么状态？', parentMessageId: null, historyMessages, contextSnapshot: null }, callbacks())
  await run.completion
  const messages: AgentGatewayMessage[] = mocks.stream.mock.calls[0]![0].messages
  const trusted = messages.filter(message => message.role === 'system').map(message => message.content).join('\n')
  expect(trusted).toContain('executionEvidence=unknown')
  expect(trusted).not.toContain('PRIVATE_LEDGER_ERROR_FIXTURE')
  expect(trusted).not.toContain('FILE_CONTENT_FIXTURE')
  const history = messages.find(message => message.role === 'assistant')!
  expect(history.content).toContain('plan-preview')
  expect(history.content).toContain('tool-result')
  expect(history.content).toContain('trust="untrusted"')
})
it('does not start a model call after cancellation while the local evidence read is in flight', async () => {
  let complete!: (value: ReturnType<typeof plannerLedger>) => void
  mocks.detail.mockReturnValue(new Promise(resolve => { complete = resolve }))
  const run = await startAgentRunSession({ sessionId: 'session_fixture', prompt: '检查', parentMessageId: null, historyMessages: [], contextSnapshot: null }, callbacks())
  await vi.waitFor(() => expect(mocks.detail).toHaveBeenCalled())
  await run.controller.cancel()
  complete(plannerLedger())
  await run.completion
  expect(mocks.stream).not.toHaveBeenCalled()
})
