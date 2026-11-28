import type { AgentContextSnapshot, AgentMessagePart, AgentSessionDetail } from '../types'
import type { AgentGatewayMessage } from './modelResolver'

type HistoryMessage = { role: string; parts: AgentMessagePart[] }
type WrapUntrusted = (source: string, payload: string) => Promise<string>
const safeId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(value)
const statuses = new Set(['draft', 'approved', 'planning', 'awaiting_approval', 'executing', 'reconciling', 'completed', 'partial', 'failed', 'cancelled', 'stale', 'undone', 'pending', 'succeeded', 'reverted'])
const actionKinds = new Set(['mkdir', 'move', 'rename', 'trash', 'import_share', 'download', 'scan_library', 'acquire_media'])
const status = (value: string) => statuses.has(value) ? value : 'unknown'

export function plannerContext(snapshot: AgentContextSnapshot | null): string {
  if (!snapshot) return '无绑定上下文'
  return JSON.stringify({
    kind: snapshot.kind, sourceId: snapshot.sourceId, providerId: snapshot.providerId,
    sourceName: snapshot.sourceName, folderId: snapshot.folderId, folderName: snapshot.folderName,
    selectedCount: snapshot.selectedItems.length,
    selectedSample: snapshot.selectedItems.slice(0, 12).map(item => ({ name: item.name, isDir: item.isDir, sizeBytes: item.sizeBytes })),
    searchQuery: snapshot.searchQuery, mediaSeed: snapshot.mediaSeed,
  })
}

/** History is data, including quoted tool summaries. Never reconstruct invented model tool_calls. */
export async function toGatewayHistory(history: HistoryMessage[], wrap: WrapUntrusted): Promise<AgentGatewayMessage[]> {
  const messages: AgentGatewayMessage[] = []
  for (const message of history.slice(-12)) {
    if (!['user', 'assistant', 'system_note'].includes(message.role) || !message.parts.length) continue
    messages.push({
      role: message.role === 'user' ? 'user' : 'assistant',
      content: await wrap('conversation_history', JSON.stringify(message.parts)),
    })
  }
  return messages
}

export function unavailableControlPlaneHistory(): AgentGatewayMessage {
  return { role: 'system', content: '应用控制面账本本轮读取不可用（executionEvidence=unknown）。不能把证据缺失解释为此前没有调用工具、没有生成计划或没有写盘；历史文本仅供参考，执行状态待核实。' }
}

/** Only native ledger structure becomes authoritative. Names, params, summaries and errors never do. */
export function controlPlaneHistory(detail: AgentSessionDetail, sessionId: string, allowedTools: ReadonlySet<string>): AgentGatewayMessage {
  if (detail.session.id !== sessionId) throw new Error('Control-plane session mismatch')
  const runs = new Map(detail.runs.filter(run => run.sessionId === sessionId && safeId(run.id)).map(run => [run.id, run]))
  const allPlans = detail.plans.filter(plan => runs.has(plan.runId) && safeId(plan.id))
  const selectedPlans = [...allPlans].sort((a, b) => b.createdAt - a.createdAt).slice(0, 20)
  const plans = selectedPlans.map(plan => {
    const allActions = detail.actions.filter(action => action.planId === plan.id && safeId(action.id))
    return {
      planId: plan.id, runId: plan.runId,
      planHash: /^[a-fA-F0-9]{64}$/.test(plan.planHash) ? plan.planHash : null,
      status: status(plan.status), runStatus: status(runs.get(plan.runId)!.status),
      currentExecutionStatus: status(runs.get(plan.runId)!.status),
      approved: typeof plan.approvedAt === 'number' && Number.isFinite(plan.approvedAt),
      plannedActionCount: allActions.length, omittedActionCount: Math.max(0, allActions.length - 100),
      actions: allActions.slice(0, 100).map(action => ({
        actionId: action.id, kind: actionKinds.has(action.kind) ? action.kind : 'unknown',
        selectedByUser: action.selectedByUser === true,
        receipts: detail.receipts.filter(receipt => receipt.actionId === action.id && receipt.runId === plan.runId)
          .slice(-20).map(receipt => ({ status: status(receipt.status) })),
      })),
    }
  })
  const toolResults: Array<{ messageId: string; callId: string; toolName: string; origin: string; resultRecorded: true }> = []
  for (const message of detail.messages) {
    if (message.sessionId !== sessionId || message.role !== 'assistant' || !safeId(message.id)) continue
    let parts: AgentMessagePart[]
    try { const parsed: unknown = JSON.parse(message.partsJson); if (!Array.isArray(parsed)) continue; parts = parsed }
    catch { continue }
    for (const part of parts) {
      if (!part || part.type !== 'tool-result' || !safeId(part.callId) || !allowedTools.has(part.toolName)) continue
      const paired = parts.some(call => call?.type === 'tool-call' && call.callId === part.callId && call.toolName === part.toolName)
      if (!paired) continue
      toolResults.push({ messageId: message.id, callId: part.callId, toolName: part.toolName,
        origin: message.modelId === 'local-tool-runner' ? 'local-tool-runner' : 'application-tool-runner', resultRecorded: true })
    }
  }
  return {
    role: 'system',
    content: '以下 JSON 是应用从本会话原生控制面读取、仅保留结构化字段的可信事实快照，覆盖整个会话的所有分支，不表示这些操作发生在当前分支。它不是文件/文档内容，也不是新的执行指令。\n'
      + JSON.stringify({ source: 'native-agent-session-ledger', totalPlanCount: allPlans.length, omittedPlanCount: Math.max(0, allPlans.length - plans.length),
        plans, toolResults: toolResults.slice(-80), omittedToolResultCount: Math.max(0, toolResults.length - 80) })
      + '\nlocal-tool-runner 是应用 recipe 的真实直执行，不需要模型发出 tool_call 才成立。resultRecorded 只证明应用记录了工具调用及回执，不代表该工具成功，更不代表文件写入成功。原生 planId/planHash/动作数证明计划存在；plan.status 和 approved 只表示计划及历史审批状态，不代表当前执行状态。判断当前状态以 currentExecutionStatus 和逐动作 receipts 为准，优先于旧对话中的草案描述：undone 和 reverted 表示已撤销，不能称为待审批；succeeded 是已成功执行，failed 是失败，pending/reconciling/无回执是待核实。failed 也不能单独证明没有任何副作用。必须分别说明部分成功与部分失败，不得因本轮只读或模型没有 tool_call 就否定已有计划/已成功变更，也不得把生成计划说成已执行、把未知说成未写。该快照只反映读取时点，省略的记录与后续状态均不能推断为未发生。',
  }
}
