import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
const state = vi.hoisted(() => ({
 search: vi.fn(), toast: vi.fn(), panSearch: vi.fn(), fetch: vi.fn(), listStates: vi.fn(), usage: vi.fn(),
 accounts: [] as { id: string; baseUrl: string }[],
}))
vi.mock('@/features/media/electron/store',()=>({useAppStore:()=>({}),useSettingStore:()=>({})}))
vi.mock('@/features/media/electron/utils/globalSearch',async original=>({...await original<any>(),searchAllDrives:state.search}))
vi.mock('@/features/media/electron/utils/message',()=>({default:{error:state.toast}}))
vi.mock('@/features/media/electron/services/mediaAcquisition/client', () => ({ listMediaAcquisitionStates: state.listStates }))
vi.mock('@/stores/fileSources', () => ({ useFileSourcesStore: () => ({ accounts: state.accounts }) }))
vi.mock('@/features/media/electron/i18n',()=>({t:(key:string)=>key}))
vi.mock('@/features/media/electron/config',()=>({default:{BOXPLAYER_API_URL:'https://fixture.invalid'}}))
vi.mock('@/features/media/electron/utils/usageLimit',()=>({checkAndIncrement:state.usage}))
vi.mock('@/features/media/electron/utils/panHubSearch',()=>({createPanHubFetch:()=>state.fetch,searchPanHubStream:state.panSearch}))
vi.mock('@/features/intelligence/streamFetch',()=>({intelligenceFetch:state.fetch}))
import Page from '@/features/media/electron/layout/PageGlobalSearch.vue'
import {GlobalSearchError} from '@/features/media/electron/utils/globalSearch'
beforeEach(()=>{vi.useFakeTimers();for(const name of ['localStorage','sessionStorage']){const data=new Map<string,string>();vi.stubGlobal(name,{getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>data.set(key,value),removeItem:(key:string)=>data.delete(key)})}vi.clearAllMocks()})
beforeEach(() => {
 state.accounts = [{ id: 'fixture', baseUrl: 'http://initial.invalid' }]
 state.search.mockReset()
 state.panSearch.mockReset()
 state.fetch.mockReset()
 state.listStates.mockReset().mockResolvedValue([])
 state.usage.mockReset().mockReturnValue({ allowed: true })
})
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})
it('shows failure inside results, suppresses no-results and retries without a toast',async()=>{
 state.search.mockRejectedValueOnce(new GlobalSearchError([{accountId:'a',name:'Drive',reason:'failed'}],[])).mockResolvedValueOnce([])
 const wrapper=mount(Page,{global:{stubs:{PanHubSearchBox:true,PanHubResultGroup:true,PanHubHotSearches:true,PanHubTrending:true,PanHubMediaResults:true,MediaAcquisitionTargetModal:true}}})
 wrapper.vm.setQuery('fixture');await vi.advanceTimersByTimeAsync(310);await flushPromises()
 expect(wrapper.get('[role="status"]').text()).toContain('search.unavailable');expect(wrapper.text()).not.toContain('search.noResults');expect(state.toast).not.toHaveBeenCalled()
 await wrapper.get('[role="status"] button').trigger('click');await flushPromises();expect(state.search).toHaveBeenCalledTimes(2);expect(wrapper.find('[role="status"]').exists()).toBe(false);expect(wrapper.text()).toContain('search.noResults');wrapper.unmount()
})

it('keeps available results visible when other sources fail or lack support', async () => {
 const item = {
  id: 'fixture-track', name: 'Fixture.wav', ext: 'wav', size: 42, isDir: false,
  file_id: 'fixture-track', parent_file_id: 'root', drive_id: 'cloud', user_id: 'cloud',
  source: 'cloud' as const, provider: 'aliyun', providerName: 'Aliyun', userName: 'Cloud', icon: '',
 }
 state.search.mockImplementationOnce(async (_keyword, options) => {
  options.onUpdate([item])
  throw new GlobalSearchError([
   {accountId: 'unsupported', name: 'Unsupported drive', reason: 'unsupported'},
   {accountId: 'offline', name: 'Offline drive', reason: 'failed'},
  ], [item])
 })
 const wrapper = mount(Page, {global: {stubs: {
  PanHubSearchBox: true, PanHubResultGroup: true, PanHubHotSearches: true,
  PanHubTrending: true, PanHubMediaResults: true, MediaAcquisitionTargetModal: true,
 }}})
 wrapper.vm.setQuery('fixture')
 await vi.advanceTimersByTimeAsync(310)
 await flushPromises()
 const notice = wrapper.get('.gs-search-notice')
 expect(notice.text()).toContain('search.partialFailure')
 expect(notice.get('details').attributes()).not.toHaveProperty('open')
 expect(wrapper.text()).toContain('Fixture.wav')
 expect(wrapper.text()).not.toContain('search.noResults')
 expect(state.toast).not.toHaveBeenCalled()
 wrapper.unmount()
})

it('aborts public search on keyword changes and discards late network errors',async()=>{
 let reject!:(error:Error)=>void
 state.panSearch.mockImplementation(()=>new Promise((_resolve,fail)=>{reject=fail}))
 state.fetch.mockResolvedValue({ok:true,json:async()=>({results:[]})})
 const wrapper=mount(Page,{global:{stubs:{PanHubSearchBox:true,PanHubResultGroup:true,PanHubHotSearches:true,PanHubTrending:true,PanHubMediaResults:true,MediaAcquisitionTargetModal:true}}})
 await wrapper.get('.gs-page-tabs button:nth-child(2)').trigger('click');wrapper.vm.setQuery('fixture');await vi.advanceTimersByTimeAsync(310);await flushPromises()
 const signal=state.panSearch.mock.calls.at(-1)![0].signal;expect(signal.aborted).toBe(false)
 wrapper.vm.setQuery('');await flushPromises();expect(signal.aborted).toBe(true)
 reject(Error('raw server detail'));await flushPromises();expect(wrapper.find('.ph-error').exists()).toBe(false);expect(wrapper.text()).not.toContain('raw server detail');wrapper.unmount()
})

const searchStubs = {
 PanHubSearchBox: true, PanHubResultGroup: true, PanHubHotSearches: true,
 PanHubTrending: true, PanHubMediaResults: true, MediaAcquisitionTargetModal: true,
}
function searchFixture(index: number, source: 'cloud' | 'media_server' = 'cloud') {
 return {
  id: String(index), name: `Result ${index}`, ext: 'mkv', size: 42, isDir: false,
  file_id: String(index), parent_file_id: 'root', drive_id: source, user_id: source,
  source, provider: source, providerName: source, userName: source, icon: '',
 }
}

it('keeps pagination progress in the search box after the first results appear', async () => {
 const first = searchFixture(1, 'media_server')
 const second = searchFixture(2, 'media_server')
 let publish!: (items: ReturnType<typeof searchFixture>[]) => void
 let finish!: (items: ReturnType<typeof searchFixture>[]) => void
 state.search.mockImplementationOnce((_query, options) => {
  publish = options.onUpdate
  return new Promise(resolve => { finish = resolve })
 })
 const wrapper = mount(Page, { global: { stubs: searchStubs } })
 try {
  wrapper.vm.setQuery('paged')
  await vi.advanceTimersByTimeAsync(310)
  expect(wrapper.find('.gs-page-status').exists()).toBe(true)

  publish([first])
  await flushPromises()
  const box = wrapper.getComponent({ name: 'PanHubSearchBox' })
  expect(wrapper.get('.gs-ms-title').text()).toBe('Result 1')
  expect(wrapper.find('.gs-page-status').exists()).toBe(false)
  expect(box.props('loading')).toBe(true)
  expect(wrapper.get('.sr-only[role="status"]').text()).toBe('search.searching')

  finish([first, second])
  await flushPromises()
  expect(wrapper.findAll('.gs-ms-title').map(node => node.text())).toEqual(['Result 1', 'Result 2'])
  expect(wrapper.find('.gs-page-status').exists()).toBe(false)
  expect(box.props('loading')).toBe(false)
  expect(wrapper.find('.sr-only[role="status"]').exists()).toBe(false)
 } finally {
  wrapper.unmount()
 }
})

it('bounds both panes and makes keyboard wrap reveal an unmounted result', async () => {
 const cloud = Array.from({ length: 1000 }, (_, index) => searchFixture(index))
 const media = Array.from({ length: 1000 }, (_, index) => searchFixture(index + 1000, 'media_server'))
 state.search.mockResolvedValueOnce([...cloud, ...media])
 const wrapper = mount(Page, { global: { stubs: searchStubs } })
 const opened = vi.fn()
 window.addEventListener('boxplayer:search-open-result', opened)
 try {
  wrapper.vm.setQuery('fixture')
  await vi.advanceTimersByTimeAsync(310)
  await flushPromises()
  expect(wrapper.findAll('.gs-cloud-item').length).toBeLessThan(100)
  expect(wrapper.findAll('.gs-ms-card').length).toBeLessThan(100)
  const scroller = wrapper.get<HTMLElement>('.gs-split-right').element
  const grid = wrapper.get<HTMLElement>('.gs-ms-grid').element
  Object.defineProperties(scroller, {
   clientHeight: { value: 480 },
   getBoundingClientRect: { value: () => ({ top: 0, bottom: 480 }) },
  })
  Object.defineProperties(grid, {
   clientWidth: { value: 450 },
   getBoundingClientRect: { value: () => ({ top: 40 - scroller.scrollTop }) },
  })
  await wrapper.trigger('keydown', { key: 'ArrowUp' })
  expect(scroller.scrollTop).toBeGreaterThan(1000)
  expect(wrapper.get('.gs-ms-card.selected').text()).toContain('Result 1999')
  await wrapper.trigger('keydown', { key: 'Enter' })
  expect(opened.mock.calls[0]?.[0].detail).toEqual(media.at(-1))
  await wrapper.get('.gs-split-right .gs-page-group-title').trigger('click')
  expect(wrapper.findAll('.gs-ms-card')).toHaveLength(0)
  await wrapper.trigger('keydown', { key: 'ArrowUp' })
  await wrapper.trigger('keydown', { key: 'Enter' })
  expect(opened.mock.calls[1]?.[0].detail).toEqual(cloud.at(-1))
 } finally {
  window.removeEventListener('boxplayer:search-open-result', opened)
  wrapper.unmount()
 }
})

it('cancels local searches during debounce and discards responses after stopping', async () => {
 let publish!: (items: ReturnType<typeof searchFixture>[]) => void
 state.search.mockImplementationOnce((_query, options) => {
  publish = options.onUpdate
  return new Promise(() => {})
 })
 const wrapper = mount(Page, { global: { stubs: searchStubs } })
 const box = wrapper.getComponent({ name: 'PanHubSearchBox' })
 wrapper.vm.setQuery('first')
 await flushPromises()
 box.vm.$emit('pause')
 await vi.advanceTimersByTimeAsync(310)
 expect(state.search).not.toHaveBeenCalled()
 wrapper.vm.setQuery('second')
 await vi.advanceTimersByTimeAsync(310)
 const signal = state.search.mock.calls[0]?.[1].signal
 expect(signal.aborted).toBe(false)
 box.vm.$emit('pause')
 expect(signal.aborted).toBe(true)
 publish([searchFixture(42)])
 await flushPromises()
 expect(wrapper.find('.gs-cloud-item').exists()).toBe(false)
 expect(wrapper.text()).not.toContain('search.noResults')
 wrapper.unmount()
})

it('aborts TMDB lookup when the query changes after public links finish', async () => {
 let tmdbSignal: AbortSignal | undefined
 let resolveTmdb!: (data: unknown) => void
 state.fetch.mockImplementation((url: string, options: RequestInit) => {
  if (!url.includes('/tmdb/')) return Promise.resolve({ ok: true })
  tmdbSignal = options.signal ?? undefined
  return new Promise(resolve => { resolveTmdb = resolve })
 })
 state.panSearch.mockResolvedValueOnce({ merged: {}, total: 0, successfulSources: 1, failedSources: 0 })
 const wrapper = mount(Page, { global: { stubs: searchStubs } })
 await wrapper.get('.gs-page-tabs button:nth-child(2)').trigger('click')
 wrapper.vm.setQuery('first')
 await vi.advanceTimersByTimeAsync(310)
 await flushPromises()
 expect(wrapper.find('.ph-stats-bar').exists()).toBe(true)
 expect(tmdbSignal?.aborted).toBe(false)
 wrapper.vm.setQuery('second')
 await flushPromises()
 expect(tmdbSignal?.aborted).toBe(true)
 resolveTmdb({ ok: true, json: async () => ({ results: [{ id: 1, media_type: 'movie' }] }) })
 await flushPromises()
 expect(wrapper.findComponent({ name: 'PanHubMediaResults' }).exists()).toBe(false)
 wrapper.unmount()
})

it('reuses completed local results across tabs until their source changes', async () => {
 state.search.mockResolvedValueOnce([searchFixture(1)]).mockResolvedValueOnce([searchFixture(2)])
 state.panSearch.mockResolvedValue({ merged: {}, total: 0, successfulSources: 1, failedSources: 0 })
 state.fetch.mockResolvedValue({ ok: true, json: async () => ({ results: [] }) })
 const wrapper = mount(Page, { global: { stubs: searchStubs } })
 const local = wrapper.get('.gs-page-tabs button:nth-child(1)')
 const publicTab = wrapper.get('.gs-page-tabs button:nth-child(2)')
 try {
  wrapper.vm.setQuery('fixture')
  await vi.advanceTimersByTimeAsync(310)
  expect(wrapper.get('.gs-cloud-item').text()).toContain('Result 1')
  const scroller = wrapper.get<HTMLElement>('.gs-page-body').element
  scroller.scrollTop = 80

  await publicTab.trigger('click')
  scroller.scrollTop = 20
  expect(wrapper.findComponent({ name: 'PanHubTrending' }).exists()).toBe(false)
  await vi.advanceTimersByTimeAsync(10)
  await local.trigger('click')
  await vi.advanceTimersByTimeAsync(10)
  expect(state.search).toHaveBeenCalledTimes(1)
  expect(wrapper.get('.gs-cloud-item').text()).toContain('Result 1')
  expect(scroller.scrollTop).toBe(80)

  await publicTab.trigger('click')
  await vi.advanceTimersByTimeAsync(10)
  state.accounts = [{ id: 'fixture', baseUrl: 'http://replacement.invalid' }]
  await local.trigger('click')
  expect(wrapper.find('.gs-cloud-item').exists()).toBe(false)
  await vi.advanceTimersByTimeAsync(10)
  expect(state.search).toHaveBeenCalledTimes(2)
  expect(wrapper.get('.gs-cloud-item').text()).toContain('Result 2')
 } finally {
  wrapper.unmount()
 }
})

it('does not restart an active local query on repeat submit and restarts it after an interrupted tab visit', async () => {
 state.search.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce([searchFixture(1)])
 const wrapper = mount(Page, { global: { stubs: searchStubs } })
 try {
  wrapper.vm.setQuery('fixture')
  await vi.advanceTimersByTimeAsync(310)
  const signal = state.search.mock.calls[0]?.[1].signal
  wrapper.getComponent({ name: 'PanHubSearchBox' }).vm.$emit('search')
  expect(state.search).toHaveBeenCalledTimes(1)
  expect(signal.aborted).toBe(false)

  await wrapper.get('.gs-page-tabs button:nth-child(2)').trigger('click')
  expect(signal.aborted).toBe(true)
  await wrapper.get('.gs-page-tabs button:nth-child(1)').trigger('click')
  await vi.advanceTimersByTimeAsync(10)
  expect(state.search).toHaveBeenCalledTimes(2)
  expect(wrapper.get('.gs-cloud-item').text()).toContain('Result 1')
 } finally {
  wrapper.unmount()
 }
})

it.each([false, true])('submits a freshly typed term without waiting for debounce (previous query active: %s)', async previousActive => {
 state.search.mockImplementation(() => new Promise(() => {}))
 const wrapper = mount(Page, { global: { stubs: { ...searchStubs, PanHubSearchBox: false } } })
 try {
  if (previousActive) {
   wrapper.vm.setQuery('previous')
   await flushPromises()
   await vi.advanceTimersByTimeAsync(300)
  }
  const previousSignal = state.search.mock.calls[0]?.[1].signal
  state.search.mockResolvedValueOnce([searchFixture(2)])
  const input = wrapper.get<HTMLInputElement>('.ph-box-input')
  input.element.value = 'new term'
  input.element.dispatchEvent(new Event('input'))
  await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()

  expect(previousSignal?.aborted).toBe(previousActive ? true : undefined)
  expect(state.search.mock.calls.map(([query]) => query)).toEqual(previousActive ? ['previous', 'new term'] : ['new term'])
  expect(state.search.mock.calls.at(-1)?.[1].signal.aborted).toBe(false)
  expect(wrapper.get('.gs-cloud-item').text()).toContain('Result 2')
  await vi.advanceTimersByTimeAsync(300)
  expect(state.search).toHaveBeenCalledTimes(previousActive ? 2 : 1)
 } finally {
  wrapper.unmount()
 }
})

it('discards a prior round when its next page arrives after a tab refresh', async () => {
 type Items = ReturnType<typeof searchFixture>[]
 let publishOld!: (items: Items) => void
 let finishOld!: (items: Items) => void
 let publishNew!: (items: Items) => void
 let finishNew!: (items: Items) => void
 state.search
  .mockImplementationOnce((_query, options) => {
   publishOld = options.onUpdate
   return new Promise(resolve => { finishOld = resolve })
  })
  .mockImplementationOnce((_query, options) => {
   publishNew = options.onUpdate
   return new Promise(resolve => { finishNew = resolve })
  })
 state.panSearch.mockResolvedValue({ merged: {}, total: 0, successfulSources: 1, failedSources: 0 })
 state.fetch.mockResolvedValue({ ok: true, json: async () => ({ results: [] }) })
 const wrapper = mount(Page, { global: { stubs: searchStubs } })
 try {
  wrapper.vm.setQuery('fixture')
  await flushPromises()
  await vi.advanceTimersByTimeAsync(300)
  const oldSignal = state.search.mock.calls[0]?.[1].signal
  publishOld([searchFixture(1)])
  await flushPromises()
  expect(wrapper.get('.gs-cloud-item').text()).toContain('Result 1')

  await wrapper.get('.gs-page-tabs button:nth-child(2)').trigger('click')
  expect(oldSignal.aborted).toBe(true)
  state.accounts = [{ id: 'fixture', baseUrl: 'http://replacement.invalid' }]
  await wrapper.get('.gs-page-tabs button:nth-child(1)').trigger('click')
  await vi.advanceTimersByTimeAsync(10)
  expect(state.search.mock.calls.map(([query]) => query)).toEqual(['fixture', 'fixture'])
  const currentSignal = state.search.mock.calls[1]?.[1].signal
  const box = wrapper.getComponent({ name: 'PanHubSearchBox' })
  publishNew([searchFixture(3)])
  await flushPromises()
  publishOld([searchFixture(1), searchFixture(2)])
  finishOld([searchFixture(1), searchFixture(2)])
  await flushPromises()
  expect(currentSignal.aborted).toBe(false)
  expect(box.props('loading')).toBe(true)
  expect(wrapper.findAll('.gs-page-result-name').map(node => node.text())).toEqual(['Result 3'])

  finishNew([searchFixture(3), searchFixture(4)])
  await flushPromises()
  expect(box.props('loading')).toBe(false)
  expect(wrapper.findAll('.gs-page-result-name').map(node => node.text())).toEqual(['Result 3', 'Result 4'])
 } finally {
  wrapper.unmount()
 }
})

it('counts one usage and one set of public requests during repeat submit', async () => {
 const completed = { merged: {}, total: 0, successfulSources: 1, failedSources: 0 }
 let finish!: (result: typeof completed) => void
 state.panSearch.mockImplementation(() => new Promise(resolve => { finish = resolve }))
 state.fetch.mockResolvedValue({ ok: true, json: async () => ({ results: [] }) })
 const wrapper = mount(Page, { global: { stubs: searchStubs } })
 try {
  await wrapper.get('.gs-page-tabs button:nth-child(2)').trigger('click')
  wrapper.vm.setQuery('public query')
  const box = wrapper.getComponent({ name: 'PanHubSearchBox' })
  await flushPromises()
  box.vm.$emit('search')
  const firstSignal = state.panSearch.mock.calls[0]?.[0].signal
  box.vm.$emit('search')
  await vi.advanceTimersByTimeAsync(300)

  expect({
   aborted: firstSignal.aborted,
   usage: state.usage.mock.calls,
   streams: state.panSearch.mock.calls.length,
   hotSearches: state.fetch.mock.calls.filter(([url]) => url.endsWith('/hot-searches')).length,
   tmdb: state.fetch.mock.calls.filter(([url]) => url.includes('/tmdb/proxy/search/multi')).length,
  }).toEqual({ aborted: false, usage: [['panHubSearch']], streams: 1, hotSearches: 1, tmdb: 1 })

  finish(completed)
  await flushPromises()
  box.vm.$emit('search')
  expect(state.usage).toHaveBeenCalledTimes(2)
  expect(state.panSearch).toHaveBeenCalledTimes(2)
  finish(completed)
  await flushPromises()
 } finally {
  wrapper.unmount()
 }
})

it('polls acquisition states only in the public tab and keeps at most one read in flight', async () => {
 let finish!: (states: unknown[]) => void
 state.listStates.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
 const wrapper = mount(Page, { global: { stubs: searchStubs } })
 try {
  await vi.advanceTimersByTimeAsync(4100)
  expect(state.listStates).not.toHaveBeenCalled()

  await wrapper.get('.gs-page-tabs button:nth-child(2)').trigger('click')
  await vi.advanceTimersByTimeAsync(4100)
  expect(state.listStates).toHaveBeenCalledTimes(1)
  finish([])
  await vi.advanceTimersByTimeAsync(2000)
  expect(state.listStates).toHaveBeenCalledTimes(2)

  await wrapper.get('.gs-page-tabs button:nth-child(1)').trigger('click')
  await vi.advanceTimersByTimeAsync(4100)
  expect(state.listStates).toHaveBeenCalledTimes(2)
 } finally {
  wrapper.unmount()
 }
})

it('windows 6000 public links and keeps the last link reachable', async () => {
 const links = Array.from({ length: 6000 }, (_, index) => ({
  url: `https://pan.quark.cn/s/fixture-${index}`, note: `Result ${index}`, password: '', datetime: '',
 }))
 state.panSearch.mockResolvedValueOnce({ merged: { quark: links }, total: links.length, successfulSources: 1, failedSources: 0 })
 state.fetch.mockResolvedValue({ ok: true, json: async () => ({ results: [] }) })
 const wrapper = mount(Page, { attachTo: document.body, global: { stubs: { ...searchStubs, PanHubResultGroup: false } } })
 try {
  await wrapper.get('.gs-page-tabs button:nth-child(2)').trigger('click')
  wrapper.vm.setQuery('fixture')
  await vi.advanceTimersByTimeAsync(310)
  expect(wrapper.get('.ph-group-count').text()).toContain('6000')
  expect(wrapper.findAll('.ph-card').length).toBeLessThan(100)
  expect(wrapper.get('.ph-card-title').text()).toBe('Result 0')

  const scroller = wrapper.get<HTMLElement>('.gs-page-body')
  const grid = wrapper.get<HTMLElement>('.ph-group-grid').element
  grid.style.setProperty('--gs-grid-min', '260px')
  grid.style.setProperty('--gs-link-height', '176px')
  grid.style.rowGap = '14px'
  Object.defineProperties(scroller.element, {
   clientHeight: { value: 600 },
   getBoundingClientRect: { value: () => ({ top: 0, bottom: 600 }) },
  })
  Object.defineProperties(grid, {
   clientWidth: { value: 820 },
   getBoundingClientRect: { value: () => ({ top: 40 - scroller.element.scrollTop }) },
  })
  scroller.element.scrollTop = (6000 / 3) * 190 - 560
  await scroller.trigger('scroll')
  await vi.advanceTimersByTimeAsync(20)
  expect(wrapper.findAll('.ph-card').length).toBeLessThan(100)
  expect(wrapper.findAll('.ph-card-title').at(-1)?.text()).toBe('Result 5999')
  expect(wrapper.findAll('.ph-card-link').at(-1)?.attributes('href')).toBe(links.at(-1)?.url)
 } finally {
  wrapper.unmount()
 }
})
