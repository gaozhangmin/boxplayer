import { createPinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { compileStyle, parse } from 'vue/compiler-sfc'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const host = vi.hoisted(() => ({ store: null as any }))
vi.mock('@/features/netdisk-agent/state/useAgentStore', () => ({ useAgentStore: () => host.store }))
vi.mock('@/features/netdisk-agent/state/useAgentContextBridge', () => ({ useAgentContextBridge: () => ({ activeContext: null, quickChips: [] }) }))
vi.mock('@/features/netdisk-agent/runtime/modelResolver', () => ({ openAiModelSettings: vi.fn() }))
vi.mock('@/features/netdisk-agent/components/AcquisitionConsoleTab.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/features/netdisk-agent/components/AgentRecipeBar.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/features/netdisk-agent/components/AgentContextPills.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/features/netdisk-agent/components/AgentMessageStream.vue', () => ({ default: { template: '<div class="na-stream" style="flex:1;min-height:0;overflow:auto">Fixture conversation</div>' } }))
vi.mock('@/features/netdisk-agent/components/EvidenceAuditPanel.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/features/netdisk-agent/components/RecipeManagerModal.vue', () => ({ default: { template: '<div />' } }))
import AgentWorkspace from '@/features/netdisk-agent/components/AgentWorkspace.vue'
import StagingDiffTree from '@/features/netdisk-agent/components/StagingDiffTree.vue'
import AgentComposer from '@/features/netdisk-agent/components/AgentComposer.vue'

const title = 'MCP Acceptance mkdir 20261120 ' + 'long-unbroken-title-'.repeat(8)
beforeEach(() => {
  host.store = reactive({
    init: vi.fn(), refreshSummary: vi.fn(), workspaceRightOpen: true, workspaceRightTab: 'staging',
    activeSession: { title }, sessions: Array.from({ length: 15 }, (_, i) => ({ id: `session-${i}`, title })),
    activeSessionId: 'session-0', isRunning: false, activeMessages: [], activeDetail: null, branchLeaves: [], selectedBranchId: null, selectMessageBranch: vi.fn(),
    activeDraft: 'Fixture draft', activeModel: { configured: true, source: 'byok', label: 'DeepSeek', modelId: 'long-model-'.repeat(12) },
    availableByokModels: [{ id: 'one', name: 'Fixture', modelId: 'long-model-'.repeat(12) }, { id: 'two', name: 'Other', modelId: 'other' }],
    pendingStagingCount: 1, scoutActiveRunCount: 0, scoutUnreadNotifications: 0,
    mcpApprovalAlerts: [{ planId: 'plan-1', clientName: 'Local acceptance client', title, actionCount: 1 }],
    pendingScheduleAlerts: [{ scheduleId: 'schedule-1', slotKey: 'slot-1', recipeTitle: '剧集按季整理' }],
    activePlan: { id: 'plan-1', title, planHash: 'ecceb130ba'.repeat(6), summary: 'Create only after desktop approval', status: 'draft' },
    activePlanActions: [{ id: 'action-1', seq: 0, kind: 'mkdir', permissionLevel: 'L2', paramsJson: JSON.stringify({ name: 'long-directory-'.repeat(12) }) }],
    activePlanReceipts: [], activeSelectedActionIds: ['action-1'], activePlanRun: { status: 'awaiting_approval' },
    executionBusy: false, executionError: '',
  })
})

it('shows only the active conversation document references as text', async () => {
  host.store.activeMessages = [{ parts: [{ type: 'document-references', references: [{ fileName: 'report.pdf', location: '第 2 页', sectionTitle: '结论', snippet: '<script>untrusted</script>' }] }] }]
  const wrapper = mount(AgentWorkspace, { global: { plugins: [createPinia()] } })
  await wrapper.get('[data-testid="ws-tab-references"]').trigger('click')
  const panel = wrapper.get('[data-testid="ws-document-references"]')
  expect(panel.text()).toContain('report.pdf')
  expect(panel.text()).toContain('第 2 页')
  expect(panel.find('script').exists()).toBe(false)
  host.store.activeMessages = []
  await flushPromises()
  expect(panel.text()).toContain('暂无文档引用片段')
  expect(panel.text()).not.toContain('report.pdf')
  wrapper.unmount()
})

it('shows a media match and season episode mapping with a safe poster path', async () => {
  host.store.activeMessages = [{ parts: [{ type: 'media-references', references: [{ tmdbId: 123, mediaType: 'tv', title: '测试剧', year: '2024', posterPath: '/abc.jpg', beforeName: 'Test.S01E02.mkv', proposedName: '测试剧 - S01E02.mkv' }] }] }]
  const wrapper = mount(AgentWorkspace, { global: { plugins: [createPinia()] } })
  await wrapper.get('[data-testid="ws-tab-references"]').trigger('click')
  const panel = wrapper.get('[data-testid="ws-document-references"]')
  expect(panel.text()).toContain('TMDB tv #123')
  expect(panel.text()).toContain('S01E02')
  expect(panel.get('img').attributes('src')).toContain('/image/w185/abc.jpg')
  host.store.activeMessages[0].parts[0].references[0].posterPath = 'https://invalid.example/x.jpg'
  await flushPromises()
  expect(panel.find('img').exists()).toBe(false)
  wrapper.unmount()
})

it('keeps complete approval controls, schedule alerts, Diff identifiers and composer in the real workspace markup', async () => {
  const wrapper = mount(AgentWorkspace, { global: { plugins: [createPinia()] } })
  await flushPromises()
  expect(wrapper.get('[data-testid="ws-new-session"]').text()).toBe('新会话')
  expect(wrapper.get('[data-testid="ws-toggle-right"]').text()).toBe('收起控制台')
  expect(wrapper.get('[data-testid="ws-open-mcp-approval"]').text()).toBe('前往审批 Diff')
  expect(wrapper.get('[data-testid="ws-open-schedule-diff"]').text()).toBe('生成待审批 Diff')
  expect(wrapper.get('.na-staging-titles strong').text()).toBe(title)
  expect(wrapper.get('.na-hash-pill').attributes('title')).toBe(host.store.activePlan.planHash)
  expect(wrapper.get('[data-testid="approve-execute-plan-btn"]').attributes('disabled')).toBeUndefined()
  expect(wrapper.get('[data-testid="agent-model-override-select"]').findAll('option')).toHaveLength(3)
  const path = process.env.AGENT_WORKSPACE_LAYOUT_FIXTURE
  if (path) {
    const components = [AgentWorkspace, StagingDiffTree, AgentComposer]
    const cssFor = (backup = false) => components.map(component => {
      const name = (component as any).__file.split('/').pop()
      const source = readFileSync(backup
        ? `/tmp/agent-extended-workspace-layout-original/tauri-app/src/features/netdisk-agent/components/${name}`
        : resolve(`src/features/netdisk-agent/components/${name}`), 'utf8')
      const style = parse(source).descriptor.styles[0]!.content
      return compileStyle({ source: style, filename: name, id: (component as any).__scopeId, scoped: true }).code
    }).join('\n')
    const shared = readFileSync(resolve('src/styles/glass-controls.css'), 'utf8')
    const base = '*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}:root{--border:#ccc;--background:#fff;--secondary:#eee;--foreground:#222;--primary:#bf560a;--muted-text:#888}#host{height:900px;margin-left:200px}'
    for (const backup of [false, true]) writeFileSync(path + (backup ? '.before' : '') + '.html', `<style>${base}\n${shared}\n${cssFor(backup)}</style><div id="host">${wrapper.html()}</div>`)
  }
  wrapper.unmount()
})
