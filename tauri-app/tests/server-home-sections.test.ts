import {beforeEach,expect,it,vi} from 'vitest'
import {mount,flushPromises,type DOMWrapper} from '@vue/test-utils'
import {createPinia} from 'pinia'
import {h,KeepAlive,nextTick,reactive,ref} from 'vue'
import {useFileSourcesStore} from '@/stores/fileSources'
import {useLibraryNavigation} from '@/stores/libraryNavigation'
import {serverItemRoute} from '@/features/servers/itemRoute'
import ServerHomeSections from '@/features/servers/ServerHomeSections.vue'
import ServerHomeShelfRows, { type ServerHomeRow } from '@/features/servers/ServerHomeShelfRows.vue'
import HomeShelfViewport from '@/features/library/electron/HomeShelfViewport.vue'
import UnifiedMediaRow from '@/features/library/electron/UnifiedMediaRow.vue'
import {browseServer,collectEpisodeQueue,normalizeItem,type ServerItem,type ServerPage} from '@/features/servers/workspace'
import {createServerHomeRequestQueue} from '@/features/servers/homeRequests'
import {preferenceKey,readPreferences} from '@/features/servers/preferences'
import {serverArtwork} from '@/features/sources/serverMetadata'
vi.mock('@/features/sources/serverMetadata',async original=>({
 ...await original<typeof import('@/features/sources/serverMetadata')>(),serverArtwork:vi.fn()
}))
vi.mock('@/features/servers/itemRoute',async original=>{
 const routes = await original<typeof import('@/features/servers/itemRoute')>()
 return {...routes,serverItemRoute:vi.fn(routes.serverItemRoute)}
})
vi.mock('@/features/servers/workspace',async original=>{
 const workspace=await original<typeof import('@/features/servers/workspace')>()
 return {...workspace,collectEpisodeQueue:vi.fn(workspace.collectEpisodeQueue),browseServer:vi.fn(async(_account,route)=>({items:route.kind==='root'?[{id:'lib',name:'Library',isDirectory:true}]:[{id:'movie',name:'Film',kind:'movie',year:'2026',genres:[],isDirectory:false,playable:true}]}))}
})
const { play, playMany } = vi.hoisted(() => ({ play: vi.fn(), playMany: vi.fn() }))
vi.mock('@/features/library/catalog',()=>({useVideoCatalog:()=>({play,playMany})}))
vi.mock('@/features/sources/mediaServer',async original=>({...await original<typeof import('@/features/sources/mediaServer')>(),serverFavorite:vi.fn()}))
const account={id:'server',providerId:'jellyfin' as const,name:'Living Room',baseUrl:'https://server.test',authOrigins:['https://server.test'],userId:'user'}
beforeEach(()=>{const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)});vi.clearAllMocks()})
const viewportStub={template:'<div><slot/></div>',mounted(){(this as unknown as {$emit: (name:string,visible:boolean)=>void}).$emit('visible',true)}}
function mockVisibleArtwork() {
 vi.stubGlobal('IntersectionObserver', class {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
   queueMicrotask(() => this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver))
  }
  unobserve() {}
  disconnect() {}
 })
}
function media(id:string,name:string){return normalizeItem({Id:id,Name:name,Type:'Movie'},false)}
it('keeps source cards and hidden favorites available on Favorites while Home respects hiding',async()=>{
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:[],favorites:[{key:'hidden',title:'Hidden',hiddenOnHome:true,route:{kind:'category',category:'movies',title:'Movies'}}]}))
 const wrapper=mount(ServerHomeSections,{props:{accounts:[account],favoritesOnly:true},global:{plugins:[createPinia()],stubs:{ServerArtwork:true,SourceCardMenu:true,SourceManager:true,ServerRating:true,ServerShare:true}}});await flushPromises()
 expect(wrapper.text()).toContain('Hidden');await wrapper.get('.server-source-card').trigger('click')
 expect(wrapper.emitted('navigate')?.at(-1)).toEqual([account.id,{kind:'root',title:'媒体库'}])
 await wrapper.setProps({favoritesOnly:false});await flushPromises();expect(wrapper.text()).not.toContain('Hidden');wrapper.unmount()
})
it('renders a saved cover on the server source card and clears it when reset', async () => {
 const pinia = createPinia()
 const sources = useFileSourcesStore(pinia)
 sources.accounts = [account]
 sources.preferences.covers[account.id] = 'https://images.example.test/cover.png'
 const wrapper = mount(ServerHomeSections, {
  props: { accounts: [account], favoritesOnly: true },
  global: { plugins: [pinia] },
 })
 await flushPromises()
 expect(wrapper.get('.server-source-card img').attributes('src')).toBe('https://images.example.test/cover.png')
 delete sources.preferences.covers[account.id]
 await flushPromises()
 expect(wrapper.find('.server-source-card img').exists()).toBe(false)
 wrapper.unmount()
})
it('Home row management changes Home independently of category favorites',async()=>{
 const wrapper=mount(ServerHomeSections,{props:{accounts:[account],manager:true},global:{plugins:[createPinia()],stubs:{ServerArtwork:true,SourceCardMenu:true,SourceManager:true,ServerRating:true,ServerShare:true}}});await flushPromises()
 const label=wrapper.findAll('label').find(label=>label.text().includes('电影'))!;await label.get('input').setValue(true);await flushPromises()
 expect(readPreferences(account.id).home).toContain('movies');expect(readPreferences(account.id).favorites).toEqual([])
 expect(browseServer).toHaveBeenCalledWith(account,{kind:'root',title:'媒体库'},expect.objectContaining({limit:100}));wrapper.unmount()
})
it('projects each discovered Home library once while preserving sidebar route order', async () => {
 const accounts = Array.from({ length: 12 }, (_, index) => ({...account, id: 'projection-' + index, name: 'Server ' + index}))
 const home = Array.from({ length: 20 }, (_, index) => 'library:collection-' + index).reverse()
 const browse = vi.mocked(browseServer)
 for (const source of accounts) {
  localStorage.setItem(preferenceKey(source.id), JSON.stringify({version:1, home, favorites:[]}))
 }
 const complete = new Map<string, (page: ServerPage) => void>()
 const fallback = browse.getMockImplementation()!
 browse.mockImplementation((source, route, options) => route.kind === 'root'
  ? new Promise(resolve => complete.set(source.id, resolve))
  : fallback(source, route, options))
 const pinia = createPinia()
 const wrapper = mount(ServerHomeSections, {
  props:{accounts, hideFavorites:true},
  global:{plugins:[pinia], stubs:{HomeShelfViewport:true}},
 })
 try {
  const navigation = useLibraryNavigation(pinia)
  for (const source of accounts) {
   await flushPromises()
   const resolve = complete.get(source.id)
   expect(resolve).toBeTypeOf('function')
   resolve!({items:home.slice().reverse().map(key => ({
    ...media(key.slice('library:'.length), source.name + ' ' + key), isDirectory:true, kind:'folder', libraryType:'movies',
   })), total:home.length})
  }
  await flushPromises()
  expect(navigation.serverMenus.map(menu => menu.id))
   .toEqual(accounts.flatMap(source => home.map(key => source.id + ':' + key)))
  expect(navigation.serverMenus[0]?.route).toMatchObject({kind:'category', id:'collection-19', libraryId:'collection-19'})
  expect(wrapper.emitted('items')?.at(-1)?.[0]).toEqual(expect.arrayContaining([
   expect.objectContaining({id:accounts[11]!.id+':library:collection-19'}),
  ]))
  expect(serverItemRoute).toHaveBeenCalledTimes(240)
 } finally {
  wrapper.unmount()
  browse.mockImplementation(fallback)
 }
})
it('does not restart an unchanged account refresh and releases loading on the discovery deadline', async () => {
 vi.useFakeTimers()
 const browse = vi.mocked(browseServer)
 browse.mockImplementationOnce((_account,_route,options) => new Promise((_resolve,reject) => {
  options?.signal?.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true})
 }))
 const wrapper=mount(ServerHomeSections,{props:{accounts:[account],manager:true},global:{plugins:[createPinia()]}})
 try {
  await wrapper.setProps({accounts:[{...account}]})
  expect(browse).toHaveBeenCalledTimes(1)
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([true])
  await vi.advanceTimersByTimeAsync(12000)
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([false])
  expect(wrapper.get('[role="alert"]').text()).toContain('服务器请求超时')
 } finally {
  wrapper.unmount()
  vi.useRealTimers()
 }
})

it('passes the server-only resume position when playing a home card', async () => {
 const plex = { ...account, providerId: 'plex' as const }
 localStorage.setItem(preferenceKey(plex.id), JSON.stringify({ version: 1, home: ['resume'], favorites: [] }))
 vi.mocked(browseServer).mockResolvedValueOnce({ items: [] })
 vi.mocked(browseServer).mockResolvedValueOnce({ items: [normalizeItem({
  ratingKey: 'resume', type: 'movie', title: 'Resume film', duration: 60000, viewOffset: 15321,
 }, true)] })
 const wrapper = mount(ServerHomeSections, {
  props: { accounts: [plex], hideFavorites: true },
  global: { plugins: [createPinia()], stubs: { HomeShelfViewport: viewportStub } },
 })
 try {
  await flushPromises()
  await wrapper.get('.media-card').trigger('click')
  await vi.waitFor(() => expect(playMany).toHaveBeenCalledWith([
   expect.objectContaining({ sourceId: plex.id, fileId: 'resume', serverResume: { position: 15.321, duration: 60 } }),
  ], 'play'))
 } finally {
  wrapper.unmount()
 }
})

it('opens a series shelf card in the same detail route as server browsing',async()=>{
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:['latest'],favorites:[]}))
 vi.mocked(browseServer).mockResolvedValueOnce({items:[]})
 const {normalizeItem}=await import('@/features/servers/workspace')
 vi.mocked(browseServer).mockResolvedValueOnce({items:[normalizeItem({Id:'series',Name:'A series',Type:'Series',IsFolder:true},false)]})
 const wrapper=mount(ServerHomeSections,{props:{accounts:[account],hideFavorites:true},global:{plugins:[createPinia()],stubs:{HomeShelfViewport:{template:"<div><slot/></div>"}}}})
 await flushPromises()
 expect(wrapper.emitted('content')?.at(-1)).toEqual([true])
 await wrapper.get('.media-card').trigger('click')
 await vi.waitFor(()=>expect(wrapper.emitted('navigate')?.at(-1)).toEqual([account.id,{kind:'detail',id:'series',title:'A series'}]))
 wrapper.unmount()
})

it('keeps failed server requests in shelves with a retry instead of a top-level alert', async () => {
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({version:1,home:['latest'],favorites:[]}))
 const browse = vi.mocked(browseServer)
 browse.mockRejectedValueOnce(new Error('root timeout')).mockRejectedValueOnce(new Error('shelf timeout'))
 const wrapper = mount(ServerHomeSections, {props:{accounts:[account],hideFavorites:true},global:{
  plugins:[createPinia()],stubs:{HomeShelfViewport:{template:'<div><slot/></div>'}}
 }})
 await flushPromises()
 expect(wrapper.find('[role="alert"]').exists()).toBe(false)
 expect(wrapper.text()).not.toContain('root timeout')
 expect(wrapper.get('.shelf-error').text()).toContain('shelf timeout')
 let finishRetry!: () => void
 const retryPending = new Promise<void>(resolve => { finishRetry = resolve })
 browse.mockImplementationOnce(async () => {
  await retryPending
  return {items:[]}
 })
 const retry = wrapper.get<HTMLButtonElement>('button[aria-label="重试"]')
 expect(retry.find('.home-refresh-arrow').exists()).toBe(true)
 await retry.trigger('click')
 expect(retry.element.disabled).toBe(true)
 expect(retry.attributes('aria-busy')).toBe('true')
 expect(retry.find('.home-refresh-spinner').exists()).toBe(true)
 expect(wrapper.get('.shelf-error').text()).toContain('shelf timeout')
 await retry.trigger('click')
 expect(browse).toHaveBeenCalledTimes(3)
 finishRetry()
 await flushPromises()
 expect(browse).toHaveBeenCalledTimes(3)
 expect(browse.mock.calls.at(-1)?.[1].category).toBe('latest')
 expect(wrapper.find('.home-refresh-spinner').exists()).toBe(false)
 wrapper.unmount()
})

it('shows a server-specific retry shelf if discovery fails without any failed content shelves', async () => {
 vi.mocked(browseServer).mockRejectedValueOnce(new Error('discovery timeout'))
 const wrapper = mount(ServerHomeSections,{props:{accounts:[account],hideFavorites:true},global:{plugins:[createPinia()]}})
 await flushPromises()
 expect(wrapper.find('[role="alert"]').exists()).toBe(false)
 expect(wrapper.get('.shelf-error').text()).toContain('discovery timeout')
 expect(wrapper.text()).toContain(account.name)
 expect(wrapper.find('button[aria-label="重试"]').exists()).toBe(true)
 wrapper.unmount()
})

it('loads sections for the unified lead even when per-account rows are disabled', async () => {
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:[],favorites:[]}))
 const browse=vi.mocked(browseServer)
 const {normalizeItem}=await import('@/features/servers/workspace')
 browse.mockResolvedValueOnce({items:[]})
  .mockResolvedValueOnce({items:[normalizeItem({Id:'resume',Type:'Movie',Name:'Resume',RunTimeTicks:600000000,UserData:{PlaybackPositionTicks:150000000}},false)]})
  .mockResolvedValueOnce({items:[normalizeItem({Id:'latest',Type:'Movie',Name:'Recent'},false)]})
 const wrapper=mount(ServerHomeSections,{props:{accounts:[account],unifiedLead:true,hideFavorites:true},global:{plugins:[createPinia()]},slots:{
  lead:'<div class="lead">{{ params.kind }} {{ params.cards.map(card => card.title).join(",") }}</div>'
 }})
 await flushPromises()
 expect(browse.mock.calls.map(call=>call[1].category)).toEqual([undefined,'resume','latest'])
 expect(wrapper.get('.lead').text()).toBe('resume Resume')
 wrapper.unmount()
})

it('shows ready shelves while another server and a sibling shelf are still loading', async () => {
 const slow={...account,id:'slow',name:'Slow Room',baseUrl:'https://slow.test'}
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:['latest','nextup'],favorites:[]}))
 localStorage.setItem(preferenceKey(slow.id),JSON.stringify({version:1,home:['latest'],favorites:[]}))
 const browse=vi.mocked(browseServer)
 vi.useFakeTimers()
 browse.mockImplementation(async (source,route)=>{
  if(source.id===slow.id||route.category==='nextup') return new Promise<ServerPage>(()=>{})
  return {items:route.kind==='root'?[]:[media('fast','Already available')]}
 })
 const wrapper=mount(ServerHomeSections,{props:{accounts:[account,slow],hideFavorites:true},global:{
  plugins:[createPinia()],stubs:{HomeShelfViewport:viewportStub}
 }})
 try{
  await flushPromises()
  expect(wrapper.text()).toContain('Already available')
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([true])
  expect(wrapper.find('.home-refresh-spinner').exists()).toBe(true)
  await vi.advanceTimersByTimeAsync(12000)
  expect(wrapper.text()).toContain('Already available')
  expect(wrapper.text()).toContain('服务器请求超时')
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([false])
 }finally{wrapper.unmount();browse.mockReset();vi.useRealTimers()}
})

it('keeps a ready shelf and its cards stable when a sibling publishes or retries', async () => {
 const browse = vi.mocked(browseServer)
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({ version: 1, home: ['latest', 'nextup'], favorites: [] }))
 let rejectSibling!: (error: Error) => void
 const sibling = new Promise<ServerPage>((_, reject) => { rejectSibling = reject })
 browse.mockImplementationOnce(async () => ({ items: [] }))
  .mockImplementationOnce(async () => ({ items: [media('ready', 'Ready film')] }))
  .mockImplementationOnce(() => sibling)
 const wrapper = mount(ServerHomeSections, {
  props: { accounts: [account], hideFavorites: true },
  global: { plugins: [createPinia()], stubs: { HomeShelfViewport: viewportStub } },
 })
 const rows = () => wrapper.findAllComponents(UnifiedMediaRow)
 try {
  await flushPromises()
  const first = rows().find(row => row.props('row').key === account.id + ':latest')!
  const projection = first.props('row')
  expect(projection.cards[0]?.title).toBe('Ready film')
  rejectSibling(new Error('Fixture shelf failure'))
  await flushPromises()
  expect(wrapper.get('.shelf-error').text()).toContain('Fixture shelf failure')
  expect(first.props('row')).toBe(projection)

  browse.mockResolvedValueOnce({ items: [media('next', 'Recovered film')] })
  await wrapper.get('button[aria-label="重试"]').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('Recovered film')
  expect(first.props('row')).toBe(projection)

  await first.get('.media-card').trigger('click')
  await vi.waitFor(() => expect(wrapper.emitted('navigate')?.at(-1)).toEqual([
   account.id, { kind: 'detail', id: 'ready', title: 'Ready film' },
  ]))
 } finally {
  wrapper.unmount()
 }
})

it('bounds a 12-server refresh and still publishes healthy shelves while one source is slow', async () => {
 const accounts=Array.from({length:12},(_,index)=>({...account,id:`server-${index}`,name:`Room ${index}`}))
 const libraries=Array.from({length:8},(_,index)=>normalizeItem({Id:`lib-${index}`,Name:`Library ${index}`,Type:'CollectionFolder',IsFolder:true},false,true))
 for(const source of accounts){
  localStorage.setItem(preferenceKey(source.id),JSON.stringify({version:1,home:libraries.map(library=>`library:${library.id}`),favorites:[]}))
 }
 const browse=vi.mocked(browseServer)
 const activeBySource=new Map<string,number>()
 let active=0, peak=0, sourcePeak=0
 vi.useFakeTimers()
 browse.mockImplementation(async (source,route)=>{
  const sourceActive=(activeBySource.get(source.id)??0)+1
  activeBySource.set(source.id,sourceActive)
  peak=Math.max(peak,++active)
  sourcePeak=Math.max(sourcePeak,sourceActive)
  try{
   await new Promise(resolve=>setTimeout(resolve,source.id==='server-0'?1000:40))
   if(route.kind==='root')return {items:libraries}
   if(source.id==='server-1'&&route.id==='lib-1')throw new Error('Fixture HTTP 503')
   return {items:[media(`${source.id}:${route.id}`,`Film from ${source.name}`)]}
  }finally{
   active--
   activeBySource.set(source.id,(activeBySource.get(source.id)??0)-1)
  }
 })
 const wrapper=mount(ServerHomeSections,{props:{accounts,hideFavorites:true},global:{
  plugins:[createPinia()],stubs:{HomeShelfViewport:viewportStub}
 }})
 try{
  expect(browse.mock.calls.map(([,route])=>route.kind)).toEqual(Array(4).fill('root'))
  await vi.advanceTimersByTimeAsync(400)
  expect(wrapper.text()).toContain('Film from Room 1')
  expect(wrapper.text()).not.toContain('Film from Room 0')
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([true])
  await vi.advanceTimersByTimeAsync(6000)
  expect(wrapper.text()).toContain('Fixture HTTP 503')
  expect(wrapper.text()).toContain('Film from Room 0')
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([false])
  expect(browse).toHaveBeenCalledTimes(108)
  expect({peak,sourcePeak}).toEqual({peak:6,sourcePeak:2})
 }finally{wrapper.unmount();browse.mockReset();vi.useRealTimers()}
}, 15000)

it('alternates eligible visible previews and background discovery under sustained demand', async () => {
 const controller = new AbortController()
 const request = createServerHomeRequestQueue(controller.signal)
 const outstanding = new Map<string, (page: ServerPage) => void>()
 const started: string[] = []
 const browse = vi.mocked(browseServer)
 const tasks: Promise<ServerPage>[] = []
 browse.mockImplementation(async source => {
  started.push(source.id)
  return new Promise<ServerPage>(resolve => outstanding.set(source.id, resolve))
 })
 try {
  for (let i=0;i<6;i++) tasks.push(request({...account,id:`active-${i}`},{kind:'category',title:'Active'},24))
  tasks.push(request({...account,id:'directory'},{kind:'root',title:'Directory'},100))
  for (let i=0;i<3;i++) tasks.push(request({...account,id:`visible-${i}`},{kind:'category',title:'Visible'},24,()=> 'visible'))
  expect(started).toHaveLength(6)

  outstanding.get('active-0')!({items:[]})
  await flushPromises()
  expect(started.at(-1)).toBe('visible-0')
  outstanding.get('active-1')!({items:[]})
  await flushPromises()
  expect(started.at(-1)).toBe('directory')
  outstanding.get('directory')!({items:[]})
  await flushPromises()
  expect(started.at(-1)).toBe('visible-1')
 } finally {
  controller.abort()
  await Promise.allSettled(tasks)
  browse.mockReset()
 }
})

it('starts healthy discovery before stalled sources can fill every Home slot with built-in shelves', async () => {
 const accounts=Array.from({length:12},(_,index)=>({...account,id:`mixed-${index}`,name:`Room ${index}`}))
 const stalled=new Set(accounts.slice(0,3).map(source=>source.id))
 const failed=accounts[4]!
 const browse=vi.mocked(browseServer)
 const library=normalizeItem({Id:'healthy-library',Name:'Healthy library',Type:'CollectionFolder',IsFolder:true},false,true)
 for(const source of accounts){
  const home=stalled.has(source.id)?['resume']:['library:healthy-library']
  localStorage.setItem(preferenceKey(source.id),JSON.stringify({version:1,home,favorites:[]}))
 }
 let active=0, directories=0, peak=0, directoryPeak=0, sourcePeak=0
 const activeBySource=new Map<string,number>()
 vi.useFakeTimers()
 browse.mockImplementation(async (source,route,options)=>{
  const root=route.kind==='root'
  const sourceActive=(activeBySource.get(source.id)??0)+1
  activeBySource.set(source.id,sourceActive)
  peak=Math.max(peak,++active)
  if(root)directoryPeak=Math.max(directoryPeak,++directories)
  sourcePeak=Math.max(sourcePeak,sourceActive)
  try{
   if(stalled.has(source.id)){
    const signal=options!.signal!
    await new Promise<never>((_,reject)=>{
     signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
    })
   }
   await new Promise(resolve=>setTimeout(resolve,20))
   if(source.id===failed.id)throw new Error('Fixture HTTP 503')
   return {items:root?[library]:[media(source.id,`Healthy film from ${source.name}`)]}
  }finally{
   active--
   if(root)directories--
   activeBySource.set(source.id,(activeBySource.get(source.id)??0)-1)
  }
 })
 const wrapper=mount(ServerHomeSections,{props:{accounts,hideFavorites:true},global:{
  plugins:[createPinia()],stubs:{HomeShelfViewport:viewportStub}
 }})
 try{
  await vi.advanceTimersByTimeAsync(1000)
  expect(wrapper.text()).toContain('Healthy film from Room 3')
  expect(wrapper.text()).toContain('Healthy film from Room 11')
  expect(wrapper.text()).toContain('Fixture HTTP 503')
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([true])
  expect(browse.mock.calls.filter(([source,route])=>stalled.has(source.id)&&route.kind==='category')).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(12000)
  expect(wrapper.text()).toContain('服务器请求超时')
  expect(wrapper.text()).toContain('Healthy film from Room 11')
  // The deferred third built-in shelf gets its own 12 seconds after admission.
  expect(browse.mock.calls.filter(([source,route])=>stalled.has(source.id)&&route.kind==='category')).toHaveLength(3)
  await vi.advanceTimersByTimeAsync(12000)
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([false])
  expect(browse).toHaveBeenCalledTimes(23)
  expect({peak,directoryPeak,sourcePeak,active}).toEqual({peak:6,directoryPeak:4,sourcePeak:2,active:0})
 }finally{wrapper.unmount();browse.mockReset();vi.useRealTimers()}
})

it.each(['visible','background'] as const)('rotates eligible %s shelves across accounts before running more from the same account',async priority=>{
 const controller=new AbortController()
 const request=createServerHomeRequestQueue(controller.signal)
 const outstanding=new Map<string,(page:ServerPage)=>void>()
 const started:string[]=[]
 const browse=vi.mocked(browseServer)
 browse.mockImplementation((_source,route)=>{
  started.push(route.title)
  return new Promise(resolve=>outstanding.set(route.title,resolve))
 })
 const read=(id:string,title:string)=>request({...account,id},{kind:'category',title},24,()=>priority)
 const initial=Array.from({length:6},(_,index)=>`active-${index}`)
 const tasks=Promise.allSettled([
  ...initial.map(id=>read(id,id)),
  read('a','a-1'),read('a','a-2'),read('a','a-3'),
  read('b','b-1'),read('b','b-2'),read('c','c-1'),
 ])
 try{
  expect(started).toEqual(initial)
  for(const id of initial.slice(0,4)){
   outstanding.get(id)!({items:[]})
   await flushPromises()
  }
  expect(started.slice(initial.length)).toEqual(['a-1','b-1','c-1','a-2'])
 }finally{
  controller.abort()
  await tasks
  browse.mockReset()
 }
})

it('reads selected library shelves on viewport demand and refreshes only the visible ones', async () => {
 const libraries=['first','second','third'].map(id=>normalizeItem({Id:id,Name:id,Type:'CollectionFolder',IsFolder:true},false,true))
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:libraries.map(library=>`library:${library.id}`),favorites:[]}))
 const browse=vi.mocked(browseServer)
 browse.mockImplementation(async (_account,route)=>({items:route.kind==='root'?libraries:[media(route.id!,`Film ${route.id}`)]}))
 const wrapper=mount(ServerHomeSections,{props:{accounts:[account],hideFavorites:true},global:{
  plugins:[createPinia()],stubs:{HomeShelfViewport:{
   name:'HomeShelfViewport',emits:['visible'],template:'<div><slot/></div>',
  }},
 }})
 const viewport=()=>wrapper.findAllComponents({name:'HomeShelfViewport'})
 try{
  await flushPromises()
  expect(viewport()).toHaveLength(3)
  expect(browse.mock.calls.map(([,route])=>route.id)).toEqual([undefined])
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([false])
  viewport()[0]!.vm.$emit('visible',true)
  await flushPromises()
  expect(wrapper.text()).toContain('Film first')
  expect(browse.mock.calls.map(([,route])=>route.id)).toEqual([undefined,'first'])
  viewport()[0]!.vm.$emit('visible',false)
  viewport()[1]!.vm.$emit('visible',true)
  await flushPromises()
  expect(wrapper.text()).toContain('Film second')
  window.dispatchEvent(new Event('boxplayer:server-home-changed'))
  await flushPromises()
  expect(wrapper.text()).toContain('Film first')
  expect(browse.mock.calls.map(([,route])=>route.id)).toEqual([undefined,'first','second',undefined,'second'])
  viewport()[0]!.vm.$emit('visible',true)
  await flushPromises()
  expect(browse.mock.calls.at(-1)?.[1].id).toBe('first')
 }finally{wrapper.unmount();browse.mockReset()}
})

it.each([false, true])('starts a visible preview when earlier rows hold both account slots (nearby=%s)', async (nearby) => {
 const keys = ['first', 'second', 'target']
 const libraries = keys.map(id => normalizeItem({Id:id,Name:id,Type:'CollectionFolder',IsFolder:true},false,true))
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:keys.map(key=>`library:${key}`),favorites:[]}))
 const browse = vi.mocked(browseServer)
 const started: {id:string;signal:AbortSignal|undefined}[] = []
 const complete = new Map<string,(page: ServerPage) => void>()
 browse.mockImplementation(async (_source, route, options) => {
  if (route.kind === 'root') return {items:libraries}
  const id = route.id!
  const previouslyStarted = started.some(request => request.id === id)
  started.push({id,signal:options?.signal})
  if (!previouslyStarted && id !== 'target') {
   return new Promise<ServerPage>(resolve => complete.set(id, resolve))
  }
  return {items:[media(id,`Film ${id}`)]}
 })
 const wrapper = mount(ServerHomeSections,{props:{accounts:[account],hideFavorites:true},global:{
  plugins:[createPinia()],stubs:{HomeShelfViewport:{name:'HomeShelfViewport',emits:['visible','inViewport'],template:'<div><slot/></div>'}},
 }})
 try {
  await flushPromises()
  const viewport = wrapper.findAllComponents({name:'HomeShelfViewport'})
  viewport[0]!.vm.$emit('visible',true)
  viewport[1]!.vm.$emit('visible',true)
  expect(started.map(request => request.id)).toEqual(['first','second'])
  if (!nearby) {
   viewport[0]!.vm.$emit('visible',false)
   viewport[1]!.vm.$emit('visible',false)
  } else {
   viewport[1]!.vm.$emit('inViewport',true)
  }
  await flushPromises()
  expect(started.every(request => !request.signal?.aborted)).toBe(true)

  viewport[2]!.vm.$emit('inViewport',true)
  viewport[2]!.vm.$emit('visible',true)
  await flushPromises()
  expect(started.slice(0,3).map(request => request.id)).toEqual(['first','second','target'])
  const cancelled = started.filter(request => request.signal?.aborted)
  expect(cancelled.map(request => request.id)).toEqual(['first'])
  expect(wrapper.text()).toContain('Film target')
  expect(wrapper.find('.shelf-error').exists()).toBe(false)

  viewport[0]!.vm.$emit('inViewport',true)
  viewport[0]!.vm.$emit('visible',true)
  await flushPromises()
  complete.get('first')?.({items:[media('discard','Obsolete response')]})
  complete.get('second')?.({items:[media('second','Film second')]})
  await flushPromises()
  expect(started.map(request => request.id)).toEqual(['first','second','target','first'])
  expect(wrapper.text()).toContain('Film first')
  expect(wrapper.text()).not.toContain('Obsolete response')
 } finally {
  wrapper.unmount()
  for (const resolve of complete.values()) resolve({items:[]})
  browse.mockReset()
 }
})

it('skips an offscreen queued library and loads it once when it returns', async () => {
 const keys = ['first', 'second', 'offscreen', 'current']
 const libraries = keys.map(id => normalizeItem({Id:id,Name:id,Type:'CollectionFolder',IsFolder:true},false,true))
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({version:1,home:keys.map(key=>`library:${key}`),favorites:[]}))
 const browse = vi.mocked(browseServer)
 let completeFirst!: (page: ServerPage) => void
 let completeSecond!: (page: ServerPage) => void
 const first = new Promise<ServerPage>(resolve => { completeFirst = resolve })
 const second = new Promise<ServerPage>(resolve => { completeSecond = resolve })
 browse.mockImplementation(async (_source, route) => {
  if (route.kind === 'root') return {items:libraries}
  if (route.id === 'first') return first
  if (route.id === 'second') return second
  return {items:[media(route.id!,`Film ${route.id}`)]}
 })
 const wrapper = mount(ServerHomeSections,{props:{accounts:[account],hideFavorites:true},global:{
  plugins:[createPinia()],stubs:{HomeShelfViewport:{name:'HomeShelfViewport',emits:['visible'],template:'<div><slot/></div>'}},
 }})
 const requests = () => browse.mock.calls.map(([,route]) => route.id).filter(Boolean)
 try {
  await flushPromises()
  const viewport = wrapper.findAllComponents({name:'HomeShelfViewport'})
  for (const row of viewport) row.vm.$emit('visible',true)
  expect(requests()).toEqual(['first','second'])
  viewport[2]!.vm.$emit('visible',false)
  completeFirst({items:[media('first','Film first')]})
  await flushPromises()
  expect(requests()).toEqual(['first','second','current'])
  expect(wrapper.text()).toContain('Film current')
  expect(wrapper.find('.shelf-error').exists()).toBe(false)

  viewport[2]!.vm.$emit('visible',true)
  await flushPromises()
  expect(requests()).toEqual(['first','second','current','offscreen'])
  expect(wrapper.text()).toContain('Film offscreen')
 } finally {
  wrapper.unmount()
  completeFirst({items:[]})
  completeSecond({items:[]})
  browse.mockReset()
 }
})

it('starts built-in reads during discovery and gives a discovered library its full deadline', async () => {
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:['latest','library:lib'],favorites:[]}))
 const browse=vi.mocked(browseServer)
 const library=normalizeItem({Id:'lib',Name:'Library',Type:'CollectionFolder',IsFolder:true},false,true)
 vi.useFakeTimers()
 browse.mockImplementation(async (_account,route)=>{
  if(route.kind==='root'){
   await new Promise(resolve=>setTimeout(resolve,10000))
   return {items:[library]}
  }
  if(route.id===library.id){
   await new Promise(resolve=>setTimeout(resolve,5000))
   return {items:[media('library-film','Discovered library film')]}
  }
  return {items:[media('latest','Latest film')]}
 })
 const wrapper=mount(ServerHomeSections,{props:{accounts:[account],hideFavorites:true},global:{
  plugins:[createPinia()],stubs:{HomeShelfViewport:viewportStub}
 }})
 try{
  await flushPromises()
  expect(wrapper.text()).toContain('Latest film')
  expect(browse.mock.calls).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(10000)
  await flushPromises()
  expect(browse.mock.calls.some(([,route])=>route.id===library.id)).toBe(true)
  await vi.advanceTimersByTimeAsync(2000)
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([true])
  expect(wrapper.find('.shelf-error').exists()).toBe(false)
  await vi.advanceTimersByTimeAsync(3000)
  expect(wrapper.text()).toContain('Discovered library film')
  expect(wrapper.emitted('loading')?.at(-1)).toEqual([false])
 }finally{wrapper.unmount();browse.mockReset();vi.useRealTimers()}
})

it('cancels stale aggregate Home poster reads when the server endpoint changes', async () => {
 mockVisibleArtwork()
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({ version: 1, home: ['latest'], favorites: [] }))
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_account, route) => ({
  items: route.kind === 'root' ? [] : [{ ...media('film', 'Fixture'), imagePath: 'Items/film/Images/Primary' }],
 }))
 const load = vi.mocked(serverArtwork)
 load.mockImplementation(() => new Promise(() => {}))
 const wrapper = mount(ServerHomeSections, {
  props: { accounts: [account], hideFavorites: true },
  global: { plugins: [createPinia()], stubs: { HomeShelfViewport: viewportStub } },
 })
 try {
  await flushPromises()
  const old = load.mock.calls[0]?.[2]
  await wrapper.setProps({ accounts: [{ ...account, baseUrl: 'https://replacement.test' }] })
  await flushPromises()
  expect(old?.aborted).toBe(true)
  const next = load.mock.calls.at(-1)?.[2]
  expect(next?.aborted).toBe(false)
  wrapper.unmount()
  expect(next?.aborted).toBe(true)
 } finally {
  if (wrapper.exists()) wrapper.unmount()
  load.mockReset()
  browse.mockReset()
  vi.unstubAllGlobals()
 }
})

it('releases decoded and pending server artwork while Home is cached and reloads images without browsing again', async () => {
 mockVisibleArtwork()
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({ version: 1, home: ['latest'], favorites: [] }))
 const browse = vi.mocked(browseServer)
 const load = vi.mocked(serverArtwork)
 browse.mockImplementation(async (_account, route) => ({
  items: route.kind === 'root' ? [] : [
   { ...media('ready', 'Ready'), imagePath: 'Items/ready/Images/Primary' },
   { ...media('pending', 'Pending'), imagePath: 'Items/pending/Images/Primary' },
  ],
 }))
 let finishOld!: (url: string) => void
 load.mockResolvedValueOnce('blob:ready')
  .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve }))
  .mockResolvedValueOnce('blob:restored')
  .mockResolvedValueOnce('blob:completed')
 const revoke = vi.spyOn(URL, 'revokeObjectURL')
 const shown = ref(true)
 const accounts = [account]
 const wrapper = mount({
  setup: () => () => h(KeepAlive, null, {
   default: () => shown.value ? h(ServerHomeSections, { accounts, hideFavorites: true }) : h('main', 'Files'),
  }),
 }, { attachTo: document.body, global: { plugins: [createPinia()], stubs: { HomeShelfViewport: viewportStub } } })
 try {
  await flushPromises()
  expect(wrapper.get('img[alt="Ready"]').attributes('src')).toBe('blob:ready')
  const oldSignal = load.mock.calls[1]?.[2]
  const browseCount = browse.mock.calls.length
  shown.value = false
  await flushPromises()
  expect(wrapper.text()).toBe('Files')
  expect(oldSignal?.aborted).toBe(true)
  expect(revoke).toHaveBeenCalledWith('blob:ready')
  finishOld('blob:obsolete')
  await flushPromises()
  expect(revoke).toHaveBeenCalledWith('blob:obsolete')
  expect(load).toHaveBeenCalledTimes(2)

  shown.value = true
  await flushPromises()
  expect(wrapper.get('img[alt="Ready"]').attributes('src')).toBe('blob:restored')
  expect(wrapper.get('img[alt="Pending"]').attributes('src')).toBe('blob:completed')
  expect(browse).toHaveBeenCalledTimes(browseCount)
 } finally {
  wrapper.unmount()
  load.mockReset()
  browse.mockReset()
  revoke.mockRestore()
  vi.unstubAllGlobals()
 }
})

it.each([false, true])('cancels reads while Home is cached and resumes only interrupted sources (refresh=%s)', async refresh => {
 const ready = { ...account, id: 'ready' }
 const pending = { ...account, id: 'pending' }
 const browse = vi.mocked(browseServer)
 let completeOld!: (page: ServerPage) => void
 let oldSignal: AbortSignal | undefined
 browse.mockImplementation(async (source, route, options) => {
  if (route.kind === 'root') return { items: [] }
  if (source.id === pending.id && !oldSignal) {
   oldSignal = options?.signal
   return new Promise(resolve => { completeOld = resolve })
  }
  return { items: [media(source.id, 'Ready ' + source.id)] }
 })
 for (const source of [ready, pending]) {
  localStorage.setItem(preferenceKey(source.id), JSON.stringify({ version: 1, home: ['latest'] }))
 }
 const shown = ref(true)
 const accounts = [ready, pending]
 const wrapper = mount({
  setup: () => () => h(KeepAlive, null, {
   default: () => shown.value ? h(ServerHomeSections, { accounts, hideFavorites: true }) : h('main', 'Other server'),
  }),
 }, { global: { plugins: [createPinia()], stubs: { HomeShelfViewport: viewportStub } } })
 try {
  await flushPromises()
  expect(wrapper.text()).toContain('Ready ready')
  expect(oldSignal?.aborted).toBe(false)
  shown.value = false
  await flushPromises()
  expect(oldSignal?.aborted).toBe(true)
  const beforeRefresh = browse.mock.calls.length
  if (refresh) window.dispatchEvent(new CustomEvent('boxplayer:server-home-changed', { detail: pending.id }))
  await flushPromises()
  expect(browse.mock.calls).toHaveLength(beforeRefresh)

  shown.value = true
  await flushPromises()
  completeOld({ items: [media('old', 'Obsolete shelf')] })
  await flushPromises()
  expect(wrapper.text()).toContain('Ready pending')
  expect(wrapper.text()).not.toContain('Obsolete shelf')
  expect(browse.mock.calls.slice(beforeRefresh).map(([source]) => source.id)).toEqual([pending.id, pending.id])
 } finally {
  completeOld?.({ items: [] })
  wrapper.unmount()
  browse.mockReset()
 }
})

it('reads only displayed aggregate lead and shelf cards and shares requests for the same account artwork', async () => {
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({ version: 1, home: ['movies'], favorites: [] }))
 const other = { ...account, id: 'other', name: 'Other server' }
 localStorage.setItem(preferenceKey(other.id), JSON.stringify({ version: 1, home: ['movies'], favorites: [] }))
 const shared = { ...media('shared', 'Shared'), imagePath: 'Items/shared/Images/Primary' }
 const clipped = { ...media('clipped', 'Clipped'), imagePath: 'Items/clipped/Images/Primary' }
 const load = vi.mocked(serverArtwork)
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_account, route) => ({
  items: route.kind === 'root' || route.category === 'resume' ? [] : [shared, clipped],
 }))
 let finishCancelled!: (url: string) => void
 load.mockImplementationOnce(() => new Promise(resolve => { finishCancelled = resolve }))
 load.mockImplementation(() => new Promise(() => {}))
 const revoke = vi.spyOn(URL, 'revokeObjectURL')
 const observed = new Map<Element, IntersectionObserverCallback>()
 vi.stubGlobal('IntersectionObserver', class {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) { observed.set(target, this.callback) }
  unobserve(target: Element) { observed.delete(target) }
  disconnect() {}
 })
 const wrapper = mount(ServerHomeSections, {
  attachTo: document.body,
  props: { accounts: [account, other], hideFavorites: true, unifiedLead: true },
  slots: { lead: ({ cards }) => h(UnifiedMediaRow, {
   row: { key: 'lead', title: 'Mixed lead', cards: cards.slice(0, 1), more: () => {} },
  }) },
  global: { plugins: [createPinia()], stubs: { HomeShelfViewport: viewportStub } },
 })
 const inView = async (target: Element, isIntersecting: boolean) => {
  const callback = observed.get(target)
  expect(callback).toBeDefined()
  callback?.([{ target, isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
  await flushPromises()
 }
 try {
  await flushPromises()
  expect(load).not.toHaveBeenCalled()
  const [lead, shelf, otherShelf] = wrapper.findAll('.home-row')
  const leadArtwork = lead!.get('.artwork').element
  const [sharedArtwork, clippedArtwork] = shelf!.findAll('.artwork').map(card => card.element)
  await inView(leadArtwork, true)
  await inView(sharedArtwork!, true)
  expect(load).toHaveBeenCalledTimes(1)
  expect(load.mock.calls[0]?.[0].id).toBe(account.id)
  expect(load.mock.calls[0]?.[1]).toBe(shared.imagePath)
  const signal = load.mock.calls[0]?.[2]
  await inView(leadArtwork, false)
  expect(signal?.aborted).toBe(false)
  await inView(sharedArtwork!, false)
  expect(signal?.aborted).toBe(true)
  finishCancelled('blob:cancelled')
  await flushPromises()
  expect(revoke).toHaveBeenCalledWith('blob:cancelled')
  expect(wrapper.find('img').exists()).toBe(false)
  await inView(clippedArtwork!, true)
  expect(load.mock.calls[1]?.[1]).toBe(clipped.imagePath)
  await inView(otherShelf!.get('.artwork').element, true)
  expect(load.mock.calls[2]?.[0].id).toBe(other.id)
  expect(load.mock.calls[2]?.[1]).toBe(shared.imagePath)
 } finally {
  wrapper.unmount()
  load.mockReset()
  browse.mockReset()
  revoke.mockRestore()
  vi.unstubAllGlobals()
 }
})
it('releases a shelf poster on eviction and shares mounted artwork when the shelf returns', async () => {
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({ version: 1, home: ['movies', 'shows', 'all'], favorites: [] }))
 const poster = (id: string) => ({ ...media(id, id), imagePath: 'Items/' + id + '/Images/Primary' })
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_account, route) => ({ items:
  route.kind === 'root' || route.category === 'resume' ? []
   : route.category === 'movies' ? [poster('shared'), poster('unique')]
   : route.category === 'latest' ? [poster('shared')]
   : [media(route.category!, route.title)],
 }))
 const load = vi.mocked(serverArtwork)
 let nextBlob = 0
 load.mockImplementation(async (_account, path) => 'blob:' + path.split('/')[1] + '-' + ++nextBlob)
 const revoke = vi.spyOn(URL, 'revokeObjectURL')
 const observed = new Map<Element, IntersectionObserverCallback>()
 vi.stubGlobal('IntersectionObserver', class {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) { observed.set(target, this.callback) }
  unobserve(target: Element) { observed.delete(target) }
  disconnect() { for (const [target, callback] of observed) if (callback === this.callback) observed.delete(target) }
 })
 vi.stubGlobal('ResizeObserver', class {
  observe() {}
  unobserve() {}
  disconnect() {}
 })
 const wrapper = mount(ServerHomeSections, {
  attachTo: document.body,
  props: { accounts: [account], hideFavorites: true, unifiedLead: true },
  slots: { lead: ({ cards }) => h(UnifiedMediaRow, { row: { key: 'lead', title: 'Lead', cards, more: () => {} } }) },
  global: { plugins: [createPinia()] },
 })
 const intersect = (target: Element, isIntersecting: boolean) => {
  expect(observed.get(target)).toBeDefined()
  observed.get(target)!([{ target, isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
 }
 try {
  await flushPromises()
  const shelves = wrapper.findAll('.home-shelf-viewport')
  expect(shelves).toHaveLength(3)
  shelves.forEach(shelf => intersect(shelf.element, true))
  await flushPromises()
  const shelf = shelves[0]!
  const leadArt = wrapper.get('.home-row .artwork').element
  intersect(leadArt, true)
  shelf.findAll('.artwork').forEach(art => intersect(art.element, true))
  await flushPromises()
  const shared = shelf.get('img[alt="shared"]').attributes('src')
  const unique = shelf.get('img[alt="unique"]').attributes('src')
  expect(wrapper.get('img[alt="shared"]').attributes('src')).toBe(shared)
  expect(load).toHaveBeenCalledTimes(2)
  shelf.get<HTMLElement>('.horizontal-row').element.scrollLeft = 85
  shelf.findAll('.artwork').forEach(art => intersect(art.element, false))
  intersect(leadArt, false)
  await flushPromises()
  expect(revoke).not.toHaveBeenCalled()

  shelves.forEach(shelf => intersect(shelf.element, false))
  await flushPromises()
  expect(shelf.find('.horizontal-row').exists()).toBe(false)
  expect(revoke.mock.calls).toEqual([[unique]])
  expect(wrapper.get('img[alt="shared"]').attributes('src')).toBe(shared)

  intersect(shelf.element, true)
  await flushPromises()
  shelf.findAll('.artwork').forEach(art => intersect(art.element, true))
  await flushPromises()
  expect(shelf.get<HTMLElement>('.horizontal-row').element.scrollLeft).toBe(85)
  expect(shelf.get('img[alt="shared"]').attributes('src')).toBe(shared)
  const restored = shelf.get('img[alt="unique"]').attributes('src')
  expect(restored).not.toBe(unique)
  expect(load).toHaveBeenCalledTimes(3)
  wrapper.unmount()
  expect(revoke.mock.calls.map(([url]) => url).sort()).toEqual([unique, shared, restored].sort())
 } finally {
  if (wrapper.exists()) wrapper.unmount()
  load.mockReset()
  browse.mockReset()
  revoke.mockRestore()
  vi.unstubAllGlobals()
 }
})

it('keeps existing cards after a failed refresh and drops late results from the old endpoint', async () => {
 mockVisibleArtwork()
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:['latest'],favorites:[]}))
 const browse=vi.mocked(browseServer)
 const replacement={...account,baseUrl:'https://replacement.test'}
 let phase='initial'
 let resolveLate!: (page:ServerPage)=>void
 const late=new Promise<ServerPage>(resolve=>{resolveLate=resolve})
 browse.mockImplementation(async (source,route)=>{
  if(route.kind==='root')return {items:[]}
  if(source.baseUrl===replacement.baseUrl)return {items:[media('replacement','New endpoint movie')]}
  if(phase==='offline')throw new Error('Cannot connect')
  if(phase==='late')return late
  return {items:[{...media('original','Cached movie'),imagePath:'Items/original/Images/Primary'}]}
 })
 const revoke=vi.fn()
 vi.stubGlobal('URL',class extends URL {static revokeObjectURL=revoke})
 vi.mocked(serverArtwork).mockResolvedValue('blob:cached-poster')
 const visibleViewportStub={...viewportStub,mounted(){(this as unknown as {$emit: (name:string,visible:boolean)=>void}).$emit('visible',true)}}
 const wrapper=mount(ServerHomeSections,{props:{accounts:[account],hideFavorites:true},global:{
  plugins:[createPinia()],stubs:{HomeShelfViewport:visibleViewportStub}
 }})
 try{
  await flushPromises()
  expect(wrapper.text()).toContain('Cached movie')
  expect(wrapper.get('img[alt="Cached movie"]').attributes('src')).toBe('blob:cached-poster')
  phase='offline'
  window.dispatchEvent(new Event('boxplayer:server-home-changed'))
  await flushPromises()
  expect(wrapper.text()).toContain('Cached movie')
  expect(wrapper.find('button[aria-label="重试"]').exists()).toBe(true)
  expect(wrapper.get('img[alt="Cached movie"]').attributes('src')).toBe('blob:cached-poster')
  expect(revoke).not.toHaveBeenCalled()
  phase='late'
  await wrapper.get('button[aria-label="重试"]').trigger('click')
  const oldSignal=browse.mock.calls.at(-1)?.[2]?.signal
  await wrapper.setProps({accounts:[replacement]})
  await flushPromises()
  expect(oldSignal?.aborted).toBe(true)
  expect(wrapper.text()).toContain('New endpoint movie')
  expect(wrapper.text()).not.toContain('Cached movie')
  expect(revoke).toHaveBeenCalledWith('blob:cached-poster')
  resolveLate({items:[media('late','Old endpoint movie')]})
  await flushPromises()
  expect(wrapper.text()).not.toContain('Old endpoint movie')
 }finally{wrapper.unmount();browse.mockReset();vi.unstubAllGlobals()}
})

it('opens the existing playlist picker for the server and item that own the Home poster', async () => {
 const other = {...account, id:'other', name:'Other server'}
 for (const source of [account, other]) {
  localStorage.setItem(preferenceKey(source.id), JSON.stringify({version:1, home:['latest'], favorites:[]}))
 }
 const wrapper = mount(ServerHomeSections, {
  attachTo: document.body, props:{accounts:[account, other], hideFavorites:true},
  global:{plugins:[createPinia()], stubs:{
   HomeShelfViewport:viewportStub,
   ServerPlaylistPicker:{name:'ServerPlaylistPicker', props:['account','item'], emits:['close'], template:'<button data-testid="close-picker" @click="$emit(\'close\')">Close</button>'},
  }},
 })
 try {
  await flushPromises()
  const shelf = wrapper.findAll('.home-row').find(row => row.text().includes(other.name))!
  await shelf.get('.media-card').trigger('contextmenu')
  const button = [...document.body.querySelectorAll<HTMLButtonElement>('.home-poster-popup button')]
   .find(button => button.textContent?.includes('播放列表'))
  expect(button?.disabled).toBe(false)
  button!.click()
  await flushPromises()
  const picker = wrapper.getComponent({name:'ServerPlaylistPicker'})
  expect(picker.props('account')).toEqual(other)
  expect(picker.props('item')).toMatchObject({id:'movie',name:'Film'})
  await picker.get('[data-testid="close-picker"]').trigger('click')
  expect(wrapper.findComponent({name:'ServerPlaylistPicker'}).exists()).toBe(false)
 } finally {
  wrapper.unmount()
 }
})

it('closes an old playlist picker when its account points to an unavailable replacement', async () => {
 const peer = {...account, id:'peer', name:'Peer server'}
 const replacement = {...account, baseUrl:'https://replacement.test'}
 const openPlaylist = async (shelf: DOMWrapper<Element>) => {
  await shelf.get('.media-card').trigger('contextmenu')
  const button = [...document.body.querySelectorAll<HTMLButtonElement>('.home-poster-popup button')]
   .find(button => button.textContent?.includes('播放列表'))
  expect(button?.disabled).toBe(false)
  button!.click()
  await flushPromises()
 }
 for (const source of [account, peer]) {
  localStorage.setItem(preferenceKey(source.id), JSON.stringify({version:1, home:['latest'], favorites:[]}))
 }
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (source,route)=>{
  if (source.baseUrl === replacement.baseUrl) throw new Error('Replacement offline')
  return {items:route.kind==='root'?[]:[media('same-id', `${source.name} film`)]}
 })
 const wrapper = mount(ServerHomeSections, {
  attachTo: document.body, props:{accounts:[account, peer], hideFavorites:true},
  global:{plugins:[createPinia()], stubs:{HomeShelfViewport:viewportStub,ServerPlaylistPicker:true}},
 })
 const picker = () => wrapper.findComponent({name:'ServerPlaylistPicker'})
 try {
  await flushPromises()
  const shelf = (source: typeof account) => wrapper.findAll('.home-row').find(row=>row.text().includes(source.name))!
  await openPlaylist(shelf(account))
  expect(picker().props('account')).toEqual(account)
  await wrapper.setProps({accounts:[replacement,peer]})
  await flushPromises()
  expect(wrapper.text()).toContain('Replacement offline')
  expect(wrapper.text()).not.toContain(`${account.name} film`)
  expect(picker().exists()).toBe(false)
  await openPlaylist(shelf(peer))
  await wrapper.setProps({accounts:[account,peer]})
  await flushPromises()
  expect(picker().props('account')).toEqual(peer)
 } finally {
  wrapper.unmount()
  browse.mockReset()
 }
})

it('discards a late resume queue from a replaced connection', async () => {
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({version:1, home:['resume'], favorites:[]}))
 const episode = normalizeItem({Id:'episode',Name:'Old episode',Type:'Episode',ParentId:'season'},false)
 const browse = vi.mocked(browseServer)
 const replacement = {...account, baseUrl:'https://replacement.test'}
 browse.mockImplementation(async (source,route)=>({
  items:source.baseUrl===account.baseUrl&&route.kind!=='root'?[episode]:[],
 }))
 let complete!: (items:ServerItem[])=>void
 vi.mocked(collectEpisodeQueue).mockReturnValueOnce(new Promise(resolve=>{complete=resolve}))
 const wrapper = mount(ServerHomeSections, {
  props:{accounts:[account], hideFavorites:true},
  global:{plugins:[createPinia()], stubs:{HomeShelfViewport:viewportStub}},
 })
 try {
  await flushPromises()
  await wrapper.get('.media-card').trigger('click')
  await vi.waitFor(()=>expect(collectEpisodeQueue).toHaveBeenCalledWith(account,episode))
  await wrapper.setProps({accounts:[replacement]})
  complete([episode])
  await flushPromises()
  expect(play).not.toHaveBeenCalled()
  expect(playMany).not.toHaveBeenCalled()
  expect(wrapper.attributes('aria-busy')).toBe('false')
 } finally {
  wrapper.unmount()
  browse.mockReset()
 }
})

it('refreshes one changed Home source and keeps unrelated discovery in flight', async () => {
 const accounts = Array.from({length: 12}, (_, i) => ({
  ...account, id: `source-${i}`, name: `Source ${i}`,
 }))
 const browse = vi.mocked(browseServer)
 let heldSignal: AbortSignal | undefined
 let finishHeld!: (page: ServerPage) => void
 let aborted = 0
 browse.mockImplementation(async (source, route, options) => {
  if (source.id === 'source-11' && !heldSignal && route.kind === 'root') {
   heldSignal = options?.signal
   return new Promise<ServerPage>((resolve, reject) => {
    finishHeld = resolve
    heldSignal?.addEventListener('abort', () => {
     aborted++
     reject(new Error('cancelled'))
    }, {once: true})
   })
  }
  return {items: []}
 })
 const wrapper = mount(ServerHomeSections, {
  props: {accounts, manager: true},
  global: {plugins: [createPinia()]},
 })
 try {
  await flushPromises()
  expect(browse.mock.calls.filter(([, route]) => route.kind === 'root')).toHaveLength(12)
  expect(heldSignal?.aborted).toBe(false)
  browse.mockClear()
  const firstMovieOption = wrapper.findAll('label').find(label => label.text().includes('电影'))!
  await firstMovieOption.get('input').setValue(true)
  await flushPromises()
  expect(readPreferences(accounts[0]!.id).home).toContain('movies')
  const discoveryIDs = () => browse.mock.calls.filter(([, route]) => route.kind === 'root').map(([source]) => source.id)
  expect(discoveryIDs()).toEqual(['source-0'])
  expect(aborted).toBe(0)
  expect(heldSignal?.aborted).toBe(false)
  finishHeld({items:[normalizeItem({Id:'held',Name:'Slow source library',Type:'CollectionFolder',IsFolder:true},false,true)]})
  await flushPromises()
  expect(wrapper.emitted('items')?.at(-1)?.[0]).toEqual(expect.arrayContaining([
   expect.objectContaining({id:'source-11:library:held',title:'Slow source library'}),
  ]))

  browse.mockClear()
  const key = preferenceKey(accounts[1]!.id)
  localStorage.setItem(key, JSON.stringify({version:1,home:['movies'],favorites:[]}))
  window.dispatchEvent(new StorageEvent('storage', {key}))
  await flushPromises()
  expect(discoveryIDs()).toEqual(['source-1'])

  browse.mockClear()
  window.dispatchEvent(new Event('boxplayer:server-home-changed'))
  await flushPromises()
  expect(discoveryIDs().sort()).toEqual(accounts.map(source=>source.id).sort())
 } finally {
  wrapper.unmount()
  browse.mockReset()
 }
})

it('reclaims a global preview slot when a different server enters the viewport', async () => {
 const controller = new AbortController()
 const request = createServerHomeRequestQueue(controller.signal)
 const browse = vi.mocked(browseServer)
 const started = new Map<string, AbortSignal>()
 let visible = true
 browse.mockImplementation((_account, route, options) => {
  started.set(route.id!, options!.signal!)
  return new Promise<ServerPage>(resolve => {
   options!.signal!.addEventListener('abort', () => resolve({items:[]}), {once:true})
  })
 })
 const tasks = Array.from({length:6}, (_, index) => {
  const server = {...account,id:`server-${Math.floor(index / 2)}`}
  return request(server,{kind:'children',id:`old-${index}`,title:'Old shelf'},24,() =>
   index === 0 && !visible ? 'offscreen' : 'visible')
 })
 const incoming = request({...account,id:'new-server'},{kind:'children',id:'target',title:'Target shelf'},24,() => 'visible')
 const outcomes = Promise.allSettled([...tasks,incoming])
 try {
  await flushPromises()
  expect(started.has('target')).toBe(false)
  visible = false
  request.prioritiesChanged()
  await flushPromises()
  expect([...started].filter(([,signal])=>signal.aborted).map(([id])=>id)).toEqual(['old-0'])
  expect(started.has('target')).toBe(true)
 } finally {
  controller.abort()
  await outcomes
  browse.mockReset()
 }
})

it('cancels running and queued work for a replaced Home source within the shared limit', async () => {
 const controller = new AbortController()
 const request = createServerHomeRequestQueue(controller.signal)
 const heldSignals = new Map<string, AbortSignal>()
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_source, route, options) => {
  heldSignals.set(route.title, options!.signal!)
  return new Promise<ServerPage>(() => {})
 })
 const other = {...account,id:'other'}
 const active = request(account,{kind:'category',title:'active'},24)
 const second = request(account,{kind:'category',title:'second'},24)
 const pending = request(account,{kind:'category',title:'pending'},24)
 const unrelated = request(other,{kind:'root',title:'unrelated'},100)
 const outcomes = Promise.allSettled([active,second,pending,unrelated])
 try {
  expect([...heldSignals.keys()]).toEqual(['active','second','unrelated'])
  request.cancelAccount(account.id)
  await flushPromises()
  expect(heldSignals.get('active')?.aborted).toBe(true)
  expect(heldSignals.get('second')?.aborted).toBe(true)
  expect(heldSignals.get('unrelated')?.aborted).toBe(false)
  expect(heldSignals.has('pending')).toBe(false)
 } finally {
  controller.abort()
  expect((await outcomes).map(outcome=>outcome.status)).toEqual(Array(4).fill('rejected'))
  browse.mockReset()
 }
})


it('updates a shelf reservation and its live content without rebuilding its neighbors', async () => {
 const rows = reactive<ServerHomeRow[]>(['first', 'second'].map(key => ({
  key, title: key, route: { kind: 'children', id: key, title: key },
  items: [], loading: false, needsPreview: true,
 })))
 const first = rows[0]!
 const snapshot = vi.fn(() => ({}))
 const wrapper = mount(ServerHomeShelfRows, {
  props: {
   rows, homeKeys: ['first', 'second'], portrait: true, leadKind: 'resume',
   display: {
    snapshot,
    row: row => ({ key: row.key, title: row.title, cards: [], error: row.error, more: vi.fn() }),
    visibility: vi.fn(),
   },
  },
  global: { stubs: { HomeShelfViewport: {
   props: ['reserveHeight', 'landscape', 'snapshot'], template: '<div><slot/></div>',
  } } },
 })
 try {
  expect(snapshot.mock.calls).toHaveLength(2)
  expect(wrapper.findAllComponents(HomeShelfViewport).map(viewport => viewport.props('reserveHeight')))
   .toEqual([true, true])

  snapshot.mockClear()
  first.loading = true
  await nextTick()
  expect(wrapper.findAllComponents(UnifiedMediaRow)[0]!.props('retrying')).toBe(true)
  expect(snapshot).not.toHaveBeenCalled()

  first.needsPreview = false
  first.loading = false
  first.error = 'Preview failed'
  await nextTick()
  expect(wrapper.text()).toContain('Preview failed')
  expect(wrapper.findAllComponents(HomeShelfViewport).map(viewport => viewport.props('reserveHeight')))
   .toEqual([false, true])
  expect(snapshot).toHaveBeenCalledExactlyOnceWith('first')

  const [firstShelf, secondShelf] = wrapper.findAllComponents(HomeShelfViewport).map(viewport => viewport.element)
  await wrapper.setProps({ rows: [rows[1]!, first] })
  const reordered = wrapper.findAllComponents(HomeShelfViewport)
  expect(reordered[0]!.element).toBe(secondShelf)
  expect(reordered[1]!.element).toBe(firstShelf)

  await wrapper.setProps({ homeKeys: ['second'], portrait: false })
  expect(wrapper.findAllComponents(UnifiedMediaRow).map(row => row.props('row').key)).toEqual(['second'])
  expect(wrapper.getComponent(HomeShelfViewport).props('landscape')).toBe(true)
 } finally {
  wrapper.unmount()
 }
})
