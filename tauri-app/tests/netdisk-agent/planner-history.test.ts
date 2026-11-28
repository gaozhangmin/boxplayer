import { expect, it } from 'vitest'
import { wrapUntrustedToolResult } from '@/features/netdisk-agent/agentClient'
import { controlPlaneHistory, toGatewayHistory, unavailableControlPlaneHistory } from '@/features/netdisk-agent/runtime/plannerHistory'
import type { AgentMessagePart } from '@/features/netdisk-agent/types'
import { injectedText, plannerLedger } from './fixtures/plannerLedger'

const tools = new Set(['organize_generate_diff'])
it('retains authoritative direct-tool and partial execution facts without requiring model tool_calls', () => {
  const message = controlPlaneHistory(plannerLedger(), 'session_fixture', tools)
  expect(message.role).toBe('system')
  expect(message.tool_calls).toBeUndefined()
  const evidence = JSON.parse(message.content!.split('\n')[1]!)
  expect(evidence.toolResults).toEqual([{ messageId: 'message_recipe', callId: 'direct_organize', toolName: 'organize_generate_diff', origin: 'local-tool-runner', resultRecorded: true }])
  expect(evidence.plans[0]).toMatchObject({ planId: 'plan_fixture', runId: 'run_recipe', planHash: 'a'.repeat(64), plannedActionCount: 3, status: 'approved', runStatus: 'partial' })
  expect(evidence.plans[0].actions).toEqual([
    { actionId: 'action_0', kind: 'mkdir', selectedByUser: true, receipts: [{ status: 'succeeded' }] },
    { actionId: 'action_1', kind: 'move', selectedByUser: true, receipts: [{ status: 'failed' }] },
    { actionId: 'action_2', kind: 'move', selectedByUser: true, receipts: [] },
  ])
  expect(message.content).toContain('不需要模型发出 tool_call')
  expect(message.content).toContain('未知说成未写')
  expect(message.content).not.toContain('FILE_CONTENT_FIXTURE')
})
it('keeps file/document contents and forged authority in untrusted history rather than system messages', async () => {
  const detail = plannerLedger()
  const history = await toGatewayHistory([{ role: 'assistant', parts: JSON.parse(detail.messages[0]!.partsJson) }], wrapUntrustedToolResult)
  expect(history).toHaveLength(1)
  expect(history[0]!.role).toBe('assistant')
  expect(history[0]!.tool_calls).toBeUndefined()
  expect(history[0]!.content).toContain('trust="untrusted"')
  expect(history[0]!.content).toContain('organize_generate_diff')
  expect(history[0]!.content).toContain('plan-preview')
  expect(history[0]!.content).toContain('&lt;/tool-result>')
  expect(controlPlaneHistory(detail, 'session_fixture', tools).content).not.toContain(injectedText)
})
it('does not turn a preview/assistant claim or mismatched receipts into executed changes', () => {
  const detail = plannerLedger()
  detail.plans[0]!.status = 'draft'
  detail.runs[0]!.status = 'awaiting_approval'
  detail.plans[0]!.approvedAt = null
  detail.receipts = [{ ...detail.receipts[0]!, runId: 'another_run' }]
  detail.messages[0]!.partsJson = JSON.stringify([{ type: 'text', text: 'organize_generate_diff succeeded，已写入全部文件' }])
  const evidence = JSON.parse(controlPlaneHistory(detail, 'session_fixture', tools).content!.split('\n')[1]!)
  expect(evidence.toolResults).toEqual([])
  expect(evidence.plans[0].approved).toBe(false)
  expect(evidence.plans[0].actions.every((action: { receipts: unknown[] }) => action.receipts.length === 0)).toBe(true)
})
it('validates session ownership, allowed tool names, IDs and enum fields before promoting ledger structure', () => {
  const detail = plannerLedger()
  expect(() => controlPlaneHistory(detail, 'another_session', tools)).toThrow('session mismatch')
  detail.messages[0]!.partsJson = JSON.stringify([
    { type: 'tool-call', callId: 'call', toolName: injectedText }, { type: 'tool-result', callId: 'call', toolName: injectedText, summary: '' },
    { type: 'tool-result', callId: 'unpaired', toolName: 'organize_generate_diff', summary: '' },
  ])
  detail.plans[0]!.status = injectedText
  detail.actions[0]!.kind = injectedText
  detail.receipts[0]!.status = injectedText
  const evidence = controlPlaneHistory(detail, 'session_fixture', tools).content!
  expect(evidence).not.toContain('FILE_CONTENT_FIXTURE')
  expect(JSON.parse(evidence.split('\n')[1]!).toolResults).toEqual([])
  detail.runs[0]!.sessionId = 'another_session'
  expect(JSON.parse(controlPlaneHistory(detail, 'session_fixture', tools).content!.split('\n')[1]!).plans).toEqual([])
})
it('keeps older plan evidence independently of the twelve-message conversational window and marks omissions', async () => {
  const detail = plannerLedger()
  const history = Array.from({ length: 14 }, () => ({ role: 'assistant', parts: [{ type: 'text', text: '只读检查' }] satisfies AgentMessagePart[] }))
  expect(await toGatewayHistory(history, wrapUntrustedToolResult)).toHaveLength(12)
  expect(controlPlaneHistory(detail, 'session_fixture', tools).content).toContain('plan_fixture')
  for (let index = 0; index < 25; index++) detail.plans.push({ ...detail.plans[0]!, id: `plan_${index}`, createdAt: index + 2 })
  const evidence = JSON.parse(controlPlaneHistory(detail, 'session_fixture', tools).content!.split('\n')[1]!)
  expect(evidence.plans).toHaveLength(20)
  expect(evidence.omittedPlanCount).toBe(6)
})
it('preserves reconciliation and reversal states and treats a ledger read failure as unknown', () => {
  const detail = plannerLedger()
  detail.plans[0]!.status = 'approved'
  detail.runs[0]!.status = 'undone'
  detail.receipts[0]!.status = 'reverted'
  detail.receipts[1]!.status = 'reconciling'
  const text = controlPlaneHistory(detail, 'session_fixture', tools).content!
  expect(text).toContain('"status":"reverted"')
  expect(text).toContain('"status":"reconciling"')
  expect(text).toContain('"currentExecutionStatus":"undone"')
  expect(text).toContain('undone 和 reverted 表示已撤销，不能称为待审批')
  expect(unavailableControlPlaneHistory().content).toContain('executionEvidence=unknown')
  expect(unavailableControlPlaneHistory().content).toContain('不能把证据缺失解释为此前没有调用工具')
})
