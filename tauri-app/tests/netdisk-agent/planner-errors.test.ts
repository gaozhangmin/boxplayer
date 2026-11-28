import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessagePart } from '@/features/netdisk-agent/types'

const mocks = vi.hoisted(() => ({ append: vi.fn(), finish: vi.fn(), wrap: vi.fn(), stream: vi.fn(), execute: vi.fn() }))
// Use the production asAppError; serialized native errors are plain objects.
vi.mock('@/features/netdisk-agent/agentClient', () => ({
  appendAgentMessage: mocks.append,
  beginAgentRun: vi.fn(async () => ({ id: 'run-fixture' })),
  cancelAgentRun: vi.fn(), finishAgentRun: mocks.finish, wrapUntrustedToolResult: mocks.wrap,
}))
vi.mock('@/features/netdisk-agent/runtime/mediaScoutTools', () => ({ AGENT_TOOL_DEFINITIONS: [], executeAgentTool: mocks.execute, scoutRpc: {} }))
vi.mock('@/features/netdisk-agent/runtime/modelResolver', () => ({
  resolveAgentModelWithOverride: vi.fn(async () => ({ configured: true, modelId: 'deepseek-chat' })),
  streamAgentGatewayTurn: mocks.stream,
}))
import { startAgentRunSession } from '@/features/netdisk-agent/runtime/runPlanner'

const nativeError = { code: 'UPLOAD_SOURCE', message: '不能上传符号链接', retryable: false }
const failures = [
  { label: 'serialized native AppError', error: nativeError, message: nativeError.message },
  { label: 'private diagnostic fields', error: { ...nativeError, body: 'PRIVATE_BODY_FIXTURE', credentials: 'PRIVATE_TOKEN_FIXTURE' }, message: nativeError.message },
  { label: 'JavaScript Error', error: new Error('上传队列不可用'), message: '上传队列不可用' },
  { label: 'string rejection', error: '上传已拒绝', message: '上传已拒绝' },
]
async function runPlanner() {
  const updates: AgentMessagePart[][] = []
  const run = await startAgentRunSession({
    sessionId: 'session-fixture', prompt: '上传选中的文件夹', parentMessageId: null, contextSnapshot: null, historyMessages: [],
  }, {
    onPartsUpdate: (_id, parts) => updates.push(parts), onHandlesIssued: vi.fn(), onScoutRefreshHint: vi.fn(),
  })
  await run.completion
  return updates.at(-1) || []
}
function expectNoPrivateData(parts: AgentMessagePart[]) {
  const output = JSON.stringify({ parts, persisted: mocks.append.mock.calls, finished: mocks.finish.mock.calls, wrapped: mocks.wrap.mock.calls })
  for (const forbidden of ['[object Object]', 'PRIVATE_BODY_FIXTURE', 'PRIVATE_TOKEN_FIXTURE', 'retryable']) expect(output).not.toContain(forbidden)
}
describe('planner native error normalization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.stream.mockReset()
    mocks.execute.mockReset()
    mocks.append.mockResolvedValue({ id: 'message-fixture' })
    mocks.finish.mockResolvedValue(undefined)
    mocks.wrap.mockImplementation(async (source, payload) => `<tool-result source="${source}" trust="untrusted">${payload}</tool-result>`)
  })
  it.each(failures)('shows only the safe message and feeds it back to the model: $label', async ({ error, message }) => {
    const call = { id: 'upload-call', name: 'transfer_plan_upload', argumentsJson: '{"accountId":"account-fixture","pickKind":"folders"}' }
    mocks.stream.mockResolvedValueOnce({ modelId: 'deepseek-chat', text: '', toolCalls: [call] })
      .mockResolvedValueOnce({ modelId: 'deepseek-chat', text: '上传失败，请检查来源。', toolCalls: [] })
    mocks.execute.mockRejectedValueOnce(error)
    const parts = await runPlanner()
    expect(mocks.execute).toHaveBeenCalledWith(call.name, { accountId: 'account-fixture', pickKind: 'folders' }, expect.objectContaining({ runId: 'run-fixture' }))
    expect(parts).toContainEqual(expect.objectContaining({ type: 'tool-result', summary: `工具执行失败：${message}` }))
    expect(mocks.wrap).toHaveBeenCalledWith('tool_error:transfer_plan_upload', JSON.stringify({ error: message }))
    const toolMessage = mocks.stream.mock.calls[1]![0].messages.find((item: { role: string }) => item.role === 'tool')
    expect(toolMessage.content).toContain(JSON.stringify({ error: message }))
    expect(mocks.finish).toHaveBeenCalledWith({ runId: 'run-fixture', status: 'completed' })
    expectNoPrivateData(parts)
  })
  it.each(failures)('persists the safe message and fails the run on outer errors: $label', async ({ error, message }) => {
    mocks.stream.mockRejectedValueOnce(error)
    const parts = await runPlanner()
    expect(parts).toContainEqual({ type: 'error', message })
    expect(mocks.append).toHaveBeenLastCalledWith(expect.objectContaining({ role: 'assistant', partsJson: JSON.stringify(parts) }))
    expect(mocks.finish).toHaveBeenCalledWith({ runId: 'run-fixture', status: 'failed', errorCode: 'RUN_FAILED', errorMessage: message })
    expectNoPrivateData(parts)
  })
  it('keeps outer cancellation out of displayed and persisted errors', async () => {
    mocks.stream.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
    const parts = await runPlanner()
    expect(parts.some(part => part.type === 'error')).toBe(false)
    expect(mocks.finish).toHaveBeenCalledWith({ runId: 'run-fixture', status: 'cancelled' })
    expect(mocks.append).toHaveBeenCalledTimes(1)
  })
  it('reports unfinished work explicitly when the bounded tool loop is exhausted', async () => {
    mocks.stream.mockResolvedValue({ modelId: 'deepseek-chat', text: '', toolCalls: [{ id: 'read-call', name: 'get_active_context', argumentsJson: '{}' }] })
    mocks.execute.mockResolvedValue({ summary: '只读结果', wrappedPayload: '<tool-result trust="untrusted">fixture</tool-result>' })
    const parts = await runPlanner()
    expect(mocks.stream).toHaveBeenCalledTimes(6)
    expect(mocks.execute).toHaveBeenCalledTimes(6)
    expect(parts).toContainEqual(expect.objectContaining({ type: 'text', text: expect.stringContaining('尚未完成') }))
    expect(mocks.append).toHaveBeenLastCalledWith(expect.objectContaining({ partsJson: JSON.stringify(parts) }))
  })
})
