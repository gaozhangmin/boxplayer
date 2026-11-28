import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { compileStyle, parse } from 'vue/compiler-sfc'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const host = vi.hoisted(() => ({ empty: false, calls: [] as string[], pendingRuns: null as Promise<unknown> | null }))
const long = 'Fixture-long-unbroken-name-'.repeat(8)
function response(method: string): unknown {
  host.calls.push(method)
  if (method === 'listRuns') return host.pendingRuns || (host.empty ? [] : [{ id: 'run-1', status: 'completed', phase: 'finalize', kind: 'movie', progress: 100, activity: long, target: { title: long, targetPlatform: 'quark', targetDriveId: long, mediaType: 'movie', tmdbId: 101 }, events: [], candidates: [], createdAt: 1 }])
  if (method === 'listTracking') return host.empty ? [] : [{ id: 'tracking-1', title: long, mediaType: 'movie', tmdbId: 101, status: 'tracking', seasonNumber: 1, totalEpisodes: 10, obtainedEpisodes: 2, missingEpisodes: [3, 4, 5], latestAiredEpisode: 5 }]
  if (method === 'listNotifications') return host.empty ? [] : [{ id: 'notification-1', title: long, message: long, status: 'completed', createdAt: 1, read: false }]
  if (method === 'platformCapabilities') return [{ platform: 'quark', label: long, status: 'enabled' }]
  if (method === 'listAgentMemories') return host.empty ? [] : [{ scope: 'global', name: long, body: long, description: long, kind: 'works' }]
  if (method === 'listWorkMessages') return host.empty ? [] : [{ id: 'message-1', status: 'pending', episodeTags: [], body: long }]
  if (method === 'listRejectedResources') return host.empty ? [] : [{ id: 'rejected-1', label: long, reason: long }]
  return null
}
vi.mock('@/platform/native', () => ({ nativeCall: async (_command: string, args: any) => response(args.method), asAppError: (error: Error) => error }))
vi.mock('@/features/netdisk-agent/runtime/mediaScoutTools', () => ({ boxplayerRpc: vi.fn(), scoutRpc: Object.fromEntries(['listRuns', 'listTracking', 'platformCapabilities', 'listAgentMemories', 'listWorkMessages', 'listRejectedResources'].map(method => [method, async () => response(method)])) }))
vi.mock('@/features/netdisk-agent/state/useAgentStore', () => ({ useAgentStore: () => ({ scoutRevision: 0, refreshSummary: vi.fn() }) }))
vi.mock('@/features/media/electron/utils/usageLimit', () => ({ isPro: () => true, requireMediaAcquisitionPro: vi.fn() }))
vi.mock('@/features/media/electron/utils/message', () => ({ default: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/stores/fileSources', () => ({ useFileSourcesStore: () => ({ accounts: [{ id: 'one', providerId: 'quark', name: long }, { id: 'two', providerId: 'quark', name: long }], refresh: vi.fn(async () => {}) }) }))
import AcquisitionConsoleTab from '@/features/netdisk-agent/components/AcquisitionConsoleTab.vue'
import AcquisitionWorkspace from '@/features/acquisition/AcquisitionWorkspace.vue'
import MediaAcquisitionTasks from '@/features/media/electron/layout/aisearch/MediaAcquisitionTasks.vue'
import MediaAcquisitionTracking from '@/features/media/electron/layout/aisearch/MediaAcquisitionTracking.vue'
import MediaAcquisitionNotifications from '@/features/media/electron/layout/aisearch/MediaAcquisitionNotifications.vue'
import { setLocale } from '@/features/media/electron/i18n'

beforeEach(() => {
  host.calls = []
  host.pendingRuns = null
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', { getItem: () => '["two"]', setItem: vi.fn() })
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('does not queue repeated refresh RPCs behind a slow host and stops polling after unmount', async () => {
  let finish!: (value: unknown) => void
  host.pendingRuns = new Promise(resolve => { finish = resolve })
  const wrapper = mount(MediaAcquisitionTasks)
  await flushPromises()
  await vi.advanceTimersByTimeAsync(12_500)
  expect(host.calls.filter(method => method === 'listRuns')).toHaveLength(1)
  wrapper.unmount()
  finish([])
  await flushPromises()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(host.calls.filter(method => method === 'listRuns')).toHaveLength(1)
})

it.each(['zh-CN', 'en-US'] as const)('renders all four console tabs and all three actual queue pages in %s without invoking actions', async locale => {
  setLocale(locale)
  const folder = process.env.AGENT_INSPECTION_LAYOUT_FIXTURE
  const components = [AcquisitionConsoleTab, AcquisitionWorkspace, MediaAcquisitionTasks, MediaAcquisitionTracking, MediaAcquisitionNotifications]
  const css = (before: boolean) => components.map(component => {
    const file = (component as any).__file
    const relative = file.slice(file.indexOf('tauri-app/') + 'tauri-app/'.length)
    const source = readFileSync(before ? `/tmp/agent-extended-inspection-layout-original/tauri-app/${relative}` : resolve(relative), 'utf8')
    const result = compileStyle({ filename: file, source: parse(source).descriptor.styles[0]!.content, id: (component as any).__scopeId, scoped: true })
    expect(result.errors).toEqual([])
    return result.code
  }).join('\n')
  const shared = folder ? readFileSync(resolve('src/styles/glass-controls.css'), 'utf8') : ''
  const base = '*{box-sizing:border-box}body{margin:0;font:15px Arial,sans-serif}:root{--border:#ccc;--background:#fff;--secondary:#eee;--foreground:#222;--primary:#287b4e;--muted-text:#888;--color-text-1:#222;--color-text-3:#888;--color-border-2:#ccc}#host{height:900px;margin-left:200px}'
  for (const empty of [true, false]) {
    host.empty = empty
    const wrapper = mount(AcquisitionConsoleTab)
    await flushPromises()
    const save = (view: string, html = wrapper.html()) => {
      if (!folder) return
      for (const before of [false, true]) writeFileSync(`${folder}-${view}-${empty ? 'empty' : 'full'}-${locale}${before ? '.before' : ''}.html`, `<style>${base}\n${shared}\n${css(before)}</style><div id="host">${html}</div>`)
    }
    for (const [view, selector] of [['tasks', '.media-task-page'], ['tracking', '.tracking-page'], ['notifications', '.media-notifications-page']] as const) {
      await wrapper.findAll('.na-view-pills button')[['tasks', 'tracking', 'notifications'].indexOf(view)]!.trigger('click')
      await flushPromises()
      expect(wrapper.find(selector).exists()).toBe(true)
      expect(wrapper.findAll('[role="tab"]')).toHaveLength(4)
      save(view)
    }
    for (const tab of ['replace', 'memory', 'platforms']) {
      await wrapper.get(`[role="tab"][id$="-tab-${tab}"]`).trigger('click')
      await flushPromises()
      expect(wrapper.get('[role="tabpanel"]').attributes('id')).toContain(`-panel-${tab}`)
      save(tab)
    }
    wrapper.unmount()
    for (const view of ['tasks', 'tracking', 'notifications']) {
      const standalone = mount(AcquisitionWorkspace, { props: { view } })
      await flushPromises()
      save(`standalone-${view}`, standalone.html())
      standalone.unmount()
    }
  }
  expect(host.calls.every(method => method.startsWith('list') || ['platformCapabilities', 'markNotificationsRead'].includes(method))).toBe(true)
  setLocale('zh-CN')
})
