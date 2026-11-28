import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'

const host = vi.hoisted(() => ({
  rpc: {
    createRun: vi.fn(), patrol: vi.fn(), listRuns: vi.fn(), listTracking: vi.fn(), platformCapabilities: vi.fn(),
    listAgentMemories: vi.fn(), listWorkMessages: vi.fn(), listRejectedResources: vi.fn(),
  },
  summary: vi.fn(),
  accounts: [] as Array<{ id: string; providerId: string; name: string; userId: string }>,
}))
vi.mock('@/features/netdisk-agent/runtime/mediaScoutTools', () => ({ scoutRpc: host.rpc, boxplayerRpc: vi.fn() }))
vi.mock('@/features/netdisk-agent/state/useAgentStore', () => ({ useAgentStore: () => store }))
vi.mock('@/stores/fileSources', () => ({ useFileSourcesStore: () => ({ accounts: host.accounts, refresh: vi.fn(async () => {}) }) }))
vi.mock('@/platform/native', () => ({ asAppError: (error: Error) => error }))
vi.mock('@/features/media/electron/utils/usageLimit', () => ({ isPro: () => true }))
vi.mock('@/features/acquisition/AcquisitionWorkspace.vue', () => ({ default: { props: ['view'], template: '<div data-testid="queue-view">{{ view }}</div>' } }))
import AcquisitionConsoleTab from '@/features/netdisk-agent/components/AcquisitionConsoleTab.vue'

const store = reactive({ scoutRevision: 0, refreshSummary: host.summary })
const mountConsole = () => mount(AcquisitionConsoleTab, { attachTo: document.body })
type ConsoleWrapper = ReturnType<typeof mountConsole>
const tab = (wrapper: ConsoleWrapper, key: string) => wrapper.get(`[role="tab"][id$="-tab-${key}"]`)
async function refresh(wrapper: ConsoleWrapper) {
  await tab(wrapper, 'memory').trigger('click')
  await wrapper.get('.na-card-head button').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn() })
  host.accounts.length = 0
  store.scoutRevision = 0
  host.rpc.listRuns.mockResolvedValue([{ id: 'run-1', target: { title: 'Existing work', mediaType: 'tv', tmdbId: 101 } }])
  host.rpc.listTracking.mockResolvedValue([{ id: 'tracking-1', title: 'Existing tracking', mediaType: 'movie', tmdbId: 404 }])
  host.rpc.platformCapabilities.mockResolvedValue([{ platform: 'quark', label: 'Existing capability', status: 'enabled' }])
  host.rpc.listAgentMemories.mockResolvedValue([{ scope: 'global', name: 'Existing memory', body: 'Keep this strategy' }])
  host.rpc.listWorkMessages.mockResolvedValue([{ id: 'msg-1', status: 'pending', episodeTags: [], body: 'Existing message' }])
  host.rpc.listRejectedResources.mockResolvedValue([{ id: 'rejected-1', label: 'Existing rejection', reason: 'Bad subtitles' }])
  host.summary.mockResolvedValue(undefined)
})

afterEach(() => vi.unstubAllGlobals())

describe('Acquisition console semantics and refresh failures', () => {
  it('exposes four named tabs, one selection and a labelled matching panel after every activation', async () => {
    const wrapper = mountConsole()
    await flushPromises()
    expect(wrapper.get('[role="tablist"]').attributes('aria-label')).toBe('MediaScout 控制台子页签')
    const tabs = wrapper.findAll('[role="tab"]')
    expect(tabs.map(item => item.attributes('aria-label'))).toEqual(['队列与暂存', '换源与黑名单', '找源记忆', '多盘与能力'])
    expect(tabs[2]!.text()).toBe('找源记忆 (1)')
    for (const item of tabs) {
      await item.trigger('click')
      expect(wrapper.findAll('[role="tab"][aria-selected="true"]')).toHaveLength(1)
      expect(item.attributes('aria-selected')).toBe('true')
      expect(item.attributes('tabindex')).toBe('0')
      expect(wrapper.findAll('[role="tab"][tabindex="-1"]')).toHaveLength(3)
      const panel = wrapper.get('[role="tabpanel"]')
      expect(panel.attributes('id')).toBe(item.attributes('aria-controls'))
      expect(panel.attributes('aria-labelledby')).toBe(item.attributes('id'))
    }
  })

  it('moves focus and selection with arrows, Home and End, including wraparound', async () => {
    const wrapper = mountConsole()
    await flushPromises()
    for (const [from, key, to] of [
      ['queue', 'ArrowLeft', 'platforms'], ['platforms', 'ArrowRight', 'queue'],
      ['queue', 'End', 'platforms'], ['platforms', 'Home', 'queue'], ['queue', 'ArrowRight', 'replace'],
    ]) {
      await tab(wrapper, from!).trigger('keydown', { key })
      expect(tab(wrapper, to!).attributes('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(tab(wrapper, to!).element)
    }
    const separate = mountConsole()
    await flushPromises()
    expect(tab(separate, 'queue').attributes('id')).not.toBe(tab(wrapper, 'queue').attributes('id'))
    const pair = mount({
      components: { AcquisitionConsoleTab },
      template: '<div><AcquisitionConsoleTab /><AcquisitionConsoleTab /></div>',
    })
    await flushPromises()
    const queueTabs = pair.findAll('[role="tab"][id$="-tab-queue"]')
    expect(queueTabs[0]!.attributes('id')).not.toBe(queueTabs[1]!.attributes('id'))
  })

  it.each(['listRuns', 'listTracking', 'platformCapabilities', 'listAgentMemories'] as const)(
    'preserves the entire previous snapshot when %s fails and recovers on retry', async method => {
      const wrapper = mountConsole()
      await flushPromises()
      host.rpc.listRuns.mockResolvedValue([])
      host.rpc.listTracking.mockResolvedValue([])
      host.rpc.platformCapabilities.mockResolvedValue([])
      host.rpc.listAgentMemories.mockResolvedValue([])
      host.rpc[method].mockRejectedValueOnce(new Error(`${method} unavailable`))
      await refresh(wrapper)
      expect(wrapper.get('[role="alert"]').text()).toContain(`${method} unavailable`)
      expect(wrapper.text()).toContain('Existing memory')
      expect(wrapper.text()).not.toContain('尚未积累')
      await tab(wrapper, 'replace').trigger('click')
      expect(wrapper.get('[data-testid="replace-title-select"]').text()).toContain('Existing work')
      expect(wrapper.get('[data-testid="replace-title-select"]').text()).toContain('Existing tracking')
      await tab(wrapper, 'platforms').trigger('click')
      expect(wrapper.text()).toContain('Existing capability')
      await refresh(wrapper)
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.text()).toContain('尚未积累')
    },
  )

  it('reports initial failure without claiming there are no memories', async () => {
    host.rpc.listAgentMemories.mockRejectedValue(new Error('Memory service offline'))
    const wrapper = mountConsole()
    await flushPromises()
    await tab(wrapper, 'memory').trigger('click')
    expect(wrapper.get('[role="alert"]').text()).toContain('Memory service offline')
    expect(wrapper.text()).not.toContain('尚未积累')
  })

  it.each(['listWorkMessages', 'listRejectedResources'] as const)(
    'retains both history lists and reports %s failure, including watcher-triggered reads', async method => {
      const wrapper = mountConsole()
      await flushPromises()
      host.rpc[method].mockRejectedValue(new Error(`${method} offline`))
      await refresh(wrapper)
      await tab(wrapper, 'replace').trigger('click')
      expect(wrapper.text()).toContain('Existing message')
      expect(wrapper.text()).toContain('Existing rejection')
      expect(wrapper.get('[role="alert"]').text()).toContain(`${method} offline`)
      await wrapper.get('[data-testid="replace-title-input"]').setValue('tmdb_tv_202')
      await flushPromises()
      expect(wrapper.get('[role="alert"]').text()).toContain('tmdb_tv_202')
      expect(wrapper.text()).not.toContain('Existing message')
      expect(wrapper.text()).not.toContain('暂无工单')
      expect(wrapper.text()).not.toContain('暂无坏源')
      host.rpc[method].mockResolvedValue([])
      await refresh(wrapper)
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    },
  )

  it('does not leave a success banner after patrol succeeds but the refresh fails', async () => {
    const wrapper = mountConsole()
    await flushPromises()
    host.rpc.listRuns.mockRejectedValueOnce(new Error('Queue offline'))
    await wrapper.get('[data-testid="scout-patrol-btn"]').trigger('click')
    await flushPromises()
    expect(host.rpc.patrol).toHaveBeenCalledOnce()
    expect(wrapper.get('[role="alert"]').text()).toContain('Queue offline')
    expect(wrapper.find('.na-feedback.ok').exists()).toBe(false)
  })

  it('does not let an older refresh overwrite a newer successful snapshot', async () => {
    const wrapper = mountConsole()
    await flushPromises()
    let resolveOld!: (value: unknown[]) => void
    host.rpc.listAgentMemories.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
    await tab(wrapper, 'memory').trigger('click')
    await wrapper.get('.na-card-head button').trigger('click')
    host.rpc.listAgentMemories.mockResolvedValue([{ scope: 'global', name: 'Newest memory' }])
    await refresh(wrapper)
    resolveOld([{ scope: 'global', name: 'Stale memory' }])
    await flushPromises()
    expect(wrapper.text()).toContain('Newest memory')
    expect(wrapper.text()).not.toContain('Stale memory')
  })

  it('ignores late history responses for a previously selected work', async () => {
    const wrapper = mountConsole()
    await flushPromises()
    let resolveOld!: (value: unknown[]) => void
    host.rpc.listWorkMessages.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
    await tab(wrapper, 'replace').trigger('click')
    await wrapper.get('[data-testid="replace-title-input"]').setValue('tmdb_tv_202')
    await wrapper.get('[data-testid="replace-title-input"]').setValue('tmdb_tv_303')
    await flushPromises()
    resolveOld([{ id: 'old', status: 'pending', episodeTags: [], body: 'Late stale message' }])
    await flushPromises()
    expect(wrapper.text()).toContain('Existing message')
    expect(wrapper.text()).not.toContain('Late stale message')
  })
})


describe('Scout quick creation execution mode', () => {
  it.each(['download', 'track'])('passes the selected %s mode with the real creation form', async mode => {
    host.accounts.push({ id: 'fixture-quark', providerId: 'quark', name: 'Fixture drive', userId: 'remote-user' }, { id: 'backup-quark', providerId: 'quark', name: 'Backup drive', userId: 'remote-backup-user' })
    host.rpc.createRun.mockResolvedValue({ id: 'created', target: { title: 'Fixture show' } })
    const wrapper = mountConsole()
    await flushPromises()
    await tab(wrapper, 'platforms').trigger('click')
    await wrapper.get('.na-candidate-pills button').trigger('click')
    await wrapper.get('input[placeholder="快速发起：作品名"]').setValue('Fixture show')
    await wrapper.get('input[placeholder="TMDB ID"]').setValue('42')
    await wrapper.get('.na-quick-multi-grid select:last-child').setValue(mode)
    await wrapper.get('[data-testid="multi-drive-create-btn"]').trigger('click')
    await flushPromises()
    expect(host.rpc.createRun).toHaveBeenCalledOnce()
    expect(host.rpc.createRun).toHaveBeenCalledWith(expect.objectContaining({ mode, tmdbId: 42, mediaType: 'tv', targetDriveId: 'fixture-quark', targetUserId: 'fixture-quark', secondaryTargets: [expect.objectContaining({ targetUserId: 'backup-quark', targetDriveId: 'backup-quark' })] }))
    wrapper.unmount()
  })
})

it('uses the native tracked title identity rather than the anime display classification',async()=>{
 host.rpc.listTracking.mockResolvedValue([{id:'tracked',targetId:'tmdb_tv_114501@bp_fixture',title:'Dug Days',mediaType:'anime',tmdbId:114501}])
 host.rpc.listRuns.mockResolvedValue([{id:'run',target:{id:'tmdb_tv_114501@bp_fixture',title:'Dug Days',mediaType:'anime',tmdbId:114501}}])
 const wrapper=mountConsole();await flushPromises();await tab(wrapper,'replace').trigger('click');await flushPromises()
 const select=wrapper.get('[data-testid="replace-title-select"]');expect(select.text()).toContain('tmdb_tv_114501');expect(select.text()).not.toContain('tmdb_anime_114501')
 expect(wrapper.get('[data-testid="replace-title-input"]').element).toHaveProperty('value','tmdb_tv_114501')
 expect(host.rpc.listWorkMessages).toHaveBeenCalledWith({titleKey:'tmdb_tv_114501'})
})

it('shows the persisted replacement limitations instead of hiding them behind done status',async()=>{
 host.rpc.listWorkMessages.mockResolvedValue([{id:'reply',status:'done',episodeTags:['S01E01'],body:'Replace episode',results:[{episode:'S01E01',outcome:'replaced',note:'中文字幕未能核验；带字幕候选因容量限制失败。'}]}])
 const wrapper=mountConsole();await flushPromises();await tab(wrapper,'replace').trigger('click');await flushPromises()
 expect(wrapper.get('[data-testid="replace-result-note"]').text()).toContain('旧版保留');expect(wrapper.text()).toContain('中文字幕未能核验')
})
