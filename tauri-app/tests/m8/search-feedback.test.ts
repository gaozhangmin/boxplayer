import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
const state=vi.hoisted(()=>({search:vi.fn(),toast:vi.fn(),panSearch:vi.fn(),fetch:vi.fn()}))
vi.mock('@/features/media/electron/store',()=>({useAppStore:()=>({}),useSettingStore:()=>({})}))
vi.mock('@/features/media/electron/utils/globalSearch',async original=>({...await original<any>(),searchAllDrives:state.search}))
vi.mock('@/features/media/electron/utils/message',()=>({default:{error:state.toast}}))
vi.mock('@/features/media/electron/services/mediaAcquisition/client',()=>({listMediaAcquisitionStates:async()=>[]}))
vi.mock('@/features/media/electron/i18n',()=>({t:(key:string)=>key}))
vi.mock('@/features/media/electron/config',()=>({default:{BOXPLAYER_API_URL:'https://fixture.invalid'}}))
vi.mock('@/features/media/electron/utils/usageLimit',()=>({checkAndIncrement:()=>({allowed:true})}))
vi.mock('@/features/media/electron/utils/panHubSearch',()=>({createPanHubFetch:()=>state.fetch,searchPanHubStream:state.panSearch}))
vi.mock('@/features/intelligence/streamFetch',()=>({intelligenceFetch:state.fetch}))
import Page from '@/features/media/electron/layout/PageGlobalSearch.vue'
import {GlobalSearchError} from '@/features/media/electron/utils/globalSearch'
beforeEach(()=>{vi.useFakeTimers();for(const name of ['localStorage','sessionStorage']){const data=new Map<string,string>();vi.stubGlobal(name,{getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>data.set(key,value),removeItem:(key:string)=>data.delete(key)})}vi.clearAllMocks()})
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
