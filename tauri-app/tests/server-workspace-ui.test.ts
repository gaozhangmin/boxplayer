import MediaDetailPage from '@/components/media-detail/MediaDetailPage.vue'
import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { createPinia } from 'pinia'
import ServerWorkspace from '@/features/servers/ServerWorkspace.vue'
import ServerArtwork from '@/features/servers/ServerArtwork.vue'
import ServerListing from '@/features/servers/electron/ServerListing.vue'
import { browseServer, normalizeItem, collectPlayable, collectEpisodeQueue, serverDetail, serverExtras, similarServerItems, serverFacets, setWatched, type ServerPage } from '@/features/servers/workspace'
import { serverArtwork } from '@/features/sources/serverMetadata'
import { nativeCall } from '@/platform/native'
import { preferenceKey, readPreferences } from '@/features/servers/preferences'
import { useFileSourcesStore } from '@/stores/fileSources'
const { play, playMany } = vi.hoisted(() => ({ play: vi.fn(async () => {}), playMany: vi.fn(async () => {}) }))
vi.mock('@/features/library/catalog', () => ({ useVideoCatalog: () => ({ play, playMany }) }))
vi.mock('@/platform/native', () => ({ nativeCall: vi.fn(), isNative: () => false }))
vi.mock('@/features/sources/serverMetadata', () => ({ serverArtwork: vi.fn() }))
vi.mock('@/features/sources/mediaServer', () => ({ serverFavorite: vi.fn() }))
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/sources/playlists', async original => ({
 ...await original<typeof import('@/features/sources/playlists')>(),
 createServerPlaylist: vi.fn(), deleteServerPlaylist: vi.fn(), deleteServerMedia: vi.fn(), listServerPlaylists: vi.fn(), serverPlaylistMembership: vi.fn(), setServerPlaylistMembership: vi.fn(),
}))
vi.mock('@/features/servers/workspace', async original => ({ ...await original<typeof import('@/features/servers/workspace')>(), browseServer: vi.fn(), collectPlayable: vi.fn(), collectEpisodeQueue: vi.fn(), serverDetail: vi.fn(), serverExtras: vi.fn(), similarServerItems: vi.fn(), serverFacets: vi.fn(), setWatched: vi.fn() }))
const account = { id: 'synthetic-a', providerId: 'jellyfin' as const, userId: 'u', name: 'Synthetic', baseUrl: 'https://synthetic.test', authOrigins: ['https://synthetic.test'] }
const film = normalizeItem({ Id: 'film', Name: 'Film', Type: 'Movie' }, false), library = normalizeItem({ Id: 'lib', Name: 'Films', Type: 'CollectionFolder' }, false, true)
const button = (wrapper: ReturnType<typeof mount>, label: string) => { const value = wrapper.findAll('button').find(b => b.text() === label); if (!value) throw new Error('Missing button: '+label); return value }
const stubs = { AnchoredMenu: defineComponent({props:['label'],template:'<div role="menu" :aria-label="label"><slot/></div>'}), ServerArtwork: defineComponent({ template: '<span class="art" />' }), Teleport: true }
const visibleHomeShelf = defineComponent({
 emits: ['visible'],
 template: '<div><slot/></div>',
 mounted() { this.$emit('visible', true) },
})
beforeEach(() => {
 vi.clearAllMocks(); const entries = new Map<string,string>(); vi.stubGlobal('localStorage', { getItem: (key:string) => entries.get(key) ?? null, setItem: (key:string,value:string) => entries.set(key,value) })
 vi.mocked(serverDetail).mockRejectedValue(new Error('Virtual folder')); vi.mocked(similarServerItems).mockResolvedValue([]); vi.mocked(serverFacets).mockResolvedValue([]); vi.mocked(browseServer).mockResolvedValue({ items: [library] }); vi.mocked(collectPlayable).mockResolvedValue([film]); vi.mocked(nativeCall).mockResolvedValue(true)
 vi.mocked(serverExtras).mockResolvedValue([])
})
it('plays a supplemental clip in its own queue', async () => {
 const clip = normalizeItem({ Id: 'clip', Name: 'Behind the scenes', Type: 'Video' }, false)
 vi.mocked(serverDetail).mockResolvedValueOnce(film)
 vi.mocked(serverExtras).mockResolvedValueOnce([{ item: clip, trailer: false }])
 const wrapper = mount(ServerWorkspace, { props: { account, initialRoute: { kind: 'detail', id: film.id, title: film.name } }, global: { stubs } })
 try {
  await flushPromises()
  await button(wrapper, clip.name).trigger('click')
  expect(play).toHaveBeenCalledWith(expect.objectContaining({ sourceId: account.id, fileId: clip.id }))
  expect(collectEpisodeQueue).not.toHaveBeenCalled()
 } finally { wrapper.unmount() }
})
it('defaults to library-root, emits title/back state, disables favoriteSelected and password until selection', async () => {
 const wrapper = mount(ServerWorkspace, { props: { account }, global: { stubs } }); await flushPromises()
 expect(vi.mocked(browseServer).mock.calls[0]?.[1]).toMatchObject({ kind: 'root', title: '媒体库' }); expect(wrapper.emitted('title')?.at(-1)).toEqual([account.name])
 await wrapper.get('[aria-label="更多媒体操作"]').trigger('click'); expect(button(wrapper,'添加到收藏夹').attributes('disabled')).toBeDefined(); expect(button(wrapper,'启用密码锁').attributes('disabled')).toBeDefined()
 await button(wrapper,'选择').trigger('click'); await wrapper.get('.library-card').trigger('click'); await wrapper.get('[aria-label="更多媒体操作"]').trigger('click'); expect(button(wrapper,'添加到收藏夹').attributes('disabled')).toBeUndefined()
 await button(wrapper,'添加到收藏夹').trigger('click'); await wrapper.find('[role=dialog] input').setValue('My library'); await wrapper.find('[role=dialog]').trigger('submit'); await flushPromises()
 expect(readPreferences(account.id).favorites[0]?.title).toBe('My library'); expect(readPreferences(account.id).home).toEqual(['resume','nextup','latest']); wrapper.unmount()
})
it('uses the newest-first sort when Recent opens from Home and restores it on return from detail', async () => {
 const recent={kind:'category',category:'latest',title:'Recently added'} as const
 const owner={...account,providerId:'plex' as const}
 const wrapper=mount(ServerWorkspace,{props:{account:owner,initialRoute:recent},global:{stubs}})
 try{
  await flushPromises()
  expect(browseServer).toHaveBeenCalledWith(owner,recent,expect.objectContaining({sort:'addedAt',descending:true,offset:0}))
  const initialSignal=vi.mocked(browseServer).mock.lastCall?.[2]?.signal
  const workspace=wrapper.vm as unknown as {navigate:(route:{kind:'detail';id:string;title:string})=>void;goBack:()=>boolean}
  vi.mocked(serverDetail).mockResolvedValueOnce(film)
  workspace.navigate({kind:'detail',id:film.id,title:film.name})
  await flushPromises()
  expect(initialSignal?.aborted).toBe(true)
  expect(workspace.goBack()).toBe(true)
  await flushPromises()
  expect(vi.mocked(browseServer).mock.lastCall?.[2]).toMatchObject({sort:'addedAt',descending:true,offset:0})
 }finally{wrapper.unmount()}
})
it('renders a ready Home shelf while another is pending and aborts the old reads on navigation', async () => {
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:['nextup','latest','movies','shows'],favorites:[]}))
 let finishSlow!: (value: {items: typeof film[]}) => void
 const slow = new Promise<{items: typeof film[]}>(resolve => {finishSlow=resolve})
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_account, route) => {
  if(route.kind==='root')return {items:[library]}
  return route.category==='latest' ? {items:[film]} : slow
 })
 const wrapper = mount(ServerWorkspace,{props:{account,initialRoute:{kind:'home',title:'Home'}},global:{stubs:{...stubs,HomeShelfViewport:visibleHomeShelf},plugins:[createPinia()]}})
 try{
  await flushPromises()
  expect(wrapper.find('.server-home .poster-tile').text()).toContain(film.name)
  const slowSignal=browse.mock.calls.find(([,route])=>route.category==='nextup')?.[2]?.signal
  expect(browse.mock.calls.map(([,route])=>route.category)).toEqual([undefined,'nextup','latest','movies'])
  await button(wrapper,'媒体库').trigger('click')
  await flushPromises()
  expect(slowSignal?.aborted).toBe(true)
  finishSlow({items:[{...film,name:'Stale film'}]})
  await flushPromises()
  expect(wrapper.find('.library-card').text()).toContain(library.name)
  expect(wrapper.text()).not.toContain('Stale film')
  expect(browse.mock.calls.map(([,route])=>route.category)).toEqual([undefined,'nextup','latest','movies',undefined])
 }finally{wrapper.unmount()}
})
it('shows built-in Home rows before discovering libraries and preserves their cards', async () => {
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({
  version: 1, home: ['library:lib', 'latest'], favorites: [],
 }))
 let finishDirectory!: (page: ServerPage) => void
 const directory = new Promise<ServerPage>(resolve => { finishDirectory = resolve })
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_account, route) => route.kind === 'root'
  ? directory : { items: [route.id === library.id ? { ...film, id: 'lib-film', name: 'Library film' } : film] })
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'home', title: 'Home' } },
  global: { stubs: { ...stubs, HomeShelfViewport: visibleHomeShelf }, plugins: [createPinia()] },
 })
 try {
  await flushPromises()
  const ready = wrapper.get('.server-home .poster-tile')
  expect(ready.text()).toContain(film.name)
  expect(browse.mock.calls.map(([, route]) => route.kind)).toEqual(['root', 'category'])
  finishDirectory({ items: [library] })
  await flushPromises()
  const cards = wrapper.findAll('.server-home .poster-tile')
  expect(cards.map(card => card.get('.poster-meta h5').text())).toEqual(['Library film', film.name])
  expect(cards[1]?.element).toBe(ready.element)
  expect(browse.mock.calls.filter(([, route]) => route.category === 'latest')).toHaveLength(1)
 } finally {
  finishDirectory({ items: [] })
  wrapper.unmount()
 }
})
it.each(['home tab', 'replacement endpoint'] as const)('reloads a visible Home shelf after a %s refresh', async trigger => {
 const home = { kind: 'home', title: 'Home' } as const
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({ version: 1, home: ['latest'], favorites: [] }))
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_account, route) => route.kind === 'root' ? { items: [library] } : { items: [film] })
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: home },
  global: { stubs: { ...stubs, HomeShelfViewport: visibleHomeShelf }, plugins: [createPinia()] },
 })
 try {
  await flushPromises()
  expect(wrapper.get('.server-home .poster-meta h5').text()).toBe(film.name)
  const replacement = { ...account, baseUrl: 'https://replacement.test', authOrigins: ['https://replacement.test'] }
  const owner = trigger === 'home tab' ? account : replacement
  browse.mockImplementation(async (_account, route) => route.kind === 'root'
   ? { items: [library] } : { items: [{ ...film, name: 'Refreshed film' }] })

  if (trigger === 'home tab') await button(wrapper, '主屏幕').trigger('click')
  else await wrapper.setProps({ account: replacement })
  await flushPromises()

  const latest = browse.mock.calls.filter(([, route]) => route.category === 'latest')
  expect(latest.map(([source]) => source.baseUrl)).toEqual([account.baseUrl, owner.baseUrl])
  expect(wrapper.get('.server-home .poster-meta h5').text()).toBe('Refreshed film')
 } finally {
  wrapper.unmount()
 }
})
it('retries Home directory discovery without replacing the ready built-in row', async () => {
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({
  version: 1, home: ['latest'], favorites: [],
 }))
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_account, route) => route.kind === 'root' ? { items: [library] } : { items: [film] })
 browse.mockRejectedValueOnce(new Error('Directory unavailable'))
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'home', title: 'Home' } },
  global: { stubs: { ...stubs, HomeShelfViewport: visibleHomeShelf }, plugins: [createPinia()] },
 })
 try {
  await flushPromises()
  expect(wrapper.get('.server-load-error').text()).toContain('Directory unavailable')
  const ready = wrapper.get('.server-home .poster-tile').element
  await wrapper.get('.server-load-retry').trigger('click')
  await flushPromises()
  expect(wrapper.find('.server-load-error').exists()).toBe(false)
  expect(wrapper.get('.server-home .poster-tile').element).toBe(ready)
  expect(browse.mock.calls.map(([, route]) => route.kind)).toEqual(['root', 'category', 'root'])
 } finally {
  wrapper.unmount()
 }
})
it('loads only server Home shelves that approach the viewport', async () => {
 const libraries = Array.from({ length: 12 }, (_, index) => normalizeItem({
  Id: `qa-${index}`, Name: `Library ${index}`, Type: 'CollectionFolder', CollectionType: 'movies',
 }, false, true))
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({
  version: 1, home: libraries.map(item => `library:${item.id}`), favorites: [],
 }))
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_account, route) => ({
  items: route.kind === 'root' ? libraries : [film],
 }))
 const viewport = defineComponent({
  emits: ['visible'],
  template: `<div class="test-viewport"><button @click="$emit('visible',true)">Enter viewport</button><slot/></div>`,
 })
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'home', title: 'Home' } },
  global: { stubs: { ...stubs, HomeShelfViewport: viewport }, plugins: [createPinia()] },
 })
 try {
  await flushPromises()
  expect(browse.mock.calls.map(([, route]) => route.kind)).toEqual(['root'])
  const rows = wrapper.findAll('.test-viewport')
  expect(rows).toHaveLength(12)
  for (const index of [0, 11, 0]) {
   await rows[index]!.get('button').trigger('click')
   await flushPromises()
  }
  expect(browse.mock.calls.slice(1).map(([, route]) => route.libraryId)).toEqual(['qa-0', 'qa-11'])
  expect(wrapper.findAll('.poster-tile')).toHaveLength(2)
 } finally {
  wrapper.unmount()
 }
})
it('only updates the affected single-server Home shelf when its preview starts and finishes', async () => {
 const libraries = Array.from({ length: 60 }, (_, index) => normalizeItem({
  Id: `preview-${index}`, Name: `Library ${index}`, Type: 'CollectionFolder', CollectionType: 'movies',
 }, false, true))
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({
  version: 1, home: libraries.map(item => `library:${item.id}`), favorites: [],
 }))
 let finishPreview!: (page: ServerPage) => void
 const preview = new Promise<ServerPage>(resolve => { finishPreview = resolve })
 vi.mocked(browseServer).mockImplementation(async (_owner, route) => {
  if (route.kind === 'root') return { items: libraries }
  return route.libraryId === libraries[1]!.id ? preview : { items: [film] }
 })
 let notifyNearby!: IntersectionObserverCallback
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
   if (options?.rootMargin === '700px 0px') notifyNearby = callback
  }
  observe() {}
  unobserve() {}
  disconnect() {}
 })
 const shelfUpdates: Element[] = []
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'home', title: 'Home' } },
  global: {
   stubs, plugins: [createPinia()],
   mixins: [{ updated() {
    if (this.$el?.classList?.contains('home-shelf-viewport')) shelfUpdates.push(this.$el)
   } }],
  },
 })
 const enter = (target: Element) => notifyNearby(
  [{ target, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver,
 )
 try {
  await flushPromises()
  const shelves = wrapper.findAll<HTMLElement>('.home-shelf-viewport')
  expect(shelves).toHaveLength(60)
  const [ready, pending] = [shelves[0]!, shelves[1]!]
  enter(ready.element)
  await flushPromises()
  const readyCard = ready.get('.poster-tile').element

  shelfUpdates.length = 0
  enter(pending.element)
  await flushPromises()
  expect(pending.element.style.minHeight).toBe('340px')
  const startUpdates = shelfUpdates.slice()

  shelfUpdates.length = 0
  finishPreview({ items: [{ ...film, id: 'new-film', name: 'New film' }] })
  await flushPromises()
  expect(pending.get('.poster-meta h5').text()).toBe('New film')
  expect(pending.element.style.minHeight).toBe('')
  expect(ready.get('.poster-tile').element).toBe(readyCard)
  const unrelated = (updates: Element[]) => updates.filter(element => element !== pending.element).length
  expect([unrelated(startUpdates), unrelated(shelfUpdates)]).toEqual([0, 0])
 } finally {
  wrapper.unmount()
  finishPreview({ items: [] })
  vi.unstubAllGlobals()
 }
})
it('reopens a preview that left the single-server viewport before admission', async () => {
 const keys = ['one','two','away','current']
 const libraries = keys.map(key => normalizeItem({Id:key,Name:key,Type:'CollectionFolder',CollectionType:'movies'},false,true))
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:keys.map(key=>`library:${key}`),favorites:[]}))
 const browse = vi.mocked(browseServer)
 const blocked = new Map<string,(page:ServerPage)=>void>()
 browse.mockImplementation(async (_source,route) => {
  if (route.kind==='root') return {items:libraries}
  const key=route.libraryId!
  if (key==='one'||key==='two') return new Promise<ServerPage>(resolve=>blocked.set(key,resolve))
  return {items:[{...film,name:`Film ${key}`}]}
 })
 const viewport = defineComponent({name:'HomeShelfViewport',emits:['visible'],template:'<div><slot/></div>'})
 const wrapper=mount(ServerWorkspace,{props:{account,initialRoute:{kind:'home',title:'Home'}},global:{
  stubs:{...stubs,HomeShelfViewport:viewport},plugins:[createPinia()],
 }})
 const requests=()=>browse.mock.calls.map(([,route])=>route.libraryId).filter(Boolean)
 try {
  await flushPromises()
  const rows=wrapper.findAllComponents({name:'HomeShelfViewport'})
  for (const row of rows) row.vm.$emit('visible',true)
  expect(requests()).toEqual(['one','two'])
  rows[2]!.vm.$emit('visible',false)
  blocked.get('one')!({items:[film]})
  await flushPromises()
  expect(requests()).toEqual(['one','two','current'])
  expect(wrapper.text()).toContain('Film current')

  rows[2]!.vm.$emit('visible',true)
  await flushPromises()
  expect(requests()).toEqual(['one','two','current','away'])
  expect(wrapper.text()).toContain('Film away')
 } finally {
  wrapper.unmount()
  for (const release of blocked.values()) release({items:[]})
 }
})
it('retries only the failed Home shelf and keeps ready cards', async () => {
 localStorage.setItem(preferenceKey(account.id),JSON.stringify({version:1,home:['nextup','latest'],favorites:[]}))
 const browse=vi.mocked(browseServer)
 browse.mockResolvedValueOnce({items:[library]})
  .mockRejectedValueOnce(new Error('Shelf unavailable'))
  .mockResolvedValueOnce({items:[film]})
  .mockResolvedValueOnce({items:[{...film,id:'recovered',name:'Recovered film'}]})
 const wrapper=mount(ServerWorkspace,{props:{account,initialRoute:{kind:'home',title:'Home'}},global:{stubs:{...stubs,HomeShelfViewport:visibleHomeShelf},plugins:[createPinia()]}})
 try{
  await flushPromises()
  expect(wrapper.get('.server-home [role="alert"]').text()).toContain('Shelf unavailable')
  await wrapper.get('.server-home [role="alert"] button').trigger('click')
  await flushPromises()
  expect(browse.mock.calls.map(([,route])=>route.category)).toEqual([undefined,'nextup','latest','nextup'])
  expect(wrapper.findAll('.server-home .poster-meta h5').map(card=>card.text())).toEqual(['Recovered film',film.name])
 }finally{wrapper.unmount()}
})

const homeRoute = { kind: 'home', title: 'Home' } as const
const controlledHomeShelf = defineComponent({
 name: 'HomeShelfViewport', emits: ['visible', 'inViewport'], template: '<div><slot/></div>',
})

type TestEndpoints = { primary: string; backupAddresses: Record<string, string>; selectedLineName: string }

async function mockHomeTransport(endpointFixture?: (args: Record<string, unknown>) => unknown) {
 const workspace = await vi.importActual<typeof import('@/features/servers/workspace')>('@/features/servers/workspace')
 vi.mocked(browseServer).mockImplementation(workspace.browseServer)
 const reads: { accountId: string; requestId: string; path: string; url: string; respond: (data: unknown, status?: number) => void }[] = []
 const selections: { accountId: string; finish: (source: typeof account) => void; fail: (error: Error) => void }[] = []
 const active = new Set<string>()
 const cancelled: string[] = []
 let peak = 0
 vi.mocked(nativeCall).mockImplementation(async (command, args) => {
  if (command === 'server_endpoints') {
   if (endpointFixture) return endpointFixture(args!)
   if (args?.action === 'get') return { endpoints: { backupAddresses: {}, selectedLineName: '' } }
   return new Promise((resolve, reject) => selections.push({
    accountId: String(args?.accountId),
    finish: source => resolve({ account: source, endpoints: { primary: source.baseUrl, backupAddresses: {}, selectedLineName: '' } }),
    fail: reject,
   }))
  }
  if (command === 'http_cancel') {
   const requestId = String(args?.requestId)
   cancelled.push(requestId)
   active.delete(requestId)
   return
  }
  if (command !== 'http_request') return
  const request = args!.request as { accountId: string; requestId: string; url: string }
  const url = new URL(request.url)
  const path = url.pathname.endsWith('/Items')
   ? url.searchParams.get('IncludeItemTypes')! : url.pathname
  active.add(request.requestId)
  peak = Math.max(peak, active.size)
  return new Promise(resolve => reads.push({
   ...request, path,
   respond(data, status = 200) {
    active.delete(request.requestId)
    resolve({ status, headers: {}, finalUrl: url.href, body: [...new TextEncoder().encode(JSON.stringify(data))] })
   },
  }))
 })
 return { reads, selections, active, cancelled, peak: () => peak }
}

function mountHomeSwitcher(accounts: (typeof account)[]) {
 const pinia = createPinia()
 const sources = useFileSourcesStore(pinia)
 sources.accounts = accounts
 const selectedId = ref(accounts[0]!.id)
 const switched: string[] = []
 const wrapper = mount({
  setup: () => () => h(ServerWorkspace, {
   key: selectedId.value,
   account: sources.accounts.find(source => source.id === selectedId.value)!,
   initialRoute: homeRoute,
   onSwitchAccount(id: string) {
    switched.push(id)
    selectedId.value = id
   },
  }),
 }, { global: { plugins: [pinia], stubs: { ...stubs, Teleport: false, HomeShelfViewport: visibleHomeShelf } } })
 return { wrapper, switched, selectedId }
}

it.each(['备用地址', '主地址'])('keeps Home and the saved line on the last same-account click (%s)', async last => {
 const first = last === '主地址' ? '备用地址' : '主地址'
 const firstName = first === '主地址' ? '' : first
 const lastName = last === '主地址' ? '' : last
 const endpoints: TestEndpoints = {
  primary: account.baseUrl,
  backupAddresses: { 备用地址: 'https://backup.synthetic.test' },
  selectedLineName: firstName,
 }
 const urlFor = (name: string) => endpoints.backupAddresses[name] ?? endpoints.primary
 const selectRequests = new Map<string, () => void>()
 const { reads } = await mockHomeTransport(args => {
  const result = () => ({ account: { ...account, baseUrl: urlFor(endpoints.selectedLineName) }, endpoints: { ...endpoints } })
  if (args.action === 'get') return result()
  const name = String(args.name)
  return new Promise(resolve => selectRequests.set(name, () => {
   endpoints.selectedLineName = name
   resolve(result())
  }))
 })
 const { wrapper, switched } = mountHomeSwitcher([{ ...account, baseUrl: urlFor(firstName) }])
 try {
  await flushPromises()
  await wrapper.get('.server-switch-trigger').trigger('click')
  await flushPromises()
  await wrapper.get('[role=menuitem][aria-expanded]').trigger('click')
  await button(wrapper, first).trigger('click')
  await button(wrapper, last).trigger('click')

  // Complete the second write first if both crossed IPC. Delaying just the reply
  // would only test the existing revision guard, after the disk order was set.
  const overtakingWrite = selectRequests.get(lastName)
  overtakingWrite?.()
  if (overtakingWrite) await flushPromises()
  selectRequests.get(firstName)!()
  await flushPromises()
  if (!overtakingWrite) selectRequests.get(lastName)!()
  await flushPromises()

  const homeRead = reads.at(-1)!
  expect(switched).toEqual([account.id])
  expect(new URL(homeRead.url).origin).toBe(urlFor(lastName))
  expect(endpoints.selectedLineName).toBe(lastName)
  expect(wrapper.get('.server-switch-trigger').text()).toContain(last)
 } finally {
  wrapper.unmount()
  for (const read of reads) read.respond({ Items: [] })
  await flushPromises()
 }
})

it('continues queued writes after a failure without navigating or closing a reopened menu', async () => {
 const { reads, selections } = await mockHomeTransport()
 const { wrapper, switched } = mountHomeSwitcher([account])
 const trigger = () => wrapper.get('.server-switch-trigger').trigger('click')
 try {
  await flushPromises()
  await trigger()
  await flushPromises()
  await button(wrapper, account.name).trigger('click')
  await button(wrapper, account.name).trigger('click')
  expect(selections).toHaveLength(1)

  await trigger()
  expect(wrapper.find('[aria-label="服务器"]').exists()).toBe(false)
  await trigger()
  selections[0]!.fail(new Error('Dismissed selection failed'))
  await flushPromises()
  expect(selections).toHaveLength(2)
  selections[1]!.finish(account)
  await flushPromises()

  expect(switched).toEqual([])
  expect(wrapper.find('[aria-label="服务器"]').exists()).toBe(true)
  expect(wrapper.text()).not.toContain('Dismissed selection failed')
 } finally {
  wrapper.unmount()
  for (const selection of selections) selection.fail(new Error('Fixture torn down'))
  for (const read of reads) read.respond({ Items: [] })
  await flushPromises()
 }
})

it('keeps the last Home switch when 12 selections complete out of order and an older selection fails', async () => {
 const accounts = Array.from({ length: 12 }, (_, i) => ({ ...account, id: `rapid-${i}`, name: `Room ${i}` }))
 const { reads, selections } = await mockHomeTransport()
 const { wrapper, switched, selectedId } = mountHomeSwitcher(accounts)
 try {
  await flushPromises()
  await wrapper.get('.server-switch-trigger').trigger('click')
  await flushPromises()
  for (const choice of wrapper.findAll('[role=menuitem]')) await choice.trigger('click')
  expect(selections.map(selection => selection.accountId)).toEqual(accounts.map(source => source.id))
  // One older success and one older error arrive before the requested room is ready.
  selections[9]!.finish(accounts[9]!)
  selections[10]!.fail(new Error('Superseded selection failed'))
  await flushPromises()
  expect(selectedId.value).toBe(accounts[0]!.id)
  expect(wrapper.text()).not.toContain('Superseded selection failed')
  selections[11]!.finish(accounts[11]!)
  await flushPromises()
  for (let i = 8; i >= 0; i--) selections[i]!.finish(accounts[i]!)
  await flushPromises()
  expect(switched).toEqual([accounts[11]!.id])
  expect(new Set(reads.map(read => read.accountId))).toEqual(new Set([accounts[0]!.id, accounts[11]!.id]))
 } finally {
  wrapper.unmount()
  for (const selection of selections) selection.fail(new Error('Fixture torn down'))
  for (const read of reads) read.respond({ Items: [] })
  await flushPromises()
 }
})

it('cancels obsolete Home IPC reads while switching through 12 servers and back from a failed Home', async () => {
 const accounts = Array.from({ length: 12 }, (_, i) => ({ ...account, id: `cycle-${i}`, name: `Room ${i}` }))
 for (const source of accounts) localStorage.setItem(preferenceKey(source.id), JSON.stringify({ version: 1, home: ['nextup', 'latest'] }))
 const { reads, selections, cancelled, active, peak } = await mockHomeTransport()
 const { wrapper, switched } = mountHomeSwitcher(accounts)
 async function select(index: number) {
  await wrapper.get('.server-switch-trigger').trigger('click')
  await wrapper.findAll('[role=menuitem]')[index]!.trigger('click')
  selections.at(-1)!.finish(accounts[index]!)
  await flushPromises()
 }
 try {
  await flushPromises()
  for (let i = 1; i < accounts.length; i++) await select(i)
  const failedServerReads = reads.filter(read => read.accountId === accounts[11]!.id)
  failedServerReads.find(read => read.path.endsWith('/Views'))!.respond({}, 503)
  await flushPromises()
  expect(wrapper.get('.server-load-error').text()).toContain('503')
  const obsolete = [...reads]
  await select(0)
  const current = reads.slice(obsolete.length)
  expect(current).toHaveLength(2)
  expect(cancelled).toEqual(expect.arrayContaining(obsolete.filter(read => !read.path.endsWith('/Views') || !failedServerReads.includes(read)).map(read => read.requestId)))
  for (const read of obsolete) read.respond({ Items: [{ Id: 'old', Name: 'Obsolete film', Type: 'Movie' }] })
  current.find(read => read.path.endsWith('/Views'))!.respond({ Items: [] })
  current.find(read => read.path.endsWith('/NextUp'))!.respond({ Items: [{ Id: 'fresh', Name: 'Current film', Type: 'Movie' }] })
  await flushPromises()
  expect(switched).toEqual([...accounts.slice(1).map(source => source.id), accounts[0]!.id])
  expect(wrapper.get('.server-home').text()).toContain('Current film')
  expect(wrapper.text()).not.toMatch(/Obsolete film|503/)
  expect(peak()).toBe(2)
 } finally {
  wrapper.unmount()
  for (const read of reads) read.respond({ Items: [] })
  await flushPromises()
  expect(active.size).toBe(0)
 }
})

it('shares the single-server Home limit between same-source shelves and statistics', async () => {
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({ version: 1, home: ['movies', 'shows', 'latest'] }))
 const { reads, active, peak } = await mockHomeTransport()
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: homeRoute },
  global: { plugins: [createPinia()], stubs: { ...stubs, HomeShelfViewport: controlledHomeShelf } },
 })
 try {
  const rows = wrapper.findAllComponents({ name: 'HomeShelfViewport' })
  rows[0]!.vm.$emit('inViewport', true)
  rows[1]!.vm.$emit('inViewport', true)
  rows[2]!.vm.$emit('visible', true)
  expect(reads.map(read => read.path)).toEqual(['/Users/u/Views', 'Movie'])
  reads[0]!.respond({ Items: [] })
  await flushPromises()
  expect(reads.map(read => read.path)).toEqual(['/Users/u/Views', 'Movie', 'Series'])
  reads[2]!.respond({ Items: [{ Id: 'series', Name: 'Visible series', Type: 'Series' }] })
  await flushPromises()
  expect(reads.at(-1)?.path).toBe('Movie,Series,Video')
  reads.at(-1)!.respond({ Items: [] })
  await flushPromises()
  expect(reads.at(-1)?.path).toBe('/Items/Counts')
  expect(wrapper.text()).toContain('Visible series')
  expect(peak()).toBe(2)
 } finally {
  wrapper.unmount()
  for (const read of reads) read.respond({ Items: [] })
  await flushPromises()
  expect(active.size).toBe(0)
 }
})

it('lets an onscreen shelf take the slot from in-flight Home statistics', async () => {
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({ version: 1, home: ['movies', 'shows'] }))
 const { reads, cancelled, peak } = await mockHomeTransport()
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: homeRoute },
  global: { plugins: [createPinia()], stubs: { ...stubs, HomeShelfViewport: controlledHomeShelf } },
 })
 try {
  const rows = wrapper.findAllComponents({ name: 'HomeShelfViewport' })
  rows[0]!.vm.$emit('inViewport', true)
  reads[0]!.respond({ Items: [] })
  await flushPromises()
  const statistics = reads.at(-1)!
  expect(statistics.path).toBe('/Items/Counts')
  rows[1]!.vm.$emit('inViewport', true)
  await flushPromises()
  expect(cancelled).toEqual([statistics.requestId])
  const visible = reads.at(-1)!
  expect(visible.path).toBe('Series')
  visible.respond({ Items: [{ Id: 'series', Name: 'Current series', Type: 'Series' }] })
  await flushPromises()
  const retry = reads.at(-1)!
  expect(retry.path).toBe('/Items/Counts')
  expect(retry.requestId).not.toBe(statistics.requestId)
  retry.respond({ MovieCount: 7 })
  statistics.respond({ MovieCount: 999 })
  await flushPromises()
  expect(wrapper.text()).toContain('Current series')
  expect(wrapper.get('.statistics-row').text()).toContain('7')
  expect(wrapper.text()).not.toContain('999')
  expect(peak()).toBe(2)
 } finally {
  wrapper.unmount()
  for (const read of reads) read.respond({ Items: [] })
  await flushPromises()
 }
})
it('shows a server-specific empty state after a successful empty response', async () => {
 vi.mocked(browseServer).mockResolvedValueOnce({ items: [] })
 const wrapper = mount(ServerWorkspace, { props: { account: { ...account, id: 'empty-server' } }, global: { stubs } })
 expect(wrapper.find('.server-empty').exists()).toBe(false)
 expect(wrapper.get('.server-load-indicator [role="status"]').attributes('aria-label')).toBeTruthy()
 expect(wrapper.get('.server-load-indicator').text()).toBe('')
 await flushPromises()
 expect(wrapper.find('.server-load-indicator').exists()).toBe(false)
 expect(wrapper.get('.server-empty').text()).toBe('此服务器暂无可浏览的媒体库')
 expect(wrapper.text()).not.toContain('新增文件来源')
 expect(wrapper.find('[role="alert"]').exists()).toBe(false)
 wrapper.unmount()
})
it('shows a top error banner and retries the same server route', async () => {
 vi.mocked(browseServer).mockRejectedValueOnce(new Error('Synthetic transport failure'))
 const wrapper = mount(ServerWorkspace, { props: { account: { ...account, id: 'offline' } }, global: { stubs } })
 await flushPromises()
 expect(wrapper.get('.server-load-error[role="alert"]').text()).toContain('Synthetic transport failure')
 expect(wrapper.find('.server-empty').exists()).toBe(false)
 expect(wrapper.find('.library-card').exists()).toBe(false)

 await button(wrapper, '重试').trigger('click')
 await flushPromises()
 const [firstAccount, firstRoute, firstOptions] = vi.mocked(browseServer).mock.calls[0]!
 const [retryAccount, retryRoute, retryOptions] = vi.mocked(browseServer).mock.calls[1]!
 const {signal:firstSignal,...firstQuery}=firstOptions!
 const {signal:retrySignal,...retryQuery}=retryOptions!
 expect([retryAccount,retryRoute,retryQuery]).toEqual([firstAccount,firstRoute,firstQuery])
 expect(firstSignal?.aborted).toBe(true)
 expect(retrySignal?.aborted).toBe(false)
 expect(wrapper.find('[role="alert"]').exists()).toBe(false)
 expect(wrapper.get('.library-card h4').text()).toBe(library.name)
 wrapper.unmount()
})
it('keeps cached libraries visible after a failed reload and opens the selected music library', async () => {
 const owner = { ...account, id: 'emby-music', providerId: 'emby' as const }
 const music = normalizeItem({ Id: 'music', Name: '音乐', CollectionType: 'music' }, false, true)
 const track = normalizeItem({ Id: 'track', Name: '测试歌曲', Type: 'Audio' }, false)
 vi.mocked(browseServer).mockResolvedValueOnce({ items: [music] })
 const first = mount(ServerWorkspace, { props: { account: owner }, global: { stubs } })
 await flushPromises()
 first.unmount()

 vi.mocked(browseServer).mockRejectedValueOnce(new Error('离线')).mockResolvedValueOnce({ items: [track] })
 const wrapper = mount(ServerWorkspace, { props: { account: owner }, global: { stubs } })
 await flushPromises()
 expect(wrapper.get('.server-load-error').text()).toContain('离线')
 expect(wrapper.get('.library-card h4').text()).toBe('音乐')
 await wrapper.get('.library-card').trigger('click')
 await flushPromises()
 expect(vi.mocked(browseServer).mock.lastCall?.[1]).toMatchObject({ kind: 'category', category: 'music', id: 'music' })
 expect(wrapper.get('.server-music-tracks').text()).toContain('测试歌曲')
 wrapper.unmount()
})
it('initialRoute enters season children, account changes invalidate previous responses', async () => {
 let resolve!: (value: { items: typeof film[] }) => void
 vi.mocked(browseServer).mockImplementationOnce(() => new Promise(r => { resolve = r }))
 const wrapper = mount(ServerWorkspace, { props: { account, initialRoute: { kind: 'children', id: 'season', title: 'Season 2' } }, global: { stubs } })
 await wrapper.setProps({ account: { ...account, id: 'synthetic-b' } }); await flushPromises(); resolve({ items: [film] }); await flushPromises()
 expect(wrapper.findAll('.library-card h4').map(v=>v.text())).toEqual(['Films']); expect(vi.mocked(browseServer).mock.calls[1]?.[0].id).toBe('synthetic-b'); wrapper.unmount()
})
it('keeps the selected library when the parent replaces equivalent account and route props', async () => {
 const initialRoute = { kind: 'root' as const, title: '媒体库' }
 vi.mocked(browseServer).mockImplementation(async (_account, route) => ({ items: route.kind === 'root' ? [library] : [film] }))
 const wrapper = mount(ServerWorkspace, { props: { account, initialRoute }, global: { stubs } })
 await flushPromises()
 await wrapper.get('.library-card').trigger('click')
 await flushPromises()
 const callCount = vi.mocked(browseServer).mock.calls.length
 await wrapper.setProps({ account: { ...account }, initialRoute: { ...initialRoute } })
 await flushPromises()
 expect(vi.mocked(browseServer).mock.calls.length).toBe(callCount)
 expect(wrapper.get('.library-card h4').text()).toBe(film.name)
 wrapper.unmount()
})
it('category menus offer Favorites only and queue loop calls the shared playMany mode', async () => {
 const wrapper = mount(ServerWorkspace, { props: { account, initialRoute: { kind: 'category', category: 'movies', title: 'Movies' } }, global: { stubs } }); await flushPromises()
 await wrapper.get('.library-card').trigger('contextmenu'); const menu = wrapper.find('[role=menu]'); expect(menu.text()).toContain('添加到收藏夹'); expect(menu.text()).not.toContain('添加到主页')
 await button(wrapper,'循环播放').trigger('click'); await flushPromises(); expect(playMany).toHaveBeenCalledWith([expect.objectContaining({ sourceId: account.id, fileId: film.id, local: false })], 'loop'); wrapper.unmount()
})
it('refreshes the list and Home when marking a selection partly fails', async () => {
 const second = normalizeItem({ Id: 'film2', Name: 'Second film', Type: 'Movie' }, false)
 vi.mocked(browseServer).mockResolvedValue({ items: [film, second] })
 vi.mocked(setWatched).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Second write failed'))
 const changed = vi.fn()
 window.addEventListener('boxplayer:server-home-changed', changed)
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'category', category: 'movies', title: 'Movies' } }, global: { stubs },
 })
 try {
  await flushPromises()
  await wrapper.get('[aria-label="更多媒体操作"]').trigger('click')
  await button(wrapper, '选择').trigger('click')
  await button(wrapper, '全选／取消全选').trigger('click')
  await button(wrapper, '标记为已观看').trigger('click')
  await flushPromises()
  expect(vi.mocked(setWatched).mock.calls.map(([, id]) => id)).toEqual([film.id, second.id])
  expect(vi.mocked(browseServer)).toHaveBeenCalledTimes(2)
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ detail: account.id }))
  expect(wrapper.text()).toContain('Second write failed')
 } finally {
  wrapper.unmount()
  window.removeEventListener('boxplayer:server-home-changed', changed)
 }
})
it('video download uses the owning account native save command and handles cancel without completion', async () => {
 vi.mocked(browseServer).mockResolvedValue({ items: [film] }); vi.mocked(nativeCall).mockResolvedValue(false)
 const wrapper = mount(ServerWorkspace, { props: { account }, global: { stubs } }); await flushPromises()
 await wrapper.get('.library-card').trigger('contextmenu'); await button(wrapper,'下载').trigger('click'); await flushPromises()
 expect(nativeCall).toHaveBeenCalledWith('source_download', { accountId: account.id, fileId: film.id, name: film.name }); expect(wrapper.emitted('download-complete')).toBeUndefined(); wrapper.unmount()
})
it('searchRevision repeats an identical scoped search and initialRoute changes navigate without touching other files', async () => {
 const wrapper = mount(ServerWorkspace, { props: { account, searchQuery: 'Film', searchRevision: 1 }, global: { stubs } }); await flushPromises()
 expect(vi.mocked(browseServer).mock.calls[0]?.[1]).toMatchObject({ kind: 'search', query: 'Film' })
 await wrapper.setProps({ searchRevision: 2 }); await flushPromises(); expect(vi.mocked(browseServer).mock.calls.at(-1)?.[1].query).toBe('Film')
 await wrapper.setProps({ searchQuery: '', initialRoute: { kind: 'children', id: 'show', title: 'Show' } }); await flushPromises(); expect(vi.mocked(browseServer).mock.calls.at(-1)?.[1].id).toBe('show'); wrapper.unmount()
})
it('keeps endpoint editing in the source menu rather than adding it to media details', async () => {
 vi.mocked(serverDetail).mockResolvedValue(film)
 const wrapper = mount(ServerWorkspace, {props:{account,initialRoute:{kind:'detail',id:film.id,title:film.name}},global:{stubs}});await flushPromises()
 expect(wrapper.findAll('button').some(button=>button.text()==='服务器线路')).toBe(false)
 expect(vi.mocked(nativeCall).mock.calls.some(call=>call[0]==='account_update_metadata')).toBe(false)
 wrapper.unmount()
})

it('cancels a mounted poster before replacing it or leaving its page', async () => {
 const load = vi.mocked(serverArtwork)
 load.mockImplementation(() => new Promise(() => {}))
 const wrapper = mount(ServerArtwork, { props: { account, path: 'Items/first/Images/Primary' } })
 try {
  await wrapper.setProps({ path: 'Items/second/Images/Primary' })
  const first = load.mock.calls[0]?.[2]
  const second = load.mock.calls[1]?.[2]
  expect(first?.aborted).toBe(true)
  expect(second?.aborted).toBe(false)
  wrapper.unmount()
  expect(second?.aborted).toBe(true)
 } finally {
  if (wrapper.exists()) wrapper.unmount()
  load.mockReset()
 }
})
it('revokes replaced, stale and unmounted artwork blobs while preserving owning-account requests', async () => {
 let resolve!: (value: string) => void; vi.mocked(serverArtwork).mockImplementationOnce(() => new Promise(r=>{resolve=r})).mockResolvedValueOnce('blob:new')
 const revoke = vi.fn(); vi.stubGlobal('URL', Object.assign(URL, { revokeObjectURL: revoke }))
 const wrapper = mount(ServerArtwork, { props: { account, path: 'Items/old/Images/Primary' } }); await wrapper.setProps({ path: 'Items/new/Images/Primary' }); await flushPromises(); resolve('blob:old'); await flushPromises()
 expect(revoke).toHaveBeenCalledWith('blob:old'); expect(wrapper.find('img').attributes('src')).toBe('blob:new'); expect(vi.mocked(serverArtwork).mock.calls[1]?.[0].id).toBe(account.id); wrapper.unmount(); expect(revoke).toHaveBeenCalledWith('blob:new')
})

it('only starts artwork for server listing cards that approach the viewport', async () => {
 const load = vi.mocked(serverArtwork).mockResolvedValue('blob:listing-artwork')
 let notify!: IntersectionObserverCallback
 const targets: Element[] = []
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: IntersectionObserverCallback) { notify = callback }
  observe(element: Element) { targets.push(element) }
  unobserve() {}
  disconnect() {}
 })
 const items = [
  { ...film, imagePath: 'Items/film/Images/Primary' },
  { ...film, id: 'second', name: 'Second', imagePath: 'Items/second/Images/Primary' },
 ]
 const wrapper = mount(ServerListing, { props: { account, items, mode: 'grid' }, attachTo: document.body })
 try {
  await flushPromises()
  expect(targets).toHaveLength(2)
  expect(load).not.toHaveBeenCalled()
  notify([{ target: targets[1]!, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
  await flushPromises()
  expect(load).toHaveBeenCalledExactlyOnceWith(account, items[1]!.imagePath, expect.any(AbortSignal))
  expect(wrapper.get('img').attributes('alt')).toBe('Second')
 } finally {
  wrapper.unmount()
  load.mockReset()
  vi.unstubAllGlobals()
 }
})

it('shares single-server Home poster URLs and releases the old user’s artwork on switch', async () => {
 localStorage.setItem(preferenceKey(account.id), JSON.stringify({
  version: 1, home: ['latest', 'resume'], favorites: [], portrait: false,
 }))
 const ready = { ...film, imagePath: 'Items/film/Images/Primary?maxWidth=400' }
 const pending = { ...film, id: 'pending', name: 'Pending', imagePath: 'Items/pending/Images/Primary?maxWidth=400' }
 const browse = vi.mocked(browseServer)
 browse.mockImplementation(async (_owner, route) => ({
  items: route.kind === 'root' ? [library] : [ready, pending],
 }))
 const replacement = { ...account, userId: 'replacement-user' }
 let finishOld!: (url: string) => void
 let nextUrl = 0
 const load = vi.mocked(serverArtwork).mockImplementation(async (owner, path) => {
  if (owner.userId === replacement.userId) return 'blob:new-' + path.split('/')[1] + '-' + ++nextUrl
  if (path === ready.imagePath) return 'blob:old-film-' + ++nextUrl
  return new Promise(resolve => { finishOld = resolve })
 })
 const revoke = vi.spyOn(URL, 'revokeObjectURL')
 vi.stubGlobal('IntersectionObserver', class {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
   const boundingClientRect = new DOMRectReadOnly(0, 0, 320, 180)
   this.callback([{ target, isIntersecting: true, boundingClientRect } as IntersectionObserverEntry], {} as IntersectionObserver)
  }
  unobserve() {}
  disconnect() {}
 })
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'home', title: 'Home' } },
  global: {
   stubs: { ...stubs, ServerArtwork: false, HomeShelfViewport: visibleHomeShelf },
   plugins: [createPinia()],
  },
 })
 const urls = (title: string) => wrapper.findAll(`.server-home img[alt="${title}"]`).map(img => img.attributes('src'))
 try {
  await flushPromises()
  expect(load.mock.calls.map(([, path]) => path).sort()).toEqual([ready.imagePath, pending.imagePath].sort())
  expect(load.mock.calls.map(([, , , rendition]) => rendition)).toEqual([
   { width: 320, height: 192 }, { width: 320, height: 192 },
  ])
  const oldUrl = urls(ready.name)[0]
  expect(oldUrl).toMatch(/^blob:old-film-/)
  expect(urls(ready.name)).toEqual([oldUrl, oldUrl])
  expect(wrapper.get('.resume-strip img').attributes('src')).toBe(oldUrl)
  const oldSignal = load.mock.calls.find(([, path]) => path === pending.imagePath)?.[2]
  expect(oldSignal?.aborted).toBe(false)

  await wrapper.get(`.server-home img[alt="${ready.name}"]`).trigger('error')
  expect(urls(ready.name)).toEqual([oldUrl])
  expect(revoke).not.toHaveBeenCalled()

  await wrapper.setProps({ account: replacement })
  await flushPromises()
  expect(oldSignal?.aborted).toBe(true)
  expect(revoke.mock.calls).toEqual([[oldUrl]])
  const newFilm = urls(ready.name)[0]
  const newPending = urls(pending.name)[0]
  expect(newFilm).toMatch(/^blob:new-film-/)
  expect(newPending).toMatch(/^blob:new-pending-/)
  expect(urls(ready.name)).toEqual([newFilm, newFilm])
  expect(urls(pending.name)).toEqual([newPending, newPending])
  expect(load.mock.calls.slice(2).map(([owner]) => owner.userId)).toEqual([replacement.userId, replacement.userId])

  finishOld('blob:old-pending')
  await flushPromises()
  expect(urls(pending.name)).toEqual([newPending, newPending])
  expect(revoke.mock.calls).toEqual([[oldUrl], ['blob:old-pending']])

  await button(wrapper, '媒体库').trigger('click')
  await flushPromises()
  expect(revoke.mock.calls.flat().sort()).toEqual([oldUrl, 'blob:old-pending', newFilm, newPending].sort())
 } finally {
  wrapper.unmount()
  finishOld?.('blob:old-pending')
  revoke.mockRestore()
  load.mockReset()
  browse.mockReset()
  vi.unstubAllGlobals()
 }
})

it('reads shelf artwork on entry, cancels it on exit and keeps completed posters during scrolling', async () => {
 const load = vi.mocked(serverArtwork)
 let notify!: IntersectionObserverCallback
 let target!: Element
 const unobserve = vi.fn()
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: IntersectionObserverCallback) { notify = callback }
  observe(element: Element) { target = element }
  unobserve = unobserve
  disconnect() {}
 })
 let resolveObsolete!: (value: string) => void
 load.mockImplementationOnce(() => new Promise(resolve => { resolveObsolete = resolve }))
  .mockResolvedValueOnce('blob:visible')
  .mockResolvedValueOnce('blob:replacement')
 const wrapper = mount(ServerArtwork, { props: { account, path: 'Items/initial/Images/Primary', deferUntilVisible: true }, attachTo: document.body })
 const visibility = async (isIntersecting: boolean) => {
  notify([{ target, isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
  await flushPromises()
 }
 try {
  await flushPromises()
  expect(load).not.toHaveBeenCalled()
  await visibility(false)
  expect(load).not.toHaveBeenCalled()
  await visibility(true)
  expect(load).toHaveBeenCalledTimes(1)
  await visibility(false)
  expect(load.mock.calls[0]?.[2]?.aborted).toBe(true)
  await visibility(true)
  expect(wrapper.get('img').attributes('src')).toBe('blob:visible')
  resolveObsolete('blob:obsolete')
  await flushPromises()
  expect(wrapper.get('img').attributes('src')).toBe('blob:visible')

  await visibility(false)
  expect(wrapper.get('img').attributes('src')).toBe('blob:visible')
  await visibility(true)
  expect(load).toHaveBeenCalledTimes(2)

  await visibility(false)
  await wrapper.setProps({ path: 'Items/replacement/Images/Primary' })
  expect(wrapper.find('img').exists()).toBe(false)
  expect(load).toHaveBeenCalledTimes(2)
  await visibility(true)
  expect(load.mock.calls[2]?.[1]).toBe('Items/replacement/Images/Primary')
  expect(wrapper.get('img').attributes('src')).toBe('blob:replacement')
 } finally {
  wrapper.unmount()
  vi.unstubAllGlobals()
  load.mockReset()
 }
 expect(unobserve).toHaveBeenCalledWith(target)
})

it('series and seasons open detail synopses and episode panels, then expose exact cast pages', async () => {
 const show = normalizeItem({ Id:'show',Name:'Show',Type:'Series',Overview:'Show synopsis',People:[{Id:'actor',Name:'Actor',Role:'Lead'}] },false)
 const season = normalizeItem({ Id:'season',Name:'Season 1',Type:'Season',Overview:'Season synopsis' },false)
 const episode = normalizeItem({ Id:'episode',Name:'Episode 1',Type:'Episode',Overview:'Episode synopsis',ParentId:'season' },false)
 vi.mocked(browseServer).mockImplementation(async (_account,route) => ({items:route.id==='show'?[season]:route.id==='season'?[episode]:[show]}))
 vi.mocked(serverDetail).mockImplementation(async (_account,id) => id==='show'?show:id==='season'?season:episode)
 const wrapper=mount(ServerWorkspace,{props:{account,initialRoute:{kind:'category',category:'shows',id:'library',libraryId:'library',title:'TV'}},global:{stubs}});await flushPromises()
 await wrapper.get('.library-card').trigger('click');await flushPromises();expect(wrapper.getComponent(MediaDetailPage).get('.hero-title').text()).toBe('Show');expect(wrapper.text()).toContain('Episode synopsis');expect(wrapper.text()).toContain('Season 1');expect(wrapper.text()).toContain('演职员');expect(wrapper.getComponent(MediaDetailPage).get('.detail-header').text()).toBe('Show')
 await wrapper.get('.cast-card').trigger('click');await flushPromises();expect(vi.mocked(browseServer).mock.calls.at(-1)?.[1]).toMatchObject({personId:'actor',id:'library',category:'all'})
 ;(wrapper.vm as unknown as {navigate:(route:unknown)=>void}).navigate({kind:'detail',id:'season',title:'Season 1',libraryId:'library'});await flushPromises();expect(wrapper.getComponent(MediaDetailPage).get('.hero-title').text()).toBe('Season 1');expect(wrapper.text()).toContain('Episode synopsis');expect(wrapper.text()).toContain('Episode 1');expect(wrapper.get('[title="评分"]').attributes('disabled')).toBeUndefined();wrapper.unmount()
})
it('keeps episode rows and errors tied to the latest season request', async () => {
 const show = normalizeItem({ Id: 'show', Name: 'Show', Type: 'Series' }, false)
 const seasons = [1, 2].map(number => normalizeItem({
  Id: `season-${number}`, Name: `Season ${number}`, Type: 'Season',
 }, false))
 const episodePage = (name: string) => ({ items: [normalizeItem({
  Id: name, Name: name, Type: 'Episode', IndexNumber: 1,
 }, false)] })
 let resolveOld!: (page: ServerPage) => void
 let resolveCurrent!: (page: ServerPage) => void
 let rejectOld!: (cause: Error) => void
 let rejectCurrent!: (cause: Error) => void
 const browse = vi.mocked(browseServer)
 browse.mockResolvedValueOnce({ items: seasons })
  .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
  .mockResolvedValueOnce(episodePage('Second season'))
  .mockImplementationOnce(() => new Promise(resolve => { resolveCurrent = resolve }))
  .mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject }))
  .mockResolvedValueOnce(episodePage('First season again'))
  .mockImplementationOnce(() => new Promise((_, reject) => { rejectCurrent = reject }))
  .mockResolvedValueOnce(episodePage('Retried second season'))
 vi.mocked(serverDetail).mockResolvedValueOnce(show)
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'detail', id: show.id, title: show.name } },
  global: { stubs },
 })
 const episode = () => wrapper.find('.episodes-section .episode-title')
 const chooseSeason = async (label: string) => {
  await wrapper.get('.season-picker-trigger').trigger('click')
  const option = wrapper.findAll('.season-picker-menu button').find(b => b.text().includes(label))
  if (!option) throw new Error('Missing season option: ' + label)
  await option.trigger('click')
 }
 try {
  await flushPromises()
  const firstSignal = browse.mock.lastCall?.[2]?.signal
  await chooseSeason('Season 2')
  await flushPromises()
  expect(firstSignal?.aborted).toBe(true)
  expect(episode().text()).toContain('Second season')
  await chooseSeason('Season 1')
  expect(episode().exists()).toBe(false)
  expect(wrapper.get('.play-button').attributes('disabled')).toBeDefined()
  resolveCurrent(episodePage('Current first season'))
  await flushPromises()
  resolveOld(episodePage('Stale first season'))
  await flushPromises()
  expect(episode().text()).toContain('Current first season')

  await chooseSeason('Season 2')
  await chooseSeason('Season 1')
  rejectOld(new Error('Stale failure'))
  await flushPromises()
  expect(episode().text()).toContain('First season again')
  expect(wrapper.find('[role=alert]').exists()).toBe(false)

  await chooseSeason('Season 2')
  rejectCurrent(new Error('Current failure'))
  await flushPromises()
  expect(wrapper.get('[role=alert]').text()).toContain('Current failure')
  await wrapper.get('[role=alert] button').trigger('click')
  await flushPromises()
  expect(browse.mock.lastCall?.[1]).toMatchObject({ kind: 'children', id: 'season-2', seriesId: 'show' })
  expect(wrapper.find('[role=alert]').exists()).toBe(false)
  expect(episode().text()).toContain('Retried second season')
 } finally { wrapper.unmount() }
})

it('opens the season dropdown popup even for a single season', async () => {
 const show = normalizeItem({ Id: 'show', Name: 'Show', Type: 'Series' }, false)
 const season = normalizeItem({ Id: 'season-1', Name: '第 1 季', Type: 'Season' }, false)
 const ep = normalizeItem({ Id: 'ep-1', Name: 'Ep 1', Type: 'Episode', IndexNumber: 1 }, false)
 vi.mocked(serverDetail).mockResolvedValueOnce(show)
 vi.mocked(browseServer).mockResolvedValueOnce({ items: [season] }).mockResolvedValueOnce({ items: [ep] })
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'detail', id: show.id, title: show.name } },
  global: { stubs },
 })
 try {
  await flushPromises()
  expect(wrapper.find('.season-picker-menu').exists()).toBe(false)
  await wrapper.get('.season-picker-trigger').trigger('click')
  expect(wrapper.find('.season-picker-menu').exists()).toBe(true)
  expect(wrapper.findAll('.season-picker-menu button').map(b => b.text())).toEqual(['第 1 季当前'])
 } finally { wrapper.unmount() }
})
it('server facet index opens exact child route within the same library', async () => {
 vi.mocked(serverFacets).mockResolvedValue([{value:'科幻',label:'科幻',count:3}])
 const wrapper=mount(ServerWorkspace,{props:{account,initialRoute:{kind:'category',category:'movies',id:'library',libraryId:'library',facet:'genre',title:'类型'}},global:{stubs}});await flushPromises()
 expect(serverFacets).toHaveBeenCalledWith(expect.objectContaining({id:account.id}),expect.objectContaining({id:'library',category:'movies',facet:'genre'}));await button(wrapper,'科幻 (3)').trigger('click');await flushPromises();expect(vi.mocked(browseServer).mock.calls.at(-1)?.[1]).toMatchObject({id:'library',libraryId:'library',category:'movies',facet:'genre',value:'科幻'});wrapper.unmount()
})
it('respects defaultLayout and per-account remembered layout while portrait remains independent', async () => {
 const { setDisplayPreference, generalPreferences } = await import('@/features/library/displayPreferences')
 setDisplayPreference('general', 'defaultLayout', 'list')
 setDisplayPreference('general', 'rememberLayout', false)
 const wrapper = mount(ServerWorkspace, { props: { account }, global: { stubs } })
 try {
  await flushPromises()
  expect(wrapper.find('.library-shell').classes()).toContain('library-shell-list')
  await wrapper.get('[aria-label="网格视图"]').trigger('click')
  expect(generalPreferences.defaultLayout).toBe('list')
  await wrapper.setProps({ account: { ...account, id: 'another' } })
  await flushPromises()
  expect(wrapper.find('.library-shell').classes()).toContain('library-shell-list')

  setDisplayPreference('general', 'defaultLayout', 'grid')
  setDisplayPreference('general', 'rememberLayout', true)
  await flushPromises()
  await wrapper.get('[aria-label="列表视图"]').trigger('click')
  expect(wrapper.find('.library-shell').classes()).toContain('library-shell-list')
  await wrapper.setProps({ account: { ...account, id: 'synthetic-b' } })
  await flushPromises()
  expect(wrapper.find('.library-shell').classes()).not.toContain('library-shell-list')
  await wrapper.setProps({ account: { ...account, id: 'another' } })
  await flushPromises()
  expect(wrapper.find('.library-shell').classes()).toContain('library-shell-list')
 } finally {
  setDisplayPreference('general', 'defaultLayout', 'grid')
  setDisplayPreference('general', 'rememberLayout', false)
  wrapper.unmount()
 }
})
it('saving favorites broadcasts the account-specific Home change event', async () => {
 const events:CustomEvent[]=[];const listener=(event:Event)=>events.push(event as CustomEvent);window.addEventListener('boxplayer:server-home-changed',listener)
 const wrapper=mount(ServerWorkspace,{props:{account,initialRoute:{kind:'category',category:'movies',title:'Movies'}},global:{stubs}});await flushPromises();await wrapper.get('[aria-label="更多媒体操作"]').trigger('click');await button(wrapper,'添加到收藏夹').trigger('click');await wrapper.find('[role=dialog]').trigger('submit');await flushPromises();expect(events.at(-1)?.detail).toBe(account.id);window.removeEventListener('boxplayer:server-home-changed',listener);wrapper.unmount()
})
it('file management hides delete while keeping real share and personal rating actions available', async () => {
 const {generalPreferences}=await import('@/features/library/displayPreferences');generalPreferences.fileManagement=false
 vi.mocked(browseServer).mockResolvedValue({items:[film]});const wrapper=mount(ServerWorkspace,{props:{account},global:{stubs}});await flushPromises();await wrapper.get('.library-card').trigger('contextmenu');expect(wrapper.find('[role=menu]').text()).not.toContain('删除');expect(button(wrapper,'分享').attributes('disabled')).toBeUndefined();expect(button(wrapper,'个人评分').attributes('disabled')).toBeUndefined();generalPreferences.fileManagement=true;wrapper.unmount()
})

it('local raster data renders without gateway requests and is never revoked as a Blob', async () => {
 const data='data:image/png;base64,iVBORw0KGgo=', revoke=vi.fn();vi.stubGlobal('URL',Object.assign(URL,{revokeObjectURL:revoke}))
 const wrapper=mount(ServerArtwork,{props:{account,path:data}});await flushPromises();expect(wrapper.find('img').attributes('src')).toBe(data);expect(serverArtwork).not.toHaveBeenCalled()
 await wrapper.setProps({path:'data:image/svg+xml;base64,PHN2Zz4='});await flushPromises();expect(wrapper.find('img').exists()).toBe(false);expect(serverArtwork).not.toHaveBeenCalled();wrapper.unmount();expect(revoke).not.toHaveBeenCalled()
})
it('native cover selection previews and persists bounded data; cancel preserves the saved cover', async () => {
 const data='data:image/png;base64,iVBORw0KGgo='
 const route={kind:'category' as const,category:'movies' as const,title:'Movies'}, {putFavorite,writePreferences}=await import('@/features/servers/preferences')
 writePreferences(account.id,putFavorite(readPreferences(account.id),route,'My movies'))
 const wrapper=mount(ServerWorkspace,{props:{account,initialRoute:route},global:{stubs}});await flushPromises();await wrapper.get('[aria-label="更多媒体操作"]').trigger('click');await button(wrapper,'选择封面').trigger('click')
 vi.mocked(nativeCall).mockResolvedValueOnce(data);await button(wrapper,'选择图片').trigger('click');await flushPromises();expect(nativeCall).toHaveBeenLastCalledWith('choose_cover_image');await wrapper.find('[role=dialog]').trigger('submit');await flushPromises();expect(readPreferences(account.id).favorites[0]?.cover).toBe(data)
 await wrapper.get('[aria-label="更多媒体操作"]').trigger('click');await button(wrapper,'选择封面').trigger('click');vi.mocked(nativeCall).mockResolvedValueOnce(null);await button(wrapper,'选择图片').trigger('click');await flushPromises();await wrapper.find('[role=dialog]').trigger('submit');await flushPromises();expect(readPreferences(account.id).favorites[0]?.cover).toBe(data);wrapper.unmount()
})


it('returns a directly opened category to the library root before leaving the server', async () => {
 const initialRoute = { kind: 'category' as const, category: 'movies' as const, title: 'Movies' }
 const wrapper = mount(ServerWorkspace, { props: { account, initialRoute, navigationRevision: 1 }, global: { stubs } })
 await flushPromises()
 const workspace = wrapper.vm as unknown as { goBack: () => boolean }
 expect(wrapper.emitted('can-go-back')?.at(-1)).toEqual([true])
 expect(workspace.goBack()).toBe(true)
 await flushPromises()
 expect(vi.mocked(browseServer).mock.calls.at(-1)?.[1].kind).toBe('root')
 expect(wrapper.emitted('go-back')).toBeUndefined()
 await wrapper.setProps({ navigationRevision: 2 })
 await flushPromises()
 expect(vi.mocked(browseServer).mock.calls.at(-1)?.[1]).toEqual(initialRoute)
 wrapper.unmount()
})

it('replaces a scoped search so Back returns to the category', async () => {
 const initialRoute = { kind: 'category' as const, category: 'movies' as const, title: 'Movies' }
 const wrapper = mount(ServerWorkspace, { props: { account, initialRoute }, global: { stubs } })
 await wrapper.setProps({ searchQuery: 'first', searchRevision: 1 })
 await wrapper.setProps({ searchQuery: 'second', searchRevision: 2 })
 await flushPromises()
 expect(vi.mocked(browseServer).mock.calls.at(-1)?.[1].query).toBe('second')
 expect((wrapper.vm as unknown as { goBack: () => boolean }).goBack()).toBe(true)
 await flushPromises()
 expect(vi.mocked(browseServer).mock.calls.at(-1)?.[1]).toEqual(initialRoute)
 wrapper.unmount()
})

it('appends near the bottom and retries failed pages without resetting the list', async () => {
 const callbacks: IntersectionObserverCallback[] = []
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: IntersectionObserverCallback) { callbacks.push(callback) }
  observe() {}
  disconnect() {}
 })
 const browse = vi.mocked(browseServer)
 const second = { ...film, id: 'second', name: 'Second' }
 browse.mockResolvedValueOnce({items:[film],nextOffset:1})
  .mockRejectedValueOnce(new Error('page timeout'))
  .mockResolvedValueOnce({items:[film,second]})
 const wrapper = mount(ServerWorkspace,{props:{account,initialRoute:{kind:'category',category:'movies',title:'Movies'}},global:{stubs}})
 try {
  await flushPromises()
  expect(wrapper.text()).not.toContain('加载更多')
  const observer = callbacks.at(-1)!
  observer([{isIntersecting:false} as IntersectionObserverEntry],{} as IntersectionObserver)
  expect(browse).toHaveBeenCalledTimes(1)
  observer([{isIntersecting:true} as IntersectionObserverEntry],{} as IntersectionObserver)
  observer([{isIntersecting:true} as IntersectionObserverEntry],{} as IntersectionObserver)
  await flushPromises()
  expect(browse).toHaveBeenCalledTimes(2)
  expect(wrapper.get('.server-page-end [role="alert"]').text()).toContain('page timeout')
  expect(wrapper.findAll('.library-card')).toHaveLength(1)
  await wrapper.get('.server-page-end button').trigger('click')
  await flushPromises()
  expect(browse.mock.calls.at(-1)?.[2]).toMatchObject({offset:1})
  expect(wrapper.findAll('.library-card')).toHaveLength(2)
  expect(wrapper.find('.server-page-end').exists()).toBe(false)
 } finally {
  wrapper.unmount()
  vi.unstubAllGlobals()
 }
})

it.each(['append', 'navigate'])('%s keeps playback bound to its original server listing', async action => {
 const callbacks: IntersectionObserverCallback[] = []
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: IntersectionObserverCallback) { callbacks.push(callback) }
  observe() {}
  disconnect() {}
 })
 let finishQueue!: (value: typeof film[]) => void
 vi.mocked(collectPlayable).mockImplementationOnce(() => new Promise(resolve => { finishQueue = resolve }))
 const folder = normalizeItem({ Id: 'folder', Name: 'Folder', Type: 'Folder' }, false)
 vi.mocked(browseServer).mockResolvedValueOnce({ items: [folder], nextOffset: 1 }).mockResolvedValueOnce({ items: [film] })
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'children', id: 'section:1', title: 'Films' } },
  global: { stubs, plugins: [createPinia()] },
 })
 try {
  await flushPromises()
  await wrapper.get('.library-card').trigger('contextmenu')
  await button(wrapper, '播放').trigger('click')
  expect(collectPlayable).toHaveBeenCalledOnce()
  if (action === 'append') {
   callbacks.at(-1)!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
   await flushPromises()
   expect(wrapper.findAll('.library-card')).toHaveLength(2)
  } else {
   await wrapper.setProps({ initialRoute: { kind: 'children', id: 'section:2', title: 'Other films' } })
   await flushPromises()
   expect(wrapper.get('.library-card h4').text()).toBe(film.name)
   expect(wrapper.findAll('.library-card')).toHaveLength(1)
  }
  finishQueue([film])
  await flushPromises()
  if (action === 'append') {
   expect(playMany).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ sourceId: account.id, fileId: film.id })], 'play')
  } else {
   expect(playMany).not.toHaveBeenCalled()
  }
 } finally {
  wrapper.unmount()
  vi.unstubAllGlobals()
 }
})

it('reuses Plex aggregate pages until the browsing query or connection changes', async () => {
 const owner = { ...account, providerId: 'plex' as const }
 const initialRoute = { kind: 'category', category: 'movies', title: 'Movies' } as const
 const callbacks: IntersectionObserverCallback[] = []
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: IntersectionObserverCallback) { callbacks.push(callback) }
  observe() {}
  disconnect() {}
 })
 const calls: URL[] = []
 vi.mocked(nativeCall).mockImplementation(async (command, args) => {
  if (command !== 'http_request') return true
  const url = new URL((args?.request as { url: string }).url)
  calls.push(url)
  const offset = Number(url.searchParams.get('X-Plex-Container-Start'))
  const metadata = Array.from({ length: Math.min(100, 130 - offset) }, (_, index) => {
   const id = offset + index + 1
   return { ratingKey: String(id), title: `Film ${id} ${url.hostname}`, type: 'movie' }
  })
  const MediaContainer = url.pathname.endsWith('/sections')
   ? { Directory: [{ key: '1', title: 'Films', type: 'movie' }] }
   : { Metadata: metadata, totalSize: 130 }
  return { status: 200, finalUrl: url.href, headers: {}, body: [...new TextEncoder().encode(JSON.stringify({ MediaContainer }))] }
 })
 const wrapper = mount(ServerWorkspace, { props: { account: owner, initialRoute }, global: { stubs } })
 const titles = () => wrapper.findAll('.library-card h4').map(card => card.text())
 try {
  await flushPromises()
  expect(titles(), wrapper.text()).toHaveLength(60)
  expect(calls).toHaveLength(3)
  const next = callbacks.at(-1)!
  next([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
  await flushPromises()
  expect(titles()).toHaveLength(120)
  expect(titles()[119]).toBe('Film 120 synthetic.test')
  expect(calls).toHaveLength(3)

  const workspace = wrapper.vm as unknown as { navigate: (route: typeof initialRoute & { facet: 'year'; value: string }) => void }
  workspace.navigate({ ...initialRoute, facet: 'year', value: '2026' })
  await flushPromises()
  expect(titles()).toHaveLength(60)
  expect(calls).toHaveLength(6)
  expect(calls.at(-1)?.searchParams.get('year')).toBe('2026')

  await wrapper.setProps({ account: { ...owner, baseUrl: 'https://backup.test/prefix', authOrigins: ['https://backup.test'] } })
  await flushPromises()
  expect(titles()[0]).toBe('Film 1 backup.test')
  expect(calls.slice(-3).every(url => url.hostname === 'backup.test')).toBe(true)
  expect(calls).toHaveLength(9)

  await wrapper.setProps({ navigationRevision: 1 })
  await flushPromises()
  expect(titles()).toHaveLength(60)
  expect(calls).toHaveLength(12)
 } finally {
  wrapper.unmount()
  vi.unstubAllGlobals()
 }
})

it('displays stream metadata and forwards each selected stream to the playback queue', async () => {
 const item = normalizeItem({
  Id: 'tracks', Name: 'Track fixture', Type: 'Movie',
  MediaSources: [{ Id: 'version', MediaStreams: [
   { Type: 'Video', Index: 0, DisplayTitle: 'HDR video', VideoRange: 'HDR10', RealFrameRate: 24 },
   { Type: 'Audio', Index: 1, DisplayTitle: 'Stereo', IsDefault: true },
   { Type: 'Audio', Index: 2, DisplayTitle: 'Surround', SampleRate: 48000, ChannelLayout: '5.1' },
   { Type: 'Subtitle', Index: 3, DisplayTitle: 'English', IsForced: true }
  ] }]
 }, false)
 vi.mocked(serverDetail).mockResolvedValue(item)
 const wrapper = mount(ServerWorkspace, { props: { account, initialRoute: { kind: 'detail', id: item.id, title: item.name } }, global: { stubs } })
 await flushPromises()
 const cards = wrapper.findAll('.detail-media-card')
 expect(cards.map(card => card.text()).join(' ')).toContain('48000 Hz')
 expect(cards[0]?.text()).toContain('HDR10')
 await cards[0]!.trigger('click')
 await cards[2]!.trigger('click')
 await cards[3]!.trigger('keydown', { key: 'Enter' })
 expect(cards[1]?.attributes('aria-pressed')).toBe('false')
 expect(cards[2]?.attributes('aria-pressed')).toBe('true')
 await button(wrapper, '播放').trigger('click')
 await flushPromises()
 expect(playMany).toHaveBeenCalledWith([expect.objectContaining({
  fileId: item.id,
  tracks: { video: { index: 0, ordinal: 0 }, audio: { index: 2, ordinal: 1 }, subtitle: { index: 3, ordinal: 0 } }
 })], 'play')
 wrapper.unmount()
})
it('repeats the active server sort field to reverse direction without separate direction rows',async()=>{
 const wrapper=mount(ServerWorkspace,{props:{account,initialRoute:{kind:'category',category:'movies',title:'Movies'}},global:{stubs}});await flushPromises()
 await wrapper.get('.server-sort-button').trigger('click');await flushPromises()
 const options=wrapper.findAll('.server-sort-menu [role=menuitemradio]');expect(options.length).toBeGreaterThan(0);expect(options.some(row=>['升序','降序'].includes(row.text()))).toBe(false)
 await options.find(row=>row.attributes('aria-checked')==='true')!.trigger('click');await flushPromises();expect(vi.mocked(browseServer).mock.calls.at(-1)?.[2]?.descending).toBe(true);wrapper.unmount()
})

it('updates detail membership after persistence without reloading the detail or losing its scroll',async()=>{
 const {serverFavorite}=await import('@/features/sources/mediaServer')
 vi.mocked(serverDetail).mockResolvedValue({...film,watched:false,favorite:false})
 const wrapper=mount(ServerWorkspace,{props:{account,initialRoute:{kind:'detail',id:film.id,title:film.name}},global:{stubs}});await flushPromises()
 const before=vi.mocked(serverDetail).mock.calls.length,detail=wrapper.getComponent({name:'ServerDetail'}),page=wrapper.get('.detail-content').element as HTMLElement
 page.scrollTop=250
 detail.vm.$emit('action','favorite',detail.props('item'));await flushPromises()
 expect(serverFavorite).toHaveBeenCalledWith(account,film.id,true);expect(detail.props('item').favorite).toBe(true)
 detail.vm.$emit('action','watched',detail.props('item'));await flushPromises()
 expect(setWatched).toHaveBeenCalledWith(account,film.id,true);expect(detail.props('item').watched).toBe(true)
 expect(vi.mocked(serverDetail)).toHaveBeenCalledTimes(before);expect(wrapper.get('.detail-content').element).toBe(page);expect(page.scrollTop).toBe(250)
 vi.mocked(serverFavorite).mockRejectedValueOnce(new Error('save failed'));detail.vm.$emit('action','favorite',detail.props('item'));await flushPromises()
 expect(detail.props('item').favorite).toBe(true);expect(wrapper.get('[role=alert]').text()).toContain('save failed');wrapper.unmount()
})

it('opens the TV download dialog and downloads only unwatched episodes when requested',async()=>{
 const show=normalizeItem({Id:'show',Type:'Series',Name:'Show'},false),episode=normalizeItem({Id:'e1',Type:'Episode',Name:'Episode',UserData:{Played:false}},false),watched=normalizeItem({Id:'e2',Type:'Episode',Name:'Watched',UserData:{Played:true}},false)
 vi.mocked(serverDetail).mockResolvedValue(show);vi.mocked(collectPlayable).mockResolvedValue([episode,watched]);vi.mocked(nativeCall).mockResolvedValue(1)
 const view=mount(ServerWorkspace,{props:{account,initialRoute:{kind:'detail',id:show.id,title:'Show'}},global:{stubs}});await flushPromises();view.getComponent({name:'ServerDetail'}).vm.$emit('action','download',episode);await flushPromises()
 const dialog=view.get('[role=dialog]');expect(dialog.findAll('button').map(button=>button.text())).toEqual(['下载单个剧集','下载未观看剧集','下载全部剧集','取消']);expect(nativeCall).not.toHaveBeenCalledWith('server_download_collection',expect.anything())
 await dialog.findAll('button')[1]!.trigger('click');await flushPromises();expect(nativeCall).toHaveBeenCalledWith('server_download_collection',{accountId:account.id,files:[{fileId:'e1',name:'Episode.mkv'}]});view.unmount()
})

it('starts the selected server episode with earlier and later entries available', async () => {
 const episodes = ['first', 'second', 'third'].map(Id => normalizeItem({ Id, Name: Id, Type: 'Episode', SeasonId: 'season' }, false))
 const selected = episodes[1]!
 vi.mocked(serverDetail).mockResolvedValue(selected)
 vi.mocked(collectEpisodeQueue).mockResolvedValue(episodes)
 const wrapper = mount(ServerWorkspace, { props: { account, initialRoute: { kind: 'detail', id: selected.id, title: selected.name } }, global: { stubs } })
 await flushPromises()
 await button(wrapper, '播放').trigger('click')
 await flushPromises()
 expect(play).toHaveBeenCalledWith(expect.objectContaining({ fileId: 'second' }), episodes.map(episode => expect.objectContaining({ fileId: episode.id })))
 wrapper.unmount()
})

it('preserves the full Emby/server playlist queue when playing an item inside a playlist view', async () => {
 const movie = normalizeItem({ Id: 'm1', Name: 'Playlist Movie', Type: 'Movie' }, false)
 const ep = normalizeItem({ Id: 'e2', Name: 'Playlist Episode', Type: 'Episode', SeasonId: 's1' }, false)
 vi.mocked(browseServer).mockResolvedValue({ items: [movie, ep] })
 vi.mocked(collectPlayable).mockResolvedValue([movie, ep])
 const wrapper = mount(ServerWorkspace, {
  props: { account, initialRoute: { kind: 'children', id: 'playlist:p1', title: 'My Playlist' } },
  global: { stubs }
 })
 await flushPromises()
 await wrapper.findAll('.library-card')[1]!.trigger('contextmenu')
 await wrapper.get('[role=menu] button').trigger('click')
 await flushPromises()
 expect(collectEpisodeQueue).not.toHaveBeenCalled()
 expect(collectPlayable).toHaveBeenCalledWith(account, expect.objectContaining({ kind: 'children', id: 'playlist:p1' }), expect.anything())
 expect(play).toHaveBeenCalledWith(
  expect.objectContaining({ fileId: 'e2' }),
  [expect.objectContaining({ fileId: 'm1' }), expect.objectContaining({ fileId: 'e2' })]
 )
 wrapper.unmount()
})

it('offers the single-server Home as a secondary action without changing the default library root', async () => {
  const wrapper = mount(ServerWorkspace, { props: { account }, global: { stubs, plugins: [createPinia()] } })
  try {
    await flushPromises()
    expect(wrapper.find('.unified-server-root').exists()).toBe(true)
    await wrapper.get('[aria-label="更多媒体操作"]').trigger('click')
    await button(wrapper, '此服务器主屏幕').trigger('click'); await flushPromises()
    expect(wrapper.find('.server-home').exists()).toBe(true)
    expect(wrapper.find('[aria-label="媒体管理"]').exists()).toBe(true)
    await button(wrapper, '媒体库').trigger('click'); await flushPromises()
    expect(wrapper.find('.unified-server-root').exists()).toBe(true)
  } finally { wrapper.unmount() }
})
