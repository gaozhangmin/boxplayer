import { expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import AgentMessageStream from '@/features/netdisk-agent/components/AgentMessageStream.vue'
import type { AgentPlanRecord, AgentRunRecord } from '@/features/netdisk-agent/types'
import type { ParsedAgentMessage } from '@/features/netdisk-agent/state/useAgentStore'

vi.mock('@/features/netdisk-agent/runtime/modelResolver', () => ({ openAiModelSettings: vi.fn() }))

const run = (status: string, id = 'run-old'): AgentRunRecord => ({ id, sessionId: 'session', recipeId: null, subagentKind: 'organize_diff', status, accountIdentitiesJson: '{}', errorCode: null, errorMessage: null, startedAt: 1, finishedAt: null })
const plan: AgentPlanRecord = { id: 'plan-old', runId: 'run-old', planHash: 'abc123456789', title: 'Test', summary: 'Test', riskSummary: 'L2', status: 'approved', createdAt: 1, approvedAt: 2 }
const messages: ParsedAgentMessage[] = [{ id: 'message', sessionId: 'session', parentId: null, role: 'assistant', parts: [{ type: 'plan-preview', previewOnly: false, planId: plan.id, planHash: plan.planHash, runId: plan.runId, summary: 'Rename', items: [] }], modelId: null, createdAt: 1 }]

it('emits the selected branch origin and disables branching while a run is active', async () => {
  const wrapper = mount(AgentMessageStream, { props: { messages, branchDisabled: false } })
  const fork = wrapper.findAll('button').find(button => button.text() === '从此处分支')!
  await fork.trigger('click')
  expect(wrapper.emitted('fork')).toEqual([['message']])
  await wrapper.setProps({ branchDisabled: true })
  expect(fork.attributes('disabled')).toBeDefined()
  wrapper.unmount()
})

it('updates historical preview badges from authoritative run state after execution and Undo', async () => {
  const wrapper = mount(AgentMessageStream, { props: { messages, plans: [plan], runs: [run('awaiting_approval')] } })
  expect(wrapper.get('.na-preview-badge').text()).toBe('待审批 · abc12345')
  for (const [status, label] of [['completed', '已完成'], ['undone', '已撤销'], ['stale', '已失效'], ['reconciling', '待核销'], ['failed', '失败']]) {
    await wrapper.setProps({ runs: [run(status)] })
    expect(wrapper.get('.na-preview-badge').text()).toBe(`${label} · abc12345`)
  }
  wrapper.unmount()
})

it('does not borrow a newer plan state, invent an approval state, or change readonly previews', async () => {
  const wrapper = mount(AgentMessageStream, { props: { messages, plans: [plan], runs: [run('undone'), run('awaiting_approval', 'run-new')] } })
  expect(wrapper.get('.na-preview-badge').text()).toContain('已撤销')
  await wrapper.setProps({ plans: [{ ...plan, status: 'superseded' }] })
  expect(wrapper.get('.na-preview-badge').text()).toContain('已替代')
  await wrapper.setProps({ plans: [], runs: [] })
  expect(wrapper.get('.na-preview-badge').text()).toContain('状态待同步')
  await wrapper.setProps({ messages: [{ ...messages[0], parts: [{ ...messages[0].parts[0] as Extract<ParsedAgentMessage['parts'][number], { type: 'plan-preview' }>, previewOnly: true }] }] })
  expect(wrapper.get('.na-preview-badge').text()).toBe('仅预览')
  wrapper.unmount()
})
