import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
const state = vi.hoisted(() => ({
 search: vi.fn(), toast: vi.fn(), panSearch: vi.fn(), fetch: vi.fn(), listStates: vi.fn(), usage: vi.fn(),
 openSources: vi.fn(),
}))
vi.mock('@/features/media/electron/store',()=>({useAppStore:()=>({}),useSettingStore:()=>({})}))
vi.mock('@/features/media/electron/utils/globalSearch',async original=>({...await original<any>(),searchAllDrives:state.search}))
vi.mock('@/features/media/electron/utils/message',()=>({default:{error:state.toast}}))
vi.mock('@/features/media/electron/services/mediaAcquisition/client', () => ({ listMediaAcquisitionStates: state.listStates }))
vi.mock('@/platform/native', async original => ({...await original<any>(),openWindow:state.openSources}))
vi.mock('@/stores/fileSources', async () => {
 const {reactive}=await import('vue')
 const store=reactive({accounts:[],snapshot:{localFolders:[]},sourceListState:'ready',refresh:vi.fn(async()=>{})})
 return {useFileSourcesStore:()=>store}
})
import {useFileSourcesStore} from '@/stores/fileSources'
import type {Account} from '@/features/sources/contracts'
const fixtureSources=useFileSourcesStore()
const sourceAccount=(id:string,providerId:Account['providerId']='onedrive',baseUrl='http://fixture.invalid'):Account=>({id,providerId,baseUrl,name:id,authOrigins:[]})

vi.mock('@/features/media/electron/i18n',()=>({t:(key:string)=>key}))
vi.mock('@/features/media/electron/config',()=>({default:{BOXPLAYER_API_URL:'https://fixture.invalid'}}))
vi.mock('@/features/media/electron/utils/usageLimit',()=>({checkAndIncrement:state.usage}))
vi.mock('@/features/media/electron/utils/panHubSearch',()=>({createPanHubFetch:()=>state.fetch,searchPanHubStream:state.panSearch}))
vi.mock('@/features/intelligence/streamFetch',()=>({intelligenceFetch:state.fetch}))
import Page from '@/features/media/electron/layout/PageGlobalSearch.vue'
import {GlobalSearchError} from '@/features/media/electron/utils/globalSearch'
beforeEach(()=>{vi.useFakeTimers();for(const name of ['localStorage','sessionStorage']){const data=new Map<string,string>();vi.stubGlobal(name,{getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>data.set(key,value),removeItem:(key:string)=>data.delete(key)})}vi.clearAllMocks()})
beforeEach(() => {
 fixtureSources.accounts = [sourceAccount('fixture','onedrive','http://initial.invalid')]
 fixtureSources.sourceListState='ready';fixtureSources.snapshot.localFolders=[];state.openSources.mockReset().mockResolvedValue(undefined)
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
 await wrapper.get('[role="status"] button').trigger('click');await flushPromises();expect(state.search).toHaveBeenCalledTimes(2);expect(wrapper.find('.gs-search-notice').exists()).toBe(false);expect(wrapper.get('[role="status"]').text()).toContain('search.noResults');wrapper.unmount()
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
 reject(Error('raw server detail'));await flushPromises();expect(wrapper.find('.gs-public-notice').exists()).toBe(false);expect(wrapper.text()).not.toContain('raw server detail');wrapper.unmount()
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
  fixtureSources.accounts = [sourceAccount('fixture','onedrive','http://replacement.invalid')]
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
  fixtureSources.accounts = [sourceAccount('fixture','onedrive','http://replacement.invalid')]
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


it('submits without losing typing focus, respects IME/modifiers/dialogs, and opens the first result only once', async () => {
 state.search.mockResolvedValue([searchFixture(1), searchFixture(2)])
 const wrapper = mount(Page, { attachTo: document.body, global: { stubs: { ...searchStubs, PanHubSearchBox: false } } })
 const opened = vi.fn()
 window.addEventListener('boxplayer:search-open-result', opened)
 try {
  const input = wrapper.get<HTMLInputElement>('.ph-box-input')
  input.element.focus()
  await input.setValue('影')
  await input.trigger('keydown', { key: 'Enter' })
  await vi.advanceTimersByTimeAsync(300)
  expect(state.search).not.toHaveBeenCalled()
  expect(wrapper.get('.ph-box-btn-search').attributes('disabled')).toBeDefined()
  expect(wrapper.text()).toContain('search.minChars')

  await input.trigger('compositionstart')
  input.element.value = '影院'
  input.element.dispatchEvent(new Event('input', { bubbles: true }))
  await input.trigger('keydown', {key:'Enter', isComposing:true, keyCode:229})
  await vi.advanceTimersByTimeAsync(310)
  expect(state.search).not.toHaveBeenCalled()
  await input.trigger('compositionend')
  await input.trigger('keydown', {key:'Enter'})
  await flushPromises()
  expect(state.search.mock.calls.map(([q]) => q)).toEqual(['影院'])
  expect(document.activeElement).toBe(input.element)
  await input.trigger('keydown', {key:'ArrowDown', ctrlKey:true})
  await input.trigger('keydown', {key:'ArrowUp', metaKey:true})
  expect(wrapper.get('.gs-key-guide [aria-live]').text()).toBe('')
  for (const k of [{key:'ArrowDown',isComposing:true},{key:'Enter',keyCode:229}]) await input.trigger('keydown',k)
  expect(opened).not.toHaveBeenCalled()
  const dialog = document.createElement('div')
  dialog.setAttribute('role','dialog')
  wrapper.element.appendChild(dialog)
  dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))
  dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))
  expect(opened).not.toHaveBeenCalled()
  dialog.remove()
  await input.trigger('keydown',{key:'ArrowDown'})
  expect(wrapper.get('.gs-key-guide [aria-live]').text()).toBe('Result 1')
  await input.trigger('keydown',{key:'Enter'})
  expect(opened.mock.calls.map(([e])=>e.detail.id)).toEqual(['1'])
  expect(input.element.value).toBe('影院')
  const first = wrapper.get<HTMLElement>('.gs-result-open[tabindex="0"]')
  first.element.focus()
  await first.trigger('keydown',{key:'ArrowDown'})
  await flushPromises()
  expect(document.activeElement?.textContent).toBe('Result 2')
  await wrapper.get('.gs-result-open[tabindex="0"]').trigger('click')
  expect(opened.mock.calls.map(([e])=>e.detail.id)).toEqual(['1','2'])
 } finally {
  window.removeEventListener('boxplayer:search-open-result', opened)
  wrapper.unmount()
 }
})

it.each(['local','panhub'] as const)('keeps a stopped %s search distinct from a completed empty one and restarts explicitly', async mode => {
 state.search.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue([])
 state.panSearch.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue({merged:{},total:0,failedSources:0,successfulSources:1})
 state.fetch.mockResolvedValue({ok:true,json:async()=>({results:[]})})
 const wrapper=mount(Page,{global:{stubs:{...searchStubs,PanHubSearchBox:false}}})
 try {
  if(mode==='panhub')await wrapper.findAll('.gs-page-tab')[1]!.trigger('click')
  await wrapper.get('input').setValue('not in library')
  await vi.advanceTimersByTimeAsync(301)
  const run=mode==='panhub'?state.panSearch:state.search
  expect(run).toHaveBeenCalledTimes(1)
  await wrapper.get('.ph-box-btn-stop').trigger('click')
  expect(wrapper.get('.gs-stopped-notice').text()).toContain('search.stopped')
  expect(wrapper.text()).not.toContain('search.noResults')
  expect(wrapper.find('.ph-empty-section').exists()).toBe(false)
  await vi.advanceTimersByTimeAsync(800)
  expect(run).toHaveBeenCalledTimes(1)
  await wrapper.get('.gs-stopped-notice button').trigger('click')
  await flushPromises()
  expect(run).toHaveBeenCalledTimes(2)
  expect(wrapper.find('.gs-stopped-notice').exists()).toBe(false)
  expect(wrapper.text()).toContain(mode==='panhub'?'search.noPanHubTitle':'search.noResults')
 } finally {wrapper.unmount()}
})

it.each([
 ['unavailable',0,2,0,'search.sourcesUnavailable'],
 ['partial',1,1,1,'search.publicIncomplete'],
 ['incomplete without hits',1,1,0,'search.publicIncomplete'],
] as const)('distinguishes public %s state from no matches; one user retry recovers', async (_label,successfulSources,failedSources,total,notice)=>{
 const merged=total?{quark:[{url:'https://fixture.invalid/link',note:'fixture',datetime:'',password:''}]}:{}
 state.panSearch.mockResolvedValueOnce({merged,total,successfulSources,failedSources}).mockResolvedValueOnce({merged:{},total:0,successfulSources:1,failedSources:0})
 state.fetch.mockResolvedValue({ok:true,json:async()=>({results:[]})})
 const wrapper=mount(Page,{global:{stubs:searchStubs}})
 try{
  await wrapper.findAll('.gs-page-tab')[1]!.trigger('click');wrapper.vm.setQuery('film')
  await vi.advanceTimersByTimeAsync(310)
  expect(wrapper.get('.gs-public-notice [role="status"]').text()).toBe(notice)
  expect(wrapper.find('.ph-empty-section').exists()).toBe(false)
  expect(wrapper.find('.ph-results-section').exists()).toBe(Boolean(total))
  await wrapper.get('.gs-public-notice button').trigger('click');await flushPromises()
  expect(state.usage).toHaveBeenCalledTimes(2);expect(state.panSearch).toHaveBeenCalledTimes(2)
  expect(wrapper.find('.gs-public-notice').exists()).toBe(false)
  expect(wrapper.get('.ph-empty-section').text()).toContain('search.noPanHubTitle')
 }finally{wrapper.unmount()}
})

it('explains a denied public query once in place without fetching, claiming zero results or discarding the query', async()=>{
 state.usage.mockReturnValue({allowed:false,message:'Daily limit reached'})
 const wrapper=mount(Page,{global:{stubs:{...searchStubs,PanHubSearchBox:false}}})
 try{
  await wrapper.findAll('.gs-page-tab')[1]!.trigger('click');await wrapper.get('input').setValue('film')
  await vi.advanceTimersByTimeAsync(310)
  expect(wrapper.get('.gs-public-notice [role="status"]').text()).toBe('Daily limit reached')
  expect(state.panSearch).not.toHaveBeenCalled();expect(state.fetch).not.toHaveBeenCalled()
  expect(wrapper.find('.ph-empty-section').exists()).toBe(false);expect(wrapper.find('.ph-hero-row').exists()).toBe(false)
  expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('film')
  await wrapper.get('input').setValue('')
  expect(wrapper.find('.gs-public-notice').exists()).toBe(false);expect(wrapper.find('.ph-hero-row').exists()).toBe(true)
 }finally{wrapper.unmount()}
})


it.each([
 ['empty',[],false,'none'],
 ['membership only',[sourceAccount('session','boxplayer')],false,'none'],
 ['local folders only',[],true,'browseOnly'],
 ['non-searchable network shares',[sourceAccount('share','smb'),sourceAccount('dav','webdav')],false,'browseOnly'],
] as const)('does not report no matches or run a search for %s; opens the general source manager', async (_scenario,accounts,local,expected) => {
 fixtureSources.accounts=[...accounts]
 if(local)fixtureSources.snapshot.localFolders=[{id:'fixture-folder',name:'Movies'}]
 const w=mount(Page,{global:{stubs:{...searchStubs,PanHubSearchBox:false}}})
 try{
  await w.get('input').setValue('fixture')
  await w.get('input').trigger('keydown',{key:'Enter'})
  await vi.advanceTimersByTimeAsync(400)
  expect(w.get('.gs-scope-state').attributes('data-scope')).toBe(expected)
  expect(w.get('.ph-box-btn-search').attributes()).toHaveProperty('disabled')
  expect(w.text()).not.toContain('search.noResults')
  expect(state.search).not.toHaveBeenCalled()
  await w.get('.gs-scope-state button').trigger('click');await flushPromises()
  expect(state.openSources.mock.calls).toEqual([['sources','shares']])
  expect(w.get<HTMLInputElement>('input').element.value).toBe('fixture')
 }finally{w.unmount()}
})

it('distinguishes loading and failed identity lookup, keeps a draft, resumes exactly once on add, and clears a removed last source',async()=>{
 fixtureSources.accounts=[]
 fixtureSources.sourceListState='loading'
 state.search.mockResolvedValueOnce([]).mockResolvedValueOnce([searchFixture(9)])
 state.openSources.mockRejectedValueOnce(Error('private backend detail'))
 const w=mount(Page,{global:{stubs:{...searchStubs,PanHubSearchBox:false}}})
 try{
  await w.get('input').setValue('film')
  await vi.advanceTimersByTimeAsync(400)
  expect(w.get('[role="status"]').attributes('aria-label')).toBe('search.checkSources')
  expect(w.find('.gs-scope-state').exists()).toBe(false)
  fixtureSources.sourceListState='error';await flushPromises()
  expect(w.get('.gs-scope-state').attributes('data-scope')).toBe('error')
  await w.get('.gs-scope-state button').trigger('click')
  expect(fixtureSources.refresh).toHaveBeenCalledOnce()
  fixtureSources.sourceListState='ready';await flushPromises()
  expect(w.get('.gs-scope-state').attributes('data-scope')).toBe('none')
  await w.get('.gs-scope-state button').trigger('click');await flushPromises()
  expect(w.get('.gs-source-action-error').text()).toBe('search.sourceManagerFailed')
  expect(w.text()).not.toContain('private backend detail')
  expect(state.search).not.toHaveBeenCalled()
  fixtureSources.accounts=[sourceAccount('film-server','jellyfin')]
  await flushPromises();await vi.advanceTimersByTimeAsync(310)
  expect(state.search.mock.calls.map(([q])=>q)).toEqual(['film'])
  expect(w.find('.gs-scope-state').exists()).toBe(false)
  expect(w.get('.gs-page-status').text()).toBe('search.noResults')
  await w.get('input').setValue('movie');await vi.advanceTimersByTimeAsync(310)
  expect(w.get('.gs-page-result-name').text()).toBe('Result 9')
  fixtureSources.accounts=[];await flushPromises()
  expect(w.find('.gs-page-result-name').exists()).toBe(false)
  expect(w.get('.gs-scope-state').attributes('data-scope')).toBe('none')
  expect(w.get<HTMLInputElement>('input').element.value).toBe('movie')
 }finally{w.unmount()}
})
