import {toast} from 'vue-sonner'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {compileStyleAsync,parse} from 'vue/compiler-sfc'
import LibraryHeader from '@/features/library/electron/LibraryHeader.vue'
import LibraryMediaDetail from '@/features/library/electron/MediaDetail.vue'
import MediaDetailPage from '@/components/media-detail/MediaDetailPage.vue'
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest'
import {mount,flushPromises,DOMWrapper} from '@vue/test-utils'
import {h,KeepAlive,reactive,ref} from 'vue'
import {createPinia,setActivePinia,getActivePinia} from 'pinia'
import {serverLibraryStatistics,reorderSourceSlots} from '@/features/library/workspaceIntegration'
import {visibleHomeItems,visibleHomeSections,defaultHomeSettings} from '@/features/library/unifiedHomeManagement'
import {libraryHomeId} from '@/features/library/categoryPlacement'
import usePlacement from '@/stores/categoryPlacement'
import {writePreferences,readPreferences,preferenceKey,effectiveServerHomeKeys} from '@/features/servers/preferences'
import Workspace from '@/features/library/LibraryWorkspace.vue'
import MainSidebarNav from '@/features/files/MainSidebarNav.vue'
import {appendMembers,renameCollection,moveMember,objectMenu,posterMenu,playbackItems} from '@/features/library/workspaceMenus'
import {generalPreferences,seriesPreferences,setDisplayPreference} from '@/features/library/displayPreferences'
import type {VideoItem} from '@/features/library/catalog'
import type {IMusicTrack} from '@/features/media/electron/types/music'
import {useFileSourcesStore} from '@/stores/fileSources'
import {useLibraryNavigation} from '@/stores/libraryNavigation'
import * as recommendations from '@/features/library/recommendations'
const remoteLeadTitle = ref('Remote film')
vi.mock('@/features/servers/ServerHomeSections.vue',()=>({default:{name:'ServerHomeSections',props:{hideFavorites:Boolean,hasLocalResume:Boolean},setup:()=>({remoteLeadTitle}),template:`<div><slot name="lead" :kind="hasLocalResume ? 'resume' : 'latest'" :cards="[{key:'remote-film',title:remoteLeadTitle,duration:300,progress:20,sortValues:{addedAt:'2026-06-01'},action:()=>{}}]" /></div>`}}))
vi.mock('vue-sonner',()=>({toast:{error:vi.fn(),dismiss:vi.fn()}}))
const fixture=vi.hoisted(()=>({catalog:null as any,native:vi.fn(),list:vi.fn(),browse:vi.fn(),share:vi.fn()}))
vi.mock('@/platform/native', async original => ({
 ...await original<object>(),
 isNative: () => false,
 localList: (...args: unknown[]) => fixture.list(...args),
 nativeCall: async (...args: unknown[]) => {
   const response = await fixture.native(...args)
   if (args[0] === 'media_library_load' && response === undefined) {
    return { revision: 0, data: { music: [], books: [], notes: [], bookmarks: [], sources: [] } }
   }
   return args[0] === 'player_direct_video_history' ? response ?? [] : response
 },
}))
vi.mock('@/features/sources/share',()=>({supportsSourceShare:(account:{providerId:string})=>account.providerId==='dropbox',createSourceShare:(...args:unknown[])=>fixture.share(...args)}))
vi.mock('@/features/sources/drivers',async original=>({...await original<object>(),driver:()=>({list:(...args:unknown[])=>fixture.list(...args)})}))
vi.mock('@/features/servers/workspace',async original=>({...await original<object>(),browseServer:(...args:unknown[])=>fixture.browse(...args)}))
vi.mock('@/features/library/catalog',async original=>({...await original<object>(),useVideoCatalog:()=>fixture.catalog}))
const item=(id:string,patch:Partial<VideoItem>={}):VideoItem=>({id,sourceId:'local',fileId:id,fileName:id+'.mkv',name:id,type:'movie',local:true,addedAt:'2026-01-01',genres:['Drama'],size:1,...patch})
const saved=new Map<string,string>()
vi.stubGlobal('localStorage',{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key),clear:()=>saved.clear()})
let wrappers:ReturnType<typeof mount>[]=[]
function page(route:string,toolbarTarget?:string){const wrapper=mount(Workspace,{props:{route,toolbarTarget},attachTo:document.body});wrappers.push(wrapper);return wrapper}
function menuButton(label:string){const button=[...document.querySelectorAll<HTMLButtonElement>('[role=menuitem],.media-poster-menu button,.arco-dropdown-option')].find(b=>b.textContent?.trim()===(({个人评分:'评分',添加到继续观看:'加入正在观看列表',从继续观看移除:'从正在观看列表移除',添加到播放列表:'播放列表'} as Record<string,string>)[label]||label));expect(button,label+': '+[...document.querySelectorAll('.home-poster-popup button,.arco-dropdown-option')].map(b=>b.textContent?.trim()).join('|')).toBeTruthy();button!.click()}
beforeEach(()=>{for(const w of wrappers)w.unmount();wrappers=[];document.body.innerHTML='';localStorage.clear();generalPreferences.fileManagement=true;seriesPreferences.mergeVersions=true;seriesPreferences.defaultVersion='auto';seriesPreferences.playbackVersion='auto';seriesPreferences.showMovies=false;seriesPreferences.useCustom=true;seriesPreferences.useTMDB=true;setActivePinia(createPinia());fixture.browse.mockReset();fixture.list.mockReset();fixture.native.mockReset();fixture.native.mockImplementation(async command=>command==='player_direct_video_history'?[]:command==='trakt_status'?{connected:false,settings:{enabled:true,range:-1}}:undefined);const data=reactive({revision:1,items:[item('One'),item('Two')],playlists:{Mix:['One']} as Record<string,string[]>,series:{Saga:['Two']} as Record<string,string[]>});useFileSourcesStore().accounts.push({id:'cloud',providerId:'webdav',name:'Cloud',baseUrl:'https://example.org',authOrigins:[]});fixture.catalog=reactive({data,scanMediaCounts:{music:0,book:0},get items(){return data.items},dailyRanking:[],ensureLoaded:vi.fn(()=>fixture.catalog.load()),load:vi.fn(),loadRanking:vi.fn(),cancelScan:vi.fn(),play:vi.fn(),playMany:vi.fn(),patch:vi.fn(async(id:string,patch:Partial<VideoItem>)=>{Object.assign(data.items.find(i=>i.id===id)!,patch);data.revision++}),update:vi.fn(async(action:any)=>{action(data);data.revision++}),scan:vi.fn(),remove:vi.fn()})})
afterEach(()=>{for(const w of wrappers)w.unmount();wrappers=[]})
describe('workspace targeted actions',()=>{
 it('renders rating and release-date banner backgrounds from existing catalog artwork',async()=>{
  const legacy='https://boxplayer-api-673444103572.europe-west1.run.app/api/tmdb/image/original/'
  const current='https://api.boxplayer.cc/api/tmdb/image/w780/'
  Object.assign(fixture.catalog.items[0],{rating:8.5,year:'2024',backdrop:legacy+'wide.jpg',poster:legacy+'poster.jpg'})
  Object.assign(fixture.catalog.items[1],{rating:8.0,year:'2014',poster:legacy+'older.jpg'})
  await usePlacement().applyHome({...defaultHomeSettings(),order:['movies/ratings','movies/years'].map(libraryHomeId)})
  const wrapper=mount(Workspace,{props:{route:'home'},attachTo:document.body,global:{
   stubs:{HomeShelfViewport:{template:'<div><slot /></div>'}},
  }})
  wrappers.push(wrapper)
  await flushPromises()
  const banner=(title:string)=>{
   const card=wrapper.findAll('.home-category-row .media-card').find(card=>card.find('.group-title').text()===title)
   expect(card?.exists(),title).toBe(true)
   return card!
  }
  const rating=banner('8–10 星')
  expect(rating.get('img').attributes('src')).toBe(current+'wide.jpg')
  expect(banner('2020+').get('img').attributes('src')).toBe(current+'wide.jpg')
  expect(banner('2010s').get('img').attributes('src')).toBe(current+'older.jpg')
  await rating.get('img').trigger('error')
  expect(rating.get('img').attributes('src')).toBe(current+'poster.jpg')
  await rating.get('img').trigger('error')
  expect(rating.find('img').exists()).toBe(false)
  await rating.trigger('contextmenu')
  menuButton('刷新类别封面')
  await flushPromises()
  expect(rating.get('img').attributes('src')).toBe(current+'older.jpg')
  await rating.trigger('click')
  expect(wrapper.emitted('navigate')?.at(-1)).toEqual(['movies/ratings/rating%3A8-10'])
 })

 it('uses the current Home scope for playlist covers and preserves filtered member order', async () => {
  const cloudPoster = 'https://images.example.test/cloud.jpg'
  const localPoster = 'https://images.example.test/local.jpg'
  fixture.catalog.data.items = [
   item('cloud', { local:false, sourceId:'cloud', watched:true, poster:cloudPoster }),
   item('local', { poster:localPoster }),
  ]
  fixture.catalog.data.playlists = { Mix:['cloud','local'], unwatched:['cloud','local'] }
  const wrapper = mount(Workspace, {
   props:{route:'home'}, attachTo:document.body,
   global:{stubs:{HomeShelfViewport:{template:'<div><slot /></div>'}}},
  })
  wrappers.push(wrapper)
  const cover = (title:string) => wrapper.findAll('.home-category-row .media-card')
   .find(card=>card.find('.group-title').text()===title)?.find('img').attributes('src')
  await flushPromises()
  expect(cover('Mix')).toBe(cloudPoster)
  expect(cover('unwatched')).toBe(localPoster)

  const navigation = useLibraryNavigation()
  navigation.localOnly = true
  await flushPromises()
  expect(cover('Mix')).toBe(localPoster)

  navigation.localOnly = false
  await usePlacement().applyHome({...defaultHomeSettings(),hidden:['source:cloud']})
  await flushPromises()
  expect(cover('Mix')).toBe(localPoster)
 })

 it('opens scraped movies in the shared detail page and returns to the library',async()=>{
   const wrapper=page('movies/all')
   await flushPromises()
   await wrapper.get('.media-card').trigger('click')
   await vi.waitFor(()=>expect(wrapper.findComponent(MediaDetailPage).exists()).toBe(true))
   const detail=wrapper.getComponent(MediaDetailPage)
   expect(detail.get('.detail-header-left > .detail-back-title').text()).toBe('One')
   expect(detail.get('.detail-back').text()).toBe('')
   expect(detail.get('.detail-back').attributes('aria-label')).toBe('返回')
   expect(detail.get('.detail-back').attributes('title')).toBe('返回')
   expect(detail.get('.detail-back-title').element.tagName).toBe('H1')
   expect(detail.get('.detail-file-name').text()).toBe('One.mkv')
   await detail.get('.detail-back').trigger('click')
   expect(wrapper.findComponent(MediaDetailPage).exists()).toBe(false)
 })

 it('opens the poster menu without selecting or navigating, and loops only its files',async()=>{const wrapper=page('movies/all');await flushPromises();await wrapper.find('.media-card').trigger('contextmenu',{clientX:40,clientY:40});await flushPromises();expect(wrapper.find('.selection-bar').exists()).toBe(false);expect(wrapper.emitted('navigate')).toBeUndefined();menuButton('循环播放');await flushPromises();expect(fixture.catalog.playMany).toHaveBeenCalledWith([fixture.catalog.items[0]],'loop')})
 it('cancels delayed navigation on double click and opens the original poster menu without playback',async()=>{vi.useFakeTimers();const wrapper=page('recent');await flushPromises();const card=wrapper.find('.media-card');await card.trigger('click',{detail:1});await card.trigger('click',{detail:2});await card.trigger('dblclick',{detail:2});await vi.advanceTimersByTimeAsync(350);expect(wrapper.find('.media-detail').exists()).toBe(false);expect(document.querySelector('[role=menu],.media-poster-menu')).not.toBeNull();expect(fixture.catalog.playMany).not.toHaveBeenCalled();vi.useRealTimers()})
 it('sorts favorite display without changing stored manual order and restores it for reordering',async()=>{const sources=useFileSourcesStore();sources.preferences.favorites.push({id:'z',sourceId:'cloud',path:'z',name:'Zulu',local:false},{id:'a',sourceId:'cloud',path:'a',name:'Alpha',local:false});const placement=usePlacement();await placement.reorderFavorites(['source:folder:z','source:folder:a']);const target=document.createElement('div');target.id='favorite-toolbar';document.body.append(target);const wrapper=page('favorites','#favorite-toolbar');await flushPromises();const before=wrapper.findAll('.favorite-shortcut').map(card=>card.text());await new DOMWrapper(target.querySelector('[aria-label="媒体管理"]')!).trigger('click');await flushPromises();menuButton('排序方式: 片名');await flushPromises();expect(wrapper.findAll('.favorite-shortcut').findIndex(card=>card.text()==='Alpha')).toBeLessThan(wrapper.findAll('.favorite-shortcut').findIndex(card=>card.text()==='Zulu'));await new DOMWrapper(target.querySelector('[aria-label="媒体管理"]')!).trigger('click');await flushPromises();menuButton('重新排序');await flushPromises();expect(wrapper.findAll('.favorite-shortcut').map(card=>card.text())).toEqual(before);expect(localStorage.getItem('boxplayer:favorite-cards-sort-title')).toBe('false')})
 it('updates a manually added zero-progress continue item and can remove it again',async()=>{const wrapper=page('movies/all');await flushPromises();await wrapper.find('.media-card').trigger('contextmenu');await flushPromises();menuButton('添加到继续观看');await flushPromises();expect(fixture.catalog.items[0].continueAdded).toBe(true);await wrapper.setProps({route:'continue'});expect(wrapper.findAll('.media-card')).toHaveLength(1);await wrapper.find('.media-card').trigger('contextmenu');await flushPromises();menuButton('从继续观看移除');await flushPromises();expect(wrapper.findAll('.media-card')).toHaveLength(0);expect(fixture.catalog.items[0].progress).toBeUndefined()})
 it('plays saved legacy episode IDs in collection order and respects the local source scope', async () => {
  const cloudEpisode = item('show', {type:'tv', tmdbId:4, seasonNumber:1, episodeNumber:1, local:false, sourceId:'cloud', size:200})
  const localAlternate = item('local-episode', {type:'tv', tmdbId:4, seasonNumber:1, episodeNumber:1, size:20})
  const laterEpisode = item('later-episode', {type:'tv', tmdbId:4, seasonNumber:1, episodeNumber:2})
  fixture.catalog.data.items = [cloudEpisode, localAlternate, laterEpisode]
  fixture.catalog.data.playlists = {Mix:['show_1_2','missing','show_1_1']}
  seriesPreferences.playbackVersion = 'largest'
  const wrapper = page('playlist')
  await flushPromises()

  await wrapper.get('.media-card').trigger('contextmenu')
  menuButton('播放')
  await flushPromises()
  expect(fixture.catalog.playMany).toHaveBeenLastCalledWith([laterEpisode, cloudEpisode], 'play')

  useLibraryNavigation().localOnly = true
  await flushPromises()
  await wrapper.get('.media-card').trigger('contextmenu')
  menuButton('循环播放')
  await flushPromises()
  expect(fixture.catalog.playMany).toHaveBeenLastCalledWith([laterEpisode, localAlternate], 'loop')
 })

 it('rebuilds daily picks only on the daily page when the source scope changes', async () => {
  const rank = vi.spyOn(recommendations, 'matchDailyLibraryRanking')
  try {
   fixture.catalog.data.items = [
    item('local-title', {tmdbId:101}),
    item('cloud-title', {tmdbId:102, local:false, sourceId:'cloud'}),
   ]
   fixture.catalog.dailyRanking = [{type:'movie', id:102}, {type:'movie', id:101}]
   fixture.catalog.data.playlists = {Mix:['local-title','cloud-title']}
   const wrapper = page('playlist/Mix')
   await flushPromises()
   useLibraryNavigation().localOnly = true
   await flushPromises()
   expect(rank).not.toHaveBeenCalled()

   await wrapper.setProps({route:'daily'})
   await flushPromises()
   expect(rank).toHaveBeenCalled()
   expect(wrapper.get('.library-browser').text()).toContain('cloud-title')

   useLibraryNavigation().localOnly = true
   await flushPromises()
   expect(wrapper.get('.library-browser').text()).toContain('local-title')
   expect(wrapper.get('.library-browser').text()).not.toContain('cloud-title')

   useLibraryNavigation().localOnly = false
   await flushPromises()
   expect(wrapper.get('.library-browser').text()).toContain('cloud-title')
  } finally {
   rank.mockRestore()
  }
 })

 it('defers source scope updates in the retained Home until it is visible again', async () => {
  fixture.catalog.data.items = [
   item('local-preview'),
   item('cloud-preview', {local:false, sourceId:'cloud'}),
  ]
  fixture.catalog.data.playlists = {Mix:['local-preview','cloud-preview']}
  const route = ref('home')
  const navigation = useLibraryNavigation()
  const wrapper = mount({
   render: () => h(KeepAlive, () => h(Workspace, {key:route.value, route:route.value})),
  }, {attachTo:document.body})
  wrappers.push(wrapper)
  await flushPromises()
  const home = wrapper.get('.unified-home').element
  expect(home.textContent).toContain('cloud-preview')

  route.value = 'playlist/Mix'
  await flushPromises()
  navigation.localOnly = true
  await flushPromises()
  expect(wrapper.get('.library-browser').text()).toContain('local-preview')
  expect(wrapper.get('.library-browser').text()).not.toContain('cloud-preview')
  expect(home.textContent).toContain('cloud-preview')

  route.value = 'home'
  await flushPromises()
  expect(wrapper.get('.unified-home').element).toBe(home)
  expect(home.textContent).toContain('local-preview')
  expect(home.textContent).not.toContain('cloud-preview')

  navigation.localOnly = false
  await flushPromises()
  expect(home.textContent).toContain('cloud-preview')
 })

 it('does not send a second playback command from the retained Home page', async () => {
  const route = ref('home')
  const wrapper = mount({
   render: () => h(KeepAlive, () => h(Workspace, {key:route.value, route:route.value})),
  }, {attachTo:document.body})
  wrappers.push(wrapper)
  await flushPromises()
  route.value = 'playlist'
  await flushPromises()

  await wrapper.get('.media-card').trigger('contextmenu')
  menuButton('播放')
  await flushPromises()
  expect(fixture.catalog.playMany).toHaveBeenCalledTimes(1)
  expect(fixture.catalog.playMany).toHaveBeenCalledWith([fixture.catalog.items[0]], 'play')
 })

 it("appends to an existing playlist without overwriting other members",async()=>{const wrapper=page('recent');await flushPromises();await wrapper.findAll('.media-card')[1]!.trigger('contextmenu');await flushPromises();menuButton('播放列表');await flushPromises();const body=new DOMWrapper(document.body);const label=body.findAll('.arco-checkbox').find(row=>row.text()==='Mix')!;await label.get('input').setValue(true);await body.findAll('.arco-modal').find(row=>row.find('.arco-modal-title').exists()&&row.find('.arco-modal-title').text()==='播放列表')!.get('.arco-modal-footer .arco-btn-primary').trigger('click');await flushPromises();expect(fixture.catalog.data.playlists.Mix).toEqual(['One','Two'])})
 it('shows movie/TV roots as indexes and keeps settings separate from the favorite library card',async()=>{const wrapper=page('movies');await flushPromises();expect(wrapper.findAll('.media-card')).toHaveLength(0);expect(wrapper.text()).toContain('按分辨率');await wrapper.setProps({route:'library'});expect(wrapper.text()).toContain('刷新元数据');expect(wrapper.find('.media-items').exists()).toBe(false);await wrapper.setProps({route:'favorites'});await wrapper.findAll('.favorite-shortcut').find(b=>b.text().startsWith('媒体库'))!.trigger('click');expect(wrapper.emitted('navigate')?.at(-1)).toEqual(['library-shortcuts'])})
 it('renders the favorite Library card destination with the original poster index in both modes',async()=>{setDisplayPreference('general','defaultLayout','list');const wrapper=page('library-shortcuts');await flushPromises();expect(wrapper.get('.category-grid').classes()).toContain('category-list');expect(wrapper.findAll('.category-tile')).toHaveLength(8);expect(wrapper.findAll('.category-art svg').every(icon=>icon.attributes('width')==='28')).toBe(true);expect(wrapper.find('.category-tile small').exists()).toBe(false);expect(wrapper.find('h2').exists()).toBe(false);await wrapper.get('.category-tile').trigger('click');expect(wrapper.emitted('navigate')?.at(-1)).toEqual(['playlist']);setDisplayPreference('general','defaultLayout','grid');await flushPromises();expect(wrapper.get('.category-grid').classes()).not.toContain('category-list');expect(wrapper.findAll('.category-art svg').every(icon=>icon.attributes('width')==='48')).toBe(true);setDisplayPreference('general','defaultLayout','grid')})
 it('separates automatic and editable custom series',async()=>{Object.assign(fixture.catalog.items[0],{collectionId:42,collectionName:'Automatic'});const wrapper=page('series');await flushPromises();const cards=wrapper.findAll('.media-card,.category-grid>button');await cards.find(c=>c.text().includes('Automatic'))!.trigger('contextmenu');await flushPromises();expect(document.body.textContent).not.toContain('删除系列');document.querySelector<HTMLElement>('.category-menu-dismiss,.source-context-dismiss')!.click();await wrapper.setProps({route:'series/42'});expect(wrapper.findAll('.media-card')).toHaveLength(1);await wrapper.setProps({route:'custom-series/Saga'});expect(wrapper.find('.media-card').text()).toContain('Two')})
 it('emits the favorite subfolder identity and leaves scanning running on unmount',async()=>{const sources=useFileSourcesStore();sources.preferences.favorites.push({id:'folder1',sourceId:'cloud',path:'child/path',name:'My folder',local:false});const wrapper=page('favorites');await flushPromises();await wrapper.findAll('.favorite-shortcut').find(b=>b.text().startsWith('My folder'))!.trigger('click');expect(wrapper.emitted('folder')?.[0]).toEqual([{sourceId:'cloud',path:'child/path',local:false,favoriteId:'folder1'}]);wrapper.unmount();expect(fixture.catalog.cancelScan).not.toHaveBeenCalled()})
 it("does not persist a rating when the enabled Trakt sync fails",async()=>{fixture.catalog.items[0].tmdbId=99;fixture.native.mockImplementation(async command=>{if(command==='trakt_status')return {connected:true,settings:{enabled:true,range:-1}};if(command==='trakt_sync')throw new Error('Sync rejected')});const wrapper=page('movies/all');await flushPromises();await wrapper.get('.media-card').trigger('contextmenu');await flushPromises();menuButton('评分');await flushPromises();wrapper.findComponent({name:'Rate'}).vm.$emit('update:modelValue',8);await flushPromises();const body=new DOMWrapper(document.body);await body.get('.personal-rating__actions .arco-btn-primary').trigger('click');await flushPromises();expect(fixture.catalog.items[0].personalRating).toBeUndefined();expect(body.get('.personal-rating [role=alert]').text()).toBeTruthy()})
 it("shares real film information and copies it to the clipboard",async()=>{const copy=vi.fn().mockResolvedValue(undefined);Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:copy}});const wrapper=page('recent');await flushPromises();await wrapper.get('.media-card').trigger('contextmenu');await flushPromises();menuButton('分享');await flushPromises();const body=new DOMWrapper(document.body);expect(body.get('.media-share strong').text()).toBe('One');await body.findAll('.media-share button').find(row=>row.text()==='复制媒体介绍')!.trigger('click');await flushPromises();expect(copy).toHaveBeenCalledWith('One')})
 it('downloads a remote poster through the account-bound native save command',async()=>{fixture.catalog.items[0].local=false;const wrapper=page('recent');await flushPromises();await wrapper.find('.media-card').trigger('contextmenu');await flushPromises();menuButton('下载');await flushPromises();expect(fixture.native).toHaveBeenCalledWith('source_download',{accountId:'local',fileId:'One',name:'One.mkv'})})
 it("edits reactive metadata safely and preserves manual metadata on future refresh",async()=>{fixture.native.mockImplementation(async(command,args)=>command==='catalog_metadata'?(args.kind==='search'?{results:[{id:99,title:'Edited',media_type:'movie',release_date:'2025-01-01'}]}:{id:99,title:'Edited',genres:[],release_date:'2025-01-01'}):command==='trakt_status'?{connected:false,settings:{enabled:true,range:-1}}:undefined);const wrapper=page('recent');await flushPromises();await wrapper.get('.media-card').trigger('contextmenu');await flushPromises();menuButton('编辑元数据');await flushPromises();const body=new DOMWrapper(document.body);expect(body.get('.tmdb-current-path').text()).toContain('One');await body.get('.tmdb-result-card').trigger('click');await flushPromises();await body.findAll('.tmdb-apply-panel button').find(row=>row.text().includes('应用'))!.trigger('click');await flushPromises();expect(fixture.catalog.items[0].name).toBe('Edited');expect(fixture.catalog.items[0].metadataSource).toBe('manual')})
 it('hides delete for disabled file management and honors separate-version browsing',async()=>{generalPreferences.fileManagement=false;fixture.catalog.items[0].tmdbId=42;fixture.catalog.items[1].tmdbId=42;const wrapper=page('recent');await flushPromises();expect(wrapper.findAll('.media-card')).toHaveLength(1);seriesPreferences.mergeVersions=false;await flushPromises();expect(wrapper.findAll('.media-card')).toHaveLength(2);await wrapper.find('.media-card').trigger('contextmenu');await flushPromises();expect([...document.querySelectorAll('[role=menuitem],.media-poster-menu button,.arco-dropdown-option')].some(b=>b.textContent==='删除')).toBe(false)})
 it('reads same-window and cross-window view changes without restarting the app',async()=>{const wrapper=page('recent');await flushPromises();setDisplayPreference('general','defaultLayout','list');await flushPromises();expect(wrapper.get('.home-row').classes()).toContain('mode-list');localStorage.setItem('general.defaultLayout','"grid"');generalPreferences.defaultLayout='grid';window.dispatchEvent(new StorageEvent('storage',{key:'general.defaultLayout'}));await flushPromises();expect(wrapper.get('.home-row').classes()).toContain('mode-grid')})
 it('uses home-only toolbar controls and offers Trakt without generic media actions',async()=>{const toolbar=document.createElement('div');toolbar.id='library-test-toolbar';document.body.append(toolbar);page('home','#library-test-toolbar');await flushPromises();expect([...toolbar.querySelectorAll('button')].map(button=>button.getAttribute('aria-label'))).toEqual(['刷新','媒体管理','Trakt']);expect(toolbar.querySelector('select')).toBeNull();expect(toolbar.querySelector('.more-button')).toBeNull();expect(toolbar.querySelector('[aria-label="排序方式"]')).toBeNull()})
 it('keeps custom-series selection and playlist actions in its toolbar matrix',()=>{const ids=objectMenu('custom-series/Saga',true,true).map(e=>e.id);expect(ids).toContain('select');expect(ids).toContain('playlist');expect(ids).not.toContain('watched');expect(posterMenu(item('server',{type:'tv',local:false}),true,false).find(e=>e.id==='rating')?.disabled).toBeFalsy()})

 it("removes playlist membership through the assignment dialog without removing other members",async()=>{const wrapper=page('recent');await flushPromises();await wrapper.get('.media-card').trigger('contextmenu');await flushPromises();menuButton('播放列表');await flushPromises();const body=new DOMWrapper(document.body),label=body.findAll('.arco-checkbox').find(row=>row.text()==='Mix')!;expect(label.get<HTMLInputElement>('input').element.checked).toBe(true);await label.get('input').setValue(false);await body.findAll('.arco-modal').find(row=>row.find('.arco-modal-title').exists()&&row.find('.arco-modal-title').text()==='播放列表')!.get('.arco-modal-footer .arco-btn-primary').trigger('click');await flushPromises();expect(fixture.catalog.data.playlists.Mix).toEqual([]);expect(fixture.catalog.items).toHaveLength(2)})
 it("renames and hides a saved folder directly from its own home context menu",async()=>{const sources=useFileSourcesStore();sources.preferences.favorites.push({id:'folder1',sourceId:'cloud',path:'child',name:'Folder',local:false});const wrapper=page('home');await flushPromises();await wrapper.findAll('.favorite-shortcut').find(row=>row.text()==='Folder')!.trigger('contextmenu');await flushPromises();menuButton('重命名收藏夹');await flushPromises();const body=new DOMWrapper(document.body);await body.get('.arco-modal-body input').setValue('Renamed');await body.findAll('.arco-modal-footer button').find(row=>row.text()==='确定')!.trigger('click');await flushPromises();expect(sources.preferences.favorites[0]?.name).toBe('Renamed');await wrapper.findAll('.favorite-shortcut').find(row=>row.text()==='Renamed')!.trigger('contextmenu');await flushPromises();menuButton('在主屏幕隐藏');await flushPromises();expect(wrapper.findAll('.favorite-shortcut').some(row=>row.text()==='Renamed')).toBe(false);expect(sources.preferences.favorites).toHaveLength(1)})

})
describe('collection transactions and Electron menu boundaries',()=>{
 it('preserves old order when appending and rejects rename collisions',()=>{const groups={Mix:['a','b'],Other:['c']};appendMembers(groups,'Mix',['b','d']);expect(groups.Mix).toEqual(['a','b','d']);expect(()=>renameCollection(groups,'Mix','Other')).toThrow('同名');expect(groups.Other).toEqual(['c']);renameCollection(groups,'Mix','New');expect((groups as Record<string,string[]>).New).toEqual(['a','b','d'])})
 it('moves a member in either direction without mutating the input',()=>{const ids=['a','b','c'];expect(moveMember(ids,'b',1)).toEqual(['a','c','b']);expect(moveMember(ids,'b',-1)).toEqual(['b','a','c']);expect(moveMember(ids,'a',-1)).toEqual(ids);expect(ids).toEqual(['a','b','c'])})
 it('separates toolbar/category and automatic/custom-series capabilities',()=>{expect(objectMenu('movies/all',false,true).map(e=>e.id)).toEqual(['favorite','home']);expect(objectMenu('series/42',false).some(e=>e.id==='deleteCollection')).toBe(false);expect(objectMenu('custom-series/Name',false).map(e=>e.id)).toContain('deleteCollection');expect(objectMenu('playlist/Mix',true,true).map(e=>e.id)).not.toContain('reorder')})
 it('keeps movie versus TV menu order and membership-specific removal',()=>{expect(posterMenu(item('a'),false,false).map(e=>e.id)).toEqual(['play','loop','select','rating','share','download','metadata','watched','continue','playlist','series','delete']);expect(posterMenu(item('a',{type:'tv'}),false,true).map(e=>e.id)).toEqual(['play','loop','shuffle','select','rating','watched','continue','playlist','series','reorderMember','removeMember']);expect(posterMenu(item('a'),false,false).find(e=>e.id==='download')?.disabled).toBe(true);expect(posterMenu(item('a',{local:false}),false,false).find(e=>e.id==='download')?.disabled).toBe(false)})
})


it('chooses one preferred movie version and retains every distinct TV episode',()=>{const rows=[item('small',{tmdbId:1,size:10}),item('large',{tmdbId:1,size:100}),item('ep1',{type:'tv',tmdbId:2,seasonNumber:1,episodeNumber:1,size:10}),item('ep1b',{type:'tv',tmdbId:2,seasonNumber:1,episodeNumber:1,size:100}),item('ep2',{type:'tv',tmdbId:2,seasonNumber:1,episodeNumber:2,size:20})];expect(playbackItems(rows,'largest').map(i=>i.id)).toEqual(['large','ep1b','ep2']);expect(playbackItems(rows,'smallest').map(i=>i.id)).toEqual(['small','ep1','ep2'])})

const serverAccount={id:'server',providerId:'jellyfin' as const,name:'Jellyfin',baseUrl:'https://server.example.org',userId:'u',authOrigins:[]}
describe('home integration boundaries',()=>{
 it('makes explicitly enabled series and playlists independent of hidden parents without enabling new children',()=>{const children=['custom-series/Saga','playlist/Mix','series/42','movies/genres/Drama'].map(route=>({id:libraryHomeId(route),title:route,sourceId:'local',available:true,child:true,optIn:true}));const settings={...defaultHomeSettings(),order:children.map(i=>i.id),hidden:[libraryHomeId('series'),libraryHomeId('playlist')]};expect(visibleHomeItems(children,defaultHomeSettings())).toEqual([]);expect(visibleHomeItems(children,settings).map(i=>i.id)).toEqual(children.map(i=>i.id));expect(visibleHomeSections(children,{...settings,hidden:[...settings.hidden,children[0]!.id]}).map(i=>i.id)).toEqual(children.slice(1).map(i=>i.id));expect(visibleHomeItems([{...children[0]!,available:false}],settings)).toEqual([])})
 it('keeps unrecognized child containers off Home even when their order was saved',()=>{const item={id:'parent-only-child',title:'container',sourceId:'local',available:true,child:true,optIn:true};expect(visibleHomeItems([item],{...defaultHomeSettings(),order:[item.id]})).toEqual([])})
 it('renders library categories, folders, server roots and server category favorites in one saved order',async()=>{const sources=useFileSourcesStore();sources.accounts.push(serverAccount);sources.preferences.favorites.push({id:'folder1',sourceId:'cloud',path:'child',name:'Folder',local:false});writePreferences('server',{version:1,favorites:[{key:'movies',title:'Server movies',route:{kind:'category',category:'movies',title:'Movies'}}],home:[],layout:'grid',portrait:true});const placement=usePlacement();await placement.reorderFavorites(['server-category:server:movies','source:folder:folder1','movies','source:server:server']);const wrapper=page('favorites');await flushPromises();const cards=wrapper.findAll('.favorite-shortcut');expect(wrapper.findAll('[data-favorite-key="source:server:server"]')).toHaveLength(1);expect(wrapper.findAll('[data-favorite-key="server-category:server:movies"]')).toHaveLength(1);expect(cards.slice(0,4).map(c=>c.text())).toEqual(['Server movies','Folder','电影','Jellyfin']);await cards[0]!.trigger('click');expect(wrapper.emitted('server')?.[0]).toEqual(['server',{kind:'category',category:'movies',title:'Movies'}]);await cards[3]!.trigger('contextmenu');await flushPromises();expect(document.querySelector('[role=menu],.media-poster-menu')?.textContent).toContain('编辑端点')})
 it("uses the shared root menu to remove local favorites and reflects the same store immediately",async()=>{const sources=useFileSourcesStore();sources.replaceSnapshot({localFolders:[{id:'local-root',name:'Local root'}],drives:[],mediaServers:[],hasDirectURLs:false});fixture.catalog.removeFolder=vi.fn().mockResolvedValue(undefined);const wrapper=page('home');await flushPromises();await wrapper.findAll('.favorite-shortcut').find(row=>row.text()==='Local root')!.trigger('contextmenu');await flushPromises();menuButton('从收藏夹中移除');await flushPromises();const body=new DOMWrapper(document.body);await body.get('.arco-modal-simple .arco-modal-footer .arco-btn-primary').trigger('click');await flushPromises();expect(sources.preferences.hiddenLocalRoots['local-root']).toBe(true);expect(wrapper.findAll('.favorite-shortcut').some(row=>row.text()==='Local root')).toBe(false)})
 it('drags a source within the interleaved favorite order and persists its relative source order to Files',async()=>{const sources=useFileSourcesStore();sources.preferences.favorites.push({id:'f1',sourceId:'cloud',path:'one',name:'First',local:false},{id:'f2',sourceId:'cloud',path:'two',name:'Second',local:false});const placement=usePlacement();await placement.reorderFavorites(['source:folder:f1','movies','source:folder:f2']);const wrapper=page('favorites');await flushPromises();await wrapper.findAll('.favorite-shortcut').find(c=>c.text()==='First')!.trigger('contextmenu');await flushPromises();menuButton('重新排序');await flushPromises();await wrapper.get('[data-favorite-key="source:folder:f1"]').trigger('dragstart');await wrapper.get('[data-favorite-key="source:folder:f2"]').trigger('drop');await flushPromises();expect(wrapper.findAll('.favorite-shortcut').slice(0,3).map(c=>c.text())).toEqual(['电影','Second','First']);expect(sources.preferences.order.indexOf('f2')).toBeLessThan(sources.preferences.order.indexOf('f1'));expect(reorderSourceSlots(['s1','movie','s2'],['s2','s1'])).toEqual(['s2','movie','s1'])})
 it('uses the shared source queue action with the correct folder scope',async()=>{const sources=useFileSourcesStore();sources.preferences.favorites.push({id:'folder1',sourceId:'cloud',path:'child',name:'Folder',local:false});const included=item('inside',{sourceId:'cloud',local:false,folderPath:'child/sub',folderAncestors:['child']}),unrelated=item('outside',{sourceId:'cloud',local:false,folderPath:'other'});fixture.catalog.items.push(included,unrelated);const wrapper=page('home');await flushPromises();await wrapper.findAll('.favorite-shortcut').find(c=>c.text()==='Folder')!.trigger('contextmenu');await flushPromises();menuButton('循环播放');await flushPromises();expect(fixture.catalog.playMany).toHaveBeenCalledWith([included],'loop')})
 it("opens the shared server favorite menu, refreshes its title, and avoids duplicate server favorite sections",async()=>{const sources=useFileSourcesStore();sources.accounts.push(serverAccount);writePreferences('server',{version:1,favorites:[{key:'movies',title:'Server movies',route:{kind:'category',category:'movies',title:'Movies'}}],home:[],layout:'grid',portrait:true});const wrapper=page('home');await flushPromises();await wrapper.get('[data-favorite-key="server-category:server:movies"]').trigger('contextmenu');await flushPromises();expect(document.body.textContent).toContain('重命名收藏夹');menuButton('重命名收藏夹');await flushPromises();const body=new DOMWrapper(document.body);await body.get('.arco-modal-body input').setValue('Renamed server movies');await body.findAll('.arco-modal-footer button').find(row=>row.text()==='确定')!.trigger('click');await flushPromises();expect(wrapper.findAll('.favorite-shortcut').some(row=>row.text()==='Renamed server movies')).toBe(true);expect(wrapper.findComponent({name:'ServerHomeSections'}).props('hideFavorites')).toBe(true)})

 it('counts server totals instead of home preview lengths and surfaces inaccessible accounts',async()=>{fixture.browse.mockImplementation(async(_a:any,route:any)=>({items:[],total:route.category==='movies'?120:40}));expect(await serverLibraryStatistics(serverAccount)).toEqual({movies:120,tv:40});const sources=useFileSourcesStore();sources.accounts.push(serverAccount);fixture.catalog.items.push(item('server-film',{sourceId:'server',local:false}));const wrapper=page('library');await flushPromises();expect(wrapper.text()).toContain('122');expect(wrapper.text()).toContain('40');fixture.browse.mockRejectedValue(new Error('Server unavailable'));await wrapper.setProps({route:'recent'});await wrapper.setProps({route:'library'});await flushPromises();expect(wrapper.find('[role=alert]').exists()).toBe(false);expect(toast.error).toHaveBeenCalledWith('媒体库操作未完成',expect.objectContaining({description:expect.stringContaining('Server unavailable'),position:'bottom-right'}))})
 it('counts Plex section totals without loading whole film catalogs or counting nonvideo libraries',async()=>{const plex={...serverAccount,providerId:'plex' as const};fixture.browse.mockImplementation(async(_a:any,route:any)=>route.kind==='root'?{items:[{id:'section:1',name:'Movies',libraryType:'movie'},{id:'section:1',name:'Movies duplicate',libraryType:'movie'},{id:'section:2',name:'TV',libraryType:'show'},{id:'music',libraryType:'artist'}]}:{items:[],total:route.id==='section:1'?20:5});expect(await serverLibraryStatistics(plex)).toEqual({movies:20,tv:5});expect(fixture.browse).toHaveBeenCalledTimes(3);expect(fixture.browse).toHaveBeenCalledWith(plex,{kind:'category',id:'section:1',category:'movies',title:'Movies duplicate'},{offset:0,limit:1})})
 it('paginates when a server omits totals and rejects a repeated statistics cursor',async()=>{fixture.browse.mockImplementation(async(_a:any,route:any,options:any)=>({items:route.category==='movies'&&options.offset<2?[{id:String(options.offset)}]:[],nextOffset:route.category==='movies'&&options.offset<2?options.offset+1:undefined}));expect(await serverLibraryStatistics(serverAccount)).toEqual({movies:2,tv:0});fixture.browse.mockResolvedValue({items:[{id:'x'}],nextOffset:0});await expect(serverLibraryStatistics(serverAccount)).rejects.toThrow('分页重复')})
})

describe('Electron toolbar page capabilities',()=>{
 it('shows server loading in the Home refresh button while keeping existing shelves visible',async()=>{
  const target=document.createElement('div')
  target.id='home-loading-toolbar'
  document.body.append(target)
  const wrapper=page('home','#home-loading-toolbar')
  await flushPromises()
  const button=target.querySelector<HTMLButtonElement>('[aria-label="刷新"]')!
  const shelves=wrapper.get('.unified-home').text()
  expect(button.querySelector('.home-refresh-arrow')).not.toBeNull()
  wrapper.getComponent({name:'ServerHomeSections'}).vm.$emit('loading',true)
  await flushPromises()
  expect(button.disabled).toBe(true)
  expect(button.querySelector('.home-refresh-spinner')).not.toBeNull()
  expect(wrapper.find('.content-loading').exists()).toBe(false)
  expect(wrapper.get('.unified-home').text()).toBe(shelves)
  wrapper.getComponent({name:'ServerHomeSections'}).vm.$emit('loading',false)
  await flushPromises()
  expect(button.disabled).toBe(false)
  expect(button.querySelector('.home-refresh-spinner')).toBeNull()
  expect(button.querySelector('.home-refresh-arrow')).not.toBeNull()
 })
 it.each([false, true])('keeps the same search scope buttons and server action with a shared header: %s', async withHeader => {
  const target = document.createElement('div')
  target.id = 'scope-toolbar'
  document.body.append(target)
  const wrapper = page('search', withHeader ? '#scope-toolbar' : undefined)
  await wrapper.setProps({ query: '海洋' })
  await flushPromises()
  const scope = wrapper.get('.search-scopes')
  const [library, files] = scope.findAll('button')
  expect(library!.attributes('aria-pressed')).toBe('true')
  files!.element.focus()
  await files!.trigger('click')
  expect(files!.attributes('aria-pressed')).toBe('true')
  expect(library!.attributes('aria-pressed')).toBe('false')
  useFileSourcesStore().accounts.push({ ...serverAccount, name: '家庭媒体服务器'.repeat(8) })
  await flushPromises()
  expect(scope.findAll('button')[1]!.element).toBe(files!.element)
  expect(document.activeElement).toBe(files!.element)
  const server = scope.findAll('button').at(-1)!
  expect(server.text()).toBe('家庭媒体服务器'.repeat(8))
  // Native Tab can leave a partially visible button clipped. Only move the source strip.
  const strip = scope.element as HTMLElement
  strip.style.padding = '4px'
  Object.defineProperties(strip, {clientLeft: {value: 0}, clientWidth: {value: 200}, scrollWidth: {value: 520}})
  vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 0, 200, 32))
  vi.spyOn(server.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(190, 0, 100, 28))
  server.element.focus()
  expect(document.activeElement).toBe(server.element)
  expect(strip.scrollLeft).toBe(74)
  await server.trigger('click')
  expect(wrapper.emitted('server')?.at(-1)).toEqual([serverAccount.id, {kind: 'search', query: '海洋', title: '海洋'}])
 })
 it('shows one search scope and a view control without sorting, refresh or general actions',async()=>{const target=document.createElement('div');target.id='search-toolbar';document.body.append(target);const wrapper=page('search','#search-toolbar');await flushPromises();expect(document.querySelectorAll('.search-scopes')).toHaveLength(1);expect(target.querySelector('[aria-label="排序方式"]')).toBeNull();expect(target.querySelector('[aria-label="媒体管理"]')).toBeNull();expect(target.querySelector('[aria-label="刷新"]')).toBeNull();expect(target.querySelector('[aria-label="列表视图"]')).not.toBeNull();await wrapper.setProps({route:'movies/genres'});expect(target.querySelector('[aria-label="排序方式"]')).toBeNull();expect(target.querySelector('.source-scope')).not.toBeNull();await wrapper.setProps({route:'movies/all'});expect(target.querySelector('[aria-label="排序方式"]')).not.toBeNull();expect(target.querySelector('.source-scope')).not.toBeNull();await wrapper.setProps({route:'playlist'});expect(target.querySelector('[aria-label="排序方式"]')).toBeNull()})
 it('refreshes server shelves as well as the local home catalog',async()=>{const target=document.createElement('div');target.id='home-toolbar';document.body.append(target);const refresh=vi.fn();window.addEventListener('boxplayer:server-home-changed',refresh);page('home','#home-toolbar');await flushPromises();new DOMWrapper(target.querySelector<HTMLButtonElement>('[aria-label="刷新"]')!).trigger('click');await flushPromises();expect(fixture.catalog.load).toHaveBeenCalledTimes(2);expect(refresh).toHaveBeenCalledOnce();window.removeEventListener('boxplayer:server-home-changed',refresh)})
})

it("creates a supported cloud file share only after the explicit share-link action",async()=>{const sources=useFileSourcesStore(),account={id:'share-owner',providerId:'dropbox' as const,name:'Share drive',baseUrl:'https://api.dropboxapi.com',authOrigins:['https://api.dropboxapi.com']};sources.accounts.push(account);fixture.catalog.items[0].local=false;fixture.catalog.items[0].sourceId=account.id;fixture.share.mockResolvedValue({url:'https://dropbox.test/s/link'});const wrapper=page('recent');await flushPromises();await wrapper.get('.media-card').trigger('contextmenu');await flushPromises();menuButton('分享');await flushPromises();expect(fixture.share).not.toHaveBeenCalled();const body=new DOMWrapper(document.body);await body.findAll('.media-share button').find(row=>row.text()==='创建文件分享链接')!.trigger('click');await flushPromises();expect(fixture.share).toHaveBeenCalledWith(account,'One','One');expect(body.get<HTMLTextAreaElement>('.media-share textarea').element.value).toContain('https://dropbox.test/s/link')})

it('keeps an empty Home compact and the library shortcut index distinct from fixed sidebar categories',async()=>{
 fixture.catalog.data.items=[];fixture.catalog.data.playlists={};fixture.catalog.data.series={}
 const wrapper=page('home');await flushPromises();expect(wrapper.findAll('.shelf').some(shelf=>shelf.text().includes('暂无内容'))).toBe(false)
 expect(wrapper.findAll('.shelf').some(shelf=>shelf.text().includes('尚无继续观看的视频'))).toBe(false)
 await wrapper.setProps({route:'library-shortcuts'});await flushPromises();expect(wrapper.findAll('.category-tile').map(button=>button.find('strong').text())).toEqual(['播放列表','系列','最近添加','未观看','每日精选','电影','电视剧','其他'])
 await wrapper.setProps({route:'library'});await flushPromises();expect(wrapper.text()).not.toContain('系列与版本');expect(wrapper.text()).toContain('刷新元数据')
})

it("sorts from an anchored dropdown and repeats the selected option to reverse direction",async()=>{const target=document.createElement('div');target.id='sort-toolbar';document.body.append(target);const wrapper=page('movies/all','#sort-toolbar');await flushPromises();await new DOMWrapper(target.querySelector('[aria-label="排序方式"]')!).trigger('click');await flushPromises();const menu=new DOMWrapper(document.body);expect(menu.findAll('[role=menuitemradio]').map(row=>row.text())).toEqual(['片名','文件名','添加日期','上映日期']);await menu.get('[role=menuitemradio]').trigger('click');await flushPromises();expect(wrapper.findAll('.media-card strong').map(row=>row.text())).toEqual(['Two','One']);expect(target.querySelector('[aria-label="刷新"]')).toBeNull()})

it("opens Electron Home management in sorting mode and keeps discarded visibility edits uncommitted",async()=>{const target=document.createElement('div');target.id='management-toolbar';document.body.append(target);const wrapper=page('home','#management-toolbar');await flushPromises();await new DOMWrapper(target.querySelector('[aria-label="媒体管理"]')!).trigger('click');await flushPromises();const body=new DOMWrapper(document.body),management=body.get('[data-testid="unified-home-management"]');expect(management.text()).toContain('添加到主页');expect(management.text()).toContain('显示项目');expect(management.find('input[type=checkbox]').exists()).toBe(false);await management.findAll('button').find(row=>row.text()==='编辑')!.trigger('click');const rows=management.findAll('.management-row');const moviesRow=rows.find(row=>row.find('.node-title').exists()&&row.find('.node-title').text()==='电影')!;const tvRow=rows.find(row=>row.find('.node-title').exists()&&row.find('.node-title').text()==='电视剧')!;expect(moviesRow.find('.visibility').exists()).toBe(false);expect(tvRow.find('.visibility').exists()).toBe(false);await moviesRow.find('.node-title').trigger('click');const childRows=management.findAll('.management-row');expect(childRows.length).toBeGreaterThan(0);expect(childRows[0]!.find('.visibility').exists()).toBe(true);const childGenres=childRows.find(row=>row.text().includes('电影类型'))!;expect(childGenres.find('.visibility').exists()).toBe(true);await management.get('[aria-label="返回"]').trigger('click');await management.findAll('button').find(row=>row.attributes('aria-label')?.includes('收藏夹')&&row.classes().includes('visibility'))!.trigger('click');await management.get('[aria-label="关闭"]').trigger('click');await flushPromises();expect(wrapper.get('.source-shortcuts').text()).toContain('收藏夹');expect(wrapper.get('.source-shortcuts').isVisible()).toBe(true)})

it('restores the originating media detail after returning from a detail tag',async()=>{
 const wrapper=page('movies/all')
 await flushPromises()
 await wrapper.get('.media-card').trigger('click')
 await vi.waitFor(()=>expect(wrapper.findComponent(MediaDetailPage).exists()).toBe(true))
 wrapper.getComponent({name:'MediaDetail'}).vm.$emit('tagClick','genre','Drama')
 const destination = wrapper.emitted('navigate')?.at(-1)?.[0] as string
 expect(destination).toBe('movies/genres/Drama')
 await wrapper.setProps({route:destination})
 expect(wrapper.findComponent(MediaDetailPage).exists()).toBe(false)
 await wrapper.setProps({route:'movies/all'})
 expect(wrapper.getComponent(MediaDetailPage).get('.detail-back-title').text()).toBe('One')
})

it('keeps the Home empty prompt off while a server shelf has content or a retry',async()=>{
 const wrapper=page('home')
 await flushPromises()
 const server=wrapper.getComponent({name:'ServerHomeSections'})
 server.vm.$emit('content',true)
 await flushPromises()
 expect(wrapper.get('.unified-home').classes()).not.toContain('source-screen-empty')
})

it('shows only actual series and playlists on Home, and omits their shelves when empty', async () => {
 fixture.catalog.data.playlists = {}
 fixture.catalog.data.series = {}

 const wrapper = mount(Workspace, { props: { route: 'home' }, global: {
   stubs: { HomeShelfViewport: { template: '<div><slot /></div>' } }
 } })
 wrappers.push(wrapper)
 await flushPromises()
 const titles = () => wrapper.findAll('.row-heading h2').map(row=>row.text())
 expect(titles()).not.toContain('系列')
 expect(titles()).not.toContain('播放列表')

 fixture.catalog.data.playlists = { Mix: ['Two'] }
 fixture.catalog.items[0].collectionId = 42
 fixture.catalog.items[0].collectionName = 'Saga'
 await flushPromises()
 const group = (title:string) => wrapper.findAll('section').find(section=>section.find('.row-heading h2').exists()&&section.get('.row-heading h2').text()===title)!
 expect(group('播放列表').findAll('.media-card').map(card=>card.text())).toEqual(['Mix'])
 expect(group('系列').findAll('.media-card').map(card=>card.text())).toEqual(['Saga'])

 seriesPreferences.useTMDB = false
 await flushPromises()
 expect(titles()).not.toContain('系列')
})

it('restores Home scroll and the library source scope after leaving the workspace', async () => {
 const first = page('home')
 await flushPromises()
 const scroll = first.get('.unified-home')
 scroll.element.scrollTop = 280
 await scroll.trigger('scroll')
 first.unmount()
 wrappers = wrappers.filter(wrapper => wrapper !== first)
 const home = page('home')
 await flushPromises()
 expect(home.get('.unified-home').element.scrollTop).toBe(280)

 const search = page('search')
 await search.get('.search-scopes button:nth-child(2)').trigger('click')
 search.unmount()
 wrappers = wrappers.filter(wrapper => wrapper !== search)
 const resetSearch = page('search')
 expect(resetSearch.get('.search-scopes button:nth-child(2)').attributes('aria-pressed')).toBe('false')

 setDisplayPreference('general', 'rememberFilter', true)
 await resetSearch.get('.search-scopes button:nth-child(2)').trigger('click')
 resetSearch.unmount()
 wrappers = wrappers.filter(wrapper => wrapper !== resetSearch)
 const reopened = page('search')
 expect(reopened.get('.search-scopes button:nth-child(2)').attributes('aria-pressed')).toBe('true')
 setDisplayPreference('general', 'rememberFilter', false)
})


it('combines local and remote cards in the first shelf and shows resume times', async () => {
 const wrapper = page('home')
 await flushPromises()
 const firstRow = () => wrapper.findAll('.unified-home .home-row')[0]!
 expect(firstRow().get('h2').text()).toBe('最近添加')
 expect(firstRow().text()).toContain('Remote film')
 expect(firstRow().text()).toContain('One')
 generalPreferences.recentlyPlayed = true
 Object.assign(fixture.catalog.items[0], { progress: 25, duration: 240, lastWatched: '2026-01-01' })
 await flushPromises()
 expect(firstRow().get('h2').text()).toBe('继续观看')
 expect(firstRow().text()).toContain('Remote film')
 expect(firstRow().text()).toContain('1:00 / 4:00')
 expect(firstRow().text()).toContain('1:00 / 5:00')
 expect(firstRow().findAll('progress')).toHaveLength(2)
})

it('reuses the recent catalog order when a server lead changes and updates it when the catalog changes', async () => {
 const old = item('Old')
 const readAddedAt = vi.fn(() => '2025-01-01')
 Object.defineProperty(old, 'addedAt', { get: readAddedAt })
 fixture.catalog.data.items = [old, ...Array.from({ length: 25 }, (_, i) => item('Local ' + i))]
 const wrapper = page('home')
 const lead = () => wrapper.findAll('.unified-home .home-row')[0]!
 await flushPromises()
 expect(lead().text()).toContain('Local 0')
 expect(lead().text()).not.toContain('Old')
 readAddedAt.mockClear()

 try {
  remoteLeadTitle.value = 'Updated remote film'
  await flushPromises()
  expect(lead().text()).toContain('Updated remote film')
  expect(readAddedAt).not.toHaveBeenCalled()

  fixture.catalog.data.items = [{ ...old, addedAt: '2026-12-01' }, ...fixture.catalog.items.slice(1)]
  await flushPromises()
  expect(lead().text()).toContain('Old')
 } finally {
  remoteLeadTitle.value = 'Remote film'
 }
})

it('preserves selected season when watched or favorite data for the same detail changes',async()=>{
 const {default:Detail}=await import('@/features/library/electron/MediaDetail.vue')
 const {originalItem}=await import('@/features/library/adapters/libraryData')
 const first=item('show',{type:'tv',seasonNumber:1,episodeNumber:1}),second=item('ep2',{type:'tv',seasonNumber:2,episodeNumber:1})
 fixture.catalog.data.items=[first,second]
 const wrapper=mount(Detail,{props:{mediaItem:originalItem(first,[first,second])},attachTo:document.body});wrappers.push(wrapper);await flushPromises()
 await wrapper.get('.season-picker-trigger').trigger('click');await flushPromises()
 const seasonOption=Array.from(document.body.querySelectorAll<HTMLButtonElement>('.season-picker-option')).find(button=>button.textContent?.includes('第 2 季'))
 expect(seasonOption).toBeTruthy();seasonOption!.click();await flushPromises()
 await wrapper.setProps({mediaItem:originalItem({...first,watched:true,favorite:true},[first,second])});await flushPromises()
 expect(wrapper.get('.season-tabs .season-picker-trigger').text()).toContain('第 2 季')
})
it.each([false, true])('shows download success only when the native file picker confirms (%s)', async created => {
 const { originalItem } = await import('@/features/library/adapters/libraryData')
 const { message } = await import('@/features/files/adapters/sourceServices')
 const success = vi.spyOn(message, 'success').mockReturnValue({ close: vi.fn() })
 const target = item('remote-download', { sourceId: 'drive', local: false })
 fixture.catalog.data.items = [target]
 fixture.native.mockImplementation(async command => command === 'source_download' ? created : undefined)
 try {
  const view = mount(LibraryMediaDetail, { props: { mediaItem: originalItem(target) }, attachTo: document.body })
  wrappers.push(view)
  await view.get('[title="下载"]').trigger('click')
  await flushPromises()
  expect(fixture.native).toHaveBeenCalledWith('source_download', {
   accountId: 'drive', fileId: target.fileId, name: target.fileName,
  })
  expect(success.mock.calls).toEqual(created ? [['成功创建下载任务']] : [])
 } finally {
  success.mockRestore()
 }
})

it('requires Trakt for the detail watchlist and persists its state only after sync',async()=>{
 const {default:Detail}=await import('@/features/library/electron/MediaDetail.vue'),{originalItem}=await import('@/features/library/adapters/libraryData')
 const target=item('watchlist',{tmdbId:99});fixture.catalog.data.items=[target]
 fixture.native.mockImplementation(async command=>command==='player_direct_video_history'?[]:command==='trakt_status'?{configured:true,connected:true,settings:{enabled:true,range:-1}}:undefined)
 const view=mount(Detail,{props:{mediaItem:originalItem(target)},attachTo:document.body});wrappers.push(view);await flushPromises()
 await view.findAll('[title="加入待看列表"]')[0]!.trigger('click');await flushPromises()
 expect(fixture.native).toHaveBeenCalledWith('trakt_sync',{identity:{type:'movie',tmdbId:99},action:'watchlist-add',rating:null});expect(fixture.catalog.data.items[0].continueAdded).toBe(true)
 fixture.catalog.update.mockClear();fixture.native.mockClear();fixture.native.mockImplementation(async command=>command==='player_direct_video_history'?[]:command==='trakt_status'?{connected:false,settings:{enabled:true,range:-1}}:undefined)
 await view.findAll('[title="从待看列表移除"]')[0]!.trigger('click');await flushPromises();expect(fixture.catalog.update).not.toHaveBeenCalled();expect(fixture.native.mock.calls.some(([command])=>command==='trakt_sync')).toBe(false)
})

describe('scan progress in library toolbars',()=>{
 it.each(['home','movies/all'])('keeps a busy refresh without duplicate top scan status on %s and preserves scan state across stop',async route=>{
  const target=document.createElement('div');target.id='scan-toolbar';document.body.append(target)
  const wrapper=page(route,'#scan-toolbar');await flushPromises()
  const loads=fixture.catalog.load.mock.calls.length
  Object.assign(fixture.catalog,{scanning:true,scanSource:'cloud',scanCount:25})
  await flushPromises()
  const toolbar=new DOMWrapper(target)
  expect(toolbar.find('[data-testid="library-scan-status"]').exists()).toBe(false)
  expect(toolbar.find('[aria-label="停止扫描"]').exists()).toBe(false)
  expect(wrapper.find('.scan-status').exists()).toBe(false)
  const refresh=toolbar.get<HTMLButtonElement>('[aria-label="刷新"]')
  expect(refresh.attributes('aria-busy')).toBe('true');expect(refresh.element.disabled).toBe(true)
  expect(refresh.find(route === 'home' ? '.home-refresh-spinner' : '.media-loading-indicator').exists()).toBe(true)
  expect(fixture.catalog.scan).not.toHaveBeenCalled();expect(fixture.catalog.cancelScan).not.toHaveBeenCalled()
  await refresh.trigger('click');await flushPromises();expect(fixture.catalog.load).toHaveBeenCalledTimes(loads)
  fixture.catalog.scanning=false;await flushPromises()
  expect(toolbar.find('[data-testid="library-scan-status"]').exists()).toBe(false)
  expect(fixture.catalog.load).toHaveBeenCalledTimes(loads)
  if(route==='home'){expect(toolbar.get<HTMLButtonElement>('[aria-label="刷新"]').element.disabled).toBe(false);await toolbar.get('[aria-label="刷新"]').trigger('click');await flushPromises();expect(fixture.catalog.load).toHaveBeenCalledTimes(loads+1)}
  else expect(toolbar.find('[aria-label="刷新"]').exists()).toBe(false)
 })
 it('keeps busy refresh and assistant inside the detail header without duplicate scan status',async()=>{
  const target=document.createElement('div');target.id='detail-scan-toolbar';document.body.append(target)
  const wrapper=page('movies/all','#detail-scan-toolbar');await flushPromises()
  Object.assign(fixture.catalog,{scanning:true,scanSource:'cloud',scanCount:401})
  await wrapper.get('.media-card').trigger('click')
  await vi.waitFor(()=>expect(wrapper.findComponent(MediaDetailPage).exists()).toBe(true));await flushPromises()
  const header=wrapper.get('.detail-header')
  expect(header.find('[data-testid="library-scan-status"]').exists()).toBe(false)
  expect(header.find('[aria-label="停止扫描"]').exists()).toBe(false)
  expect(header.get('[data-testid="media-detail-agent-handoff"]').text()).toContain('让助手搜源补全')
  expect(header.get('[aria-label="刷新"]').attributes('aria-busy')).toBe('true')
  expect(target.querySelector('[data-testid="library-scan-status"]')).toBeNull()
  expect(wrapper.find('.scan-status').exists()).toBe(false);expect(wrapper.find('.detail-agent-bar').exists()).toBe(false)
  await header.get('.detail-back').trigger('click');await flushPromises()
  expect(target.querySelector('[data-testid="library-scan-status"]')).toBeNull()
  expect(wrapper.find('[data-testid="media-detail-agent-handoff"]').exists()).toBe(false)
  expect(fixture.catalog.cancelScan).not.toHaveBeenCalled();expect(fixture.catalog.scan).not.toHaveBeenCalled()
 })
 it('does not clear an independent server refresh when scanning stops',async()=>{
  const target=document.createElement('div');target.id='overlapping-scan-toolbar';document.body.append(target)
  const wrapper=page('home','#overlapping-scan-toolbar');await flushPromises()
  wrapper.getComponent({name:'ServerHomeSections'}).vm.$emit('loading',true)
  Object.assign(fixture.catalog,{scanning:true,scanSource:'cloud',scanCount:0});await flushPromises()
  fixture.catalog.scanning=false;await flushPromises()
  const button=target.querySelector<HTMLButtonElement>('[aria-label="刷新"]')!
  expect(button.disabled).toBe(true);expect(button.getAttribute('aria-busy')).toBe('true')
  wrapper.getComponent({name:'ServerHomeSections'}).vm.$emit('loading',false);await flushPromises()
  expect(button.disabled).toBe(false);expect(button.getAttribute('aria-busy')).toBe('false')
 })
 it('provides a labelled toolbar when there is no external header target, without cancelling on unmount',async()=>{
  Object.assign(fixture.catalog,{scanning:true,scanSource:'cloud',scanCount:0})
  const wrapper=page('home');await flushPromises()
  expect(wrapper.get('[role="toolbar"]').find('[data-testid="library-scan-status"]').exists()).toBe(false)
  expect(wrapper.get('[role="toolbar"]').get<HTMLButtonElement>('[aria-label="刷新"]').element.disabled).toBe(true)
  wrapper.unmount();expect(fixture.catalog.cancelScan).not.toHaveBeenCalled()
 })
})

it('keeps scan controls non-overlapping across home, browse and detail, including a long source name',async()=>{
 fixture.catalog.items[0].name='Long detail title '+ 'Long-title-'.repeat(14)
 fixture.catalog.items[0].originalMetadata={cast:[{id:101,name:'Missing actor'},{id:102,name:'Failed actor',profile_path:'https://fixture.invalid/failed.jpg'}]}
 const source=useFileSourcesStore().accounts[0]!
 source.name='Scan source '+ 'Long-name-'.repeat(16)
 Object.assign(fixture.catalog,{scanning:true,scanSource:'cloud',scanCount:401})
 const header=mount(LibraryHeader,{props:{title:'Library toolbar fixture'},slots:{default:'<div id="library-toolbar-actions"></div>'},attachTo:document.body})
 wrappers.push(header as any)
 const wrapper=page('home','#library-toolbar-actions');await flushPromises()
 const prefix=process.env.SCAN_TOOLBAR_LAYOUT_FIXTURE
 let css=''
 if(prefix){
  for(const component of [Workspace,LibraryHeader,LibraryMediaDetail]){
   const file=(component as any).__file
   for(const style of parse(readFileSync(file,'utf8')).descriptor.styles){
    const compiled=await compileStyleAsync({filename:file,source:style.content,id:(component as any).__scopeId,scoped:style.scoped})
    expect(compiled.errors).toEqual([]);css+='\n'+compiled.code
   }
  }
  const file=resolve('src/components/media-detail/media-detail.less')
  const detailCss=await compileStyleAsync({filename:file,source:readFileSync(file,'utf8'),preprocessLang:'less',id:'detail',scoped:false})
  expect(detailCss.errors).toEqual([])
  css+='\n'+detailCss.code+'\n'+readFileSync(resolve('src/styles/glass-controls.css'),'utf8')
 }
 const save=(name:string)=>{if(prefix)writeFileSync(prefix+'-'+name+'.html',`<style>*{box-sizing:border-box}body{margin:0;font:15px Arial,sans-serif}:root{--background:#fff;--foreground:#222;--secondary:#eee;--border:#ccc;--muted-text:#888}#host{height:900px;margin-left:100px}${css}</style><div id="host">${header.html()}${wrapper.html()}</div>`)}
 expect(document.querySelector('#library-toolbar-actions [data-testid="library-scan-status"]')).toBeNull();save('home')
 await wrapper.setProps({route:'movies/all'});await flushPromises();save('browse')
 await wrapper.get('.media-card').trigger('click');await vi.waitFor(()=>expect(wrapper.findComponent(MediaDetailPage).exists()).toBe(true));await flushPromises()
 expect(wrapper.get('.detail-header').find('[data-testid="library-scan-status"]').exists()).toBe(false)
 await wrapper.get('.cast-avatar img').trigger('error');await flushPromises();save('detail')
 fixture.catalog.scanning=false;await flushPromises();save('detail-idle')
 expect(fixture.catalog.cancelScan).not.toHaveBeenCalled();expect(fixture.catalog.scan).not.toHaveBeenCalled()
})

describe('real media detail actor image fallbacks',()=>{
 it('opens the shared actor page from a scraped film and a TV season, and restores the detail history',async()=>{
  const actor={id:101,name:'Actor',profile_path:'/actor.jpg'}
  fixture.catalog.items[0].originalMetadata={cast:[actor]}
  Object.assign(fixture.catalog.items[1],{type:'tv',seriesName:'Two',seasonNumber:1,episodeNumber:1,
   originalMetadata:{seasons:[{seasonNumber:1,credits:{cast:[actor]},episodes:[]}]}})
  fixture.native.mockImplementation(async (command,args)=>command==='catalog_metadata' && args?.kind==='person'
    ? {code:0,data:{id:101,biography:'Actor biography'}} : undefined)
  const wrapper=page('movies/all');await flushPromises()
  await wrapper.get('.media-card').trigger('click')
  await vi.waitFor(()=>expect(wrapper.find('.cast-avatar img').exists()).toBe(true))
  await wrapper.get('.cast-avatar img').trigger('click');await flushPromises()
  const profile=()=>wrapper.get('.catalog-person-page')
  expect(profile().get('h1').text()).toBe('Actor')
  expect(profile().text()).toContain('Actor biography')
  expect(profile().get('.person-hero-poster img').attributes('src')).toContain('/actor.jpg')
  expect(wrapper.get('.media-detail').isVisible()).toBe(false)
  const works=profile().findAll('.poster-tile-portrait')
  expect(works.map(work=>work.get('h5').text())).toEqual(['One','Two'])
  await works[1]!.trigger('click');await flushPromises()
  expect(wrapper.get('.media-detail').isVisible()).toBe(true)
  expect(wrapper.get('.detail-back-title').text()).toBe('Two')
  await wrapper.get('.cast-card').trigger('click');await flushPromises()
  expect(profile().get('h1').text()).toBe('Actor')
  await profile().get('.person-nav button').trigger('click')
  expect(wrapper.get('.detail-back-title').text()).toBe('Two')
  await wrapper.get('.detail-back').trigger('click')
  expect(wrapper.find('.catalog-person-page').exists()).toBe(true)
  await profile().get('.person-nav button').trigger('click')
  expect(wrapper.get('.detail-back-title').text()).toBe('One')
  expect(wrapper.get('.media-detail').isVisible()).toBe(true)
  expect(wrapper.emitted('navigate')).toBeUndefined()
 })
 it('centres UserRound for missing/error images, retains names outside the avatar and accepts a replacement source',async()=>{
  fixture.catalog.items[0].originalMetadata={cast:[
   {id:101,name:'Missing actor',character:'Missing role'},
   {id:102,name:'Failed actor',profile_path:'https://fixture.invalid/failed.jpg'},
   {id:103,name:'Loaded actor',profile_path:'https://fixture.invalid/loaded.jpg'}
  ]}
  const wrapper=page('movies/all');await flushPromises();await wrapper.get('.media-card').trigger('click')
  await vi.waitFor(()=>expect(wrapper.findComponent(LibraryMediaDetail).exists()).toBe(true));await flushPromises()
  let actors=wrapper.findAll('.cast-card');expect(actors).toHaveLength(3)
  expect(actors[0]!.get('.cast-avatar-placeholder').find('svg').exists()).toBe(true)
  expect(actors[0]!.find('.cast-avatar img').exists()).toBe(false)
  expect(actors[0]!.get('.cast-avatar-placeholder').text()).toBe('')
  expect(actors[0]!.get('.cast-name').text()).toBe('Missing actor')
  const failed=actors[1]!.get('.cast-avatar img');expect(failed.attributes('alt')).toBe('')
  await failed.trigger('error');await flushPromises()
  actors=wrapper.findAll('.cast-card')
  expect(actors[1]!.find('.cast-avatar img').exists()).toBe(false)
  expect(actors[1]!.get('.cast-avatar-placeholder').find('svg').exists()).toBe(true)
  expect(actors[1]!.get('.cast-avatar-placeholder').text()).toBe('')
  expect(actors[1]!.get('.cast-name').text()).toBe('Failed actor')
  await actors[2]!.get('.cast-avatar img').trigger('load');expect(actors[2]!.find('.cast-avatar-placeholder').exists()).toBe(false)
  fixture.catalog.items[0].originalMetadata.cast[1].profile_path='https://fixture.invalid/replacement.jpg'
  await flushPromises();actors=wrapper.findAll('.cast-card')
  expect(actors[1]!.get('.cast-avatar img').attributes('src')).toBe('https://fixture.invalid/replacement.jpg')
  // A removed image can report its old failure without hiding the new source.
  await failed.trigger('error');await flushPromises()
  expect(wrapper.findAll('.cast-card')[1]!.get('.cast-avatar img').attributes('src')).toBe('https://fixture.invalid/replacement.jpg')
 })
})

it('keeps global scan errors outside page content and dismisses them after a successful reload',async()=>{
 const wrapper=page('home');await flushPromises();fixture.catalog.error='光鸭文件列表响应无效';await flushPromises()
 expect(wrapper.text()).not.toContain('光鸭文件列表响应无效')
 expect(toast.error).toHaveBeenCalledWith('媒体库操作未完成',expect.objectContaining({description:'光鸭文件列表响应无效',position:'bottom-right'}))
 fixture.catalog.error='';await flushPromises();expect(toast.dismiss).toHaveBeenCalled()
})

it.each(['playlist/Mix', 'custom-series/Saga'])('opens %s detail with the complete ordered queue', async route => {
 fixture.catalog.data.playlists.Mix = ['One', 'Two']
 fixture.catalog.data.series.Saga = ['One', 'Two']
 const wrapper = page(route)
 await flushPromises()
 const cards = wrapper.findAll('.media-card')
 await cards.find(card => card.text().includes('Two'))!.trigger('click')
 await vi.waitFor(() => expect(wrapper.find('.play-button').exists()).toBe(true))
 expect(wrapper.get('.play-button').attributes('disabled')).toBeUndefined()
 await wrapper.get('.play-button').trigger('click')
 expect(wrapper.getComponent(MediaDetailPage).emitted('play')).toBeTruthy()
 await flushPromises()
 expect(fixture.catalog.play).toHaveBeenCalledWith(expect.objectContaining({ id: 'Two' }), [
  expect.objectContaining({ id: 'One' }), expect.objectContaining({ id: 'Two' })
 ])
})

it('manages Music and Books sidebar entries independently of Favorites and preserves the Music shelf', async () => {
 const { default: useMusicLibraryStore } = await import('@/features/media/electron/store/musiclibrary')
 const originalPinia = getActivePinia()!
 const musicStore = useMusicLibraryStore(originalPinia)
 const loadSpy = vi.spyOn(musicStore, 'loadHomePreview').mockResolvedValue(undefined)
 const target = document.createElement('div')
 target.id = 'music-home-toolbar'
 document.body.append(target)
 const wrapper = mount(Workspace, { props: { route: 'home', toolbarTarget: '#music-home-toolbar' }, attachTo: document.body, global: {
  plugins: [originalPinia],
  stubs: { HomeShelfViewport: { template: '<div><slot /></div>' } }
 } })
 wrappers.push(wrapper)
 await flushPromises()

 try {
  const sidebar = mount(MainSidebarNav, { props: { collapsed: false, selectedKey: 'home', entries: [] }, global: { plugins: [originalPinia] } })
  wrappers.push(sidebar)
  const musicNav = '[data-testid="unified-nav-music"]'
  const bookNav = '[data-testid="unified-nav-book"]'
  expect(sidebar.get(musicNav).text()).toBe('音乐')
  expect(sidebar.get(bookNav).text()).toBe('图书')
  const hasMusicHeading = () => wrapper.findAll('.row-heading h2').some(node => node.text() === '音乐')
  expect(hasMusicHeading()).toBe(false)
  expect(wrapper.findAll('.media-card').some(card => card.text().includes('打开音乐库'))).toBe(false)

  await new DOMWrapper(target.querySelector('[aria-label="媒体管理"]')!).trigger('click')
  await flushPromises()
  const body = new DOMWrapper(document.body)
  const management = body.get('[data-testid="unified-home-management"]')
  await management.findAll('button').find(row => row.text() === '编辑')!.trigger('click')
  await flushPromises()
  const musicToggle = () => management.findAll('button.visibility').find(btn => btn.attributes('aria-label')?.includes('音乐'))
  expect(musicToggle()).toBeTruthy()
  expect(musicToggle()!.classes()).not.toContain('hidden')
  const bookToggle = management.findAll('button.visibility').find(btn => btn.attributes('aria-label')?.includes('图书'))!
  expect(bookToggle.classes()).not.toContain('hidden')
  await musicToggle()!.trigger('click')
  await bookToggle.trigger('click')
  await management.get('.confirm').trigger('click')
  await flushPromises()
  expect(hasMusicHeading()).toBe(false)
  expect(sidebar.find(musicNav).exists()).toBe(false)
  expect(sidebar.find(bookNav).exists()).toBe(false)
  expect(usePlacement(originalPinia).favoriteRoutes).toEqual(expect.arrayContaining(['music','books']))
  expect(usePlacement(originalPinia).state('music').home).toBe(false)
  expect(usePlacement(originalPinia).state('books').home).toBe(false)

  musicStore.homePreview = [{
   id: 'local|local|song-1.flac',
   user_id: 'local',
   drive_id: 'local',
   file_id: 'song-1.flac',
   parent_file_id: '',
   file_name: 'song-1.flac',
   ext: 'flac',
   size: 1024,
   category: 'audio',
   thumbnail: '',
   cover_url: 'https://imge.kugou.com/stdmusic/test.jpg',
   description: '',
   encType: '',
   scanned_at: Date.now(),
   title: 'Midnight Song',
   artist: 'Test Artist',
  }]
  await flushPromises()
  expect(hasMusicHeading()).toBe(false)

  await new DOMWrapper(target.querySelector('[aria-label="媒体管理"]')!).trigger('click')
  await flushPromises()
  const managementAgain = body.get('[data-testid="unified-home-management"]')
  const editAgain = managementAgain.findAll('button').find(row => row.text() === '编辑')
  if (editAgain) await editAgain.trigger('click')
  await flushPromises()
  const hiddenToggle = managementAgain.findAll('button.visibility').find(btn => btn.attributes('aria-label')?.includes('音乐'))!
  expect(hiddenToggle.classes()).toContain('hidden')
  const hiddenBook = managementAgain.findAll('button.visibility').find(btn => btn.attributes('aria-label')?.includes('图书'))!
  expect(hiddenBook.classes()).toContain('hidden')
  await hiddenToggle.trigger('click')
  await hiddenBook.trigger('click')
  await managementAgain.get('.confirm').trigger('click')
  await flushPromises()
  expect(usePlacement(originalPinia).state('music').home).toBe(true)
  expect(usePlacement(originalPinia).state('books').home).toBe(true)
  // Focused diagnostic: only the synthetic fixture's visibility, row keys,
  // titles, and counts, never media paths or unrelated account data.
  const setup = (wrapper.vm as any).$?.setupState ?? {}
  const unwrap = (value: any) => value?.__v_isRef ? value.value : value
  const rowInfo = (row: any) => ({ key: row?.key, title: row?.title, count: row?.count, cards: row?.cards?.length })
  const projection = (name: string, map: (value: any) => unknown) => {
   const values = unwrap(setup[name])
   return Array.isArray(values) ? values.map(map) : null
  }
  const homeProjection = unwrap(setup.home)
  const componentMusic = unwrap(setup.musicLibrary)
  const details = {
   availableSetupKeys: ['home','musicLibrary','shelves','routes','musicHomeRow','homeRows','homeLayout','section'].filter(key => key in setup),
   section: unwrap(setup.section),
   fixturePreviewCount: musicStore.homePreview.length,
   componentSameMusicStore: componentMusic === musicStore,
   componentPreviewCount: componentMusic?.homePreview?.length,
   componentHomeMusicHidden: homeProjection?.hidden?.includes('music'),
   componentHomeMusicTitle: homeProjection?.titles?.music,
   route: projection('routes', item => ({ id: item.id, title: item.title, route: item.route }))?.filter((item: any) => item.id === 'music' || item.id === 'books'),
   shelves: projection('shelves', item => ({ route: item.route, title: item.title })),
   musicRow: rowInfo(unwrap(setup.musicHomeRow)),
   rows: projection('homeRows', rowInfo),
   layout: projection('homeLayout', entry => ({ id: entry.item?.id, title: entry.item?.title, row: rowInfo(entry.row) })),
   headingTexts: wrapper.findAll('.row-heading h2').map(node => node.text()),
   musicNavExists: sidebar.find(musicNav).exists(),
   bookNavExists: sidebar.find(bookNav).exists(),
  }
  expect(hasMusicHeading(), JSON.stringify(details)).toBe(true)
  expect(sidebar.get(musicNav).text()).toBe('音乐')
  await sidebar.get(bookNav).trigger('click')
  expect(sidebar.emitted('catalog')?.at(-1)).toEqual(['books','home'])
  expect(wrapper.findAll('.row-heading h2').map(row=>row.text())).not.toContain('图书')

  const trackCard = wrapper.findAll('.media-card').find(card => card.text().includes('Midnight Song'))
  expect(trackCard).toBeTruthy()
  expect(trackCard!.find('img').exists()).toBe(true)
  await trackCard!.trigger('click')
  expect(wrapper.emitted('media')?.at(-1)?.[0]).toMatchObject({ view: 'music', track: { title: 'Midnight Song' } })

  // Persist another hide from the actual management UI, then simulate a full
  // app restart. Never keep two Pinia apps alive while the original saves.
  await new DOMWrapper(target.querySelector('[aria-label="媒体管理"]')!).trigger('click')
  await flushPromises()
  const finalManagement = body.get('[data-testid="unified-home-management"]')
  await finalManagement.findAll('button').find(row => row.text() === '编辑')!.trigger('click')
  await flushPromises()
  for (const label of ['音乐','图书']) {
   const control = finalManagement.findAll('button.visibility').find(btn => btn.attributes('aria-label')?.includes(label))!
   expect(control.classes()).not.toContain('hidden')
   await control.trigger('click')
  }
  await finalManagement.get('.confirm').trigger('click')
  await flushPromises()
  expect(sidebar.find(musicNav).exists()).toBe(false)
  expect(sidebar.find(bookNav).exists()).toBe(false)
  expect(hasMusicHeading()).toBe(false)
  expect(usePlacement(originalPinia).state('music').home).toBe(false)
  expect(usePlacement(originalPinia).state('books').home).toBe(false)
  sidebar.unmount()
  wrapper.unmount()
  wrappers = wrappers.filter(item => item !== sidebar && item !== wrapper)
  const restartPinia = createPinia()
  const restartedPlacement = usePlacement(restartPinia)
  restartedPlacement.ensureLoaded()
  expect(restartedPlacement.state('music').home).toBe(false)
  expect(restartedPlacement.state('books').home).toBe(false)
  expect(restartedPlacement.favoriteRoutes).toEqual(expect.arrayContaining(['music','books']))
  const restarted = mount(MainSidebarNav, { props: { collapsed: false, selectedKey: 'home', entries: [] }, global: { plugins: [restartPinia] } })
  wrappers.push(restarted)
  expect(restarted.find(musicNav).exists()).toBe(false)
  expect(restarted.find(bookNav).exists()).toBe(false)
 } finally {
  loadSpy.mockRestore()
 }
})

it('fills the Home music shelf with up to 50 tracks, giving covers priority across the library', async () => {
 const music = Array.from({ length: 120 }, (_, index): IMusicTrack => ({
  id: `local|local|song-${index}.flac`,
  user_id: 'local',
  drive_id: 'local',
  file_id: `song-${index}.flac`,
  parent_file_id: '',
  file_name: `song-${index}.flac`,
  ext: 'flac',
  size: 1024,
  category: 'audio',
  thumbnail: '',
  description: '',
  encType: '',
  scanned_at: 120 - index,
  title: `Song ${index}`,
  artist: 'Test Artist',
  metadata_source: 'online',
  cover_url: index === 0 || index >= 110 ? `https://example.test/cover-${index}.jpg` : undefined,
 }))
 const native = fixture.native.getMockImplementation()!
 fixture.native.mockImplementation((command, ...args) => command === 'media_library_load'
  ? { revision: 1, data: { music, books: [], notes: [], bookmarks: [], sources: [] } }
  : native(command, ...args))
 const wrapper = mount(Workspace, { props: { route: 'home' }, attachTo: document.body, global: {
  stubs: { HomeShelfViewport: { template: '<div><slot /></div>' } },
 } })
 wrappers.push(wrapper)
 await flushPromises()

 const row = wrapper.findAll('.home-row').find(section => section.find('.row-heading h2').exists()
  && section.get('.row-heading h2').text() === '音乐')!
 const cards = row.findAll('.media-card')
 const expected = [music[0], ...music.slice(110), ...music.slice(1, 40)]
 expect(cards).toHaveLength(50)
 expect(cards.map(card => card.get('strong').text())).toEqual(expected.map(track => track.title))
 expect(cards.filter(card => card.find('img').exists())).toHaveLength(11)
 await cards[1].trigger('click')
 expect(wrapper.emitted('media')?.at(-1)?.[0]).toMatchObject({
  view: 'music',
  track: { id: music[110].id },
  playlist: expected.map(track => ({ id: track.id })),
 })
 await row.get('.row-heading button').trigger('click')
 expect(wrapper.emitted('navigate')?.at(-1)).toEqual(['music', 'home'])
})

it('keeps a mixed-version movie in the unwatched browse page until all its files are watched', async () => {
 const episode = fixture.catalog.items[0]
 const version = fixture.catalog.items[1]
 Object.assign(episode, { tmdbId: 100, watched: true })
 Object.assign(version, { tmdbId: 100, watched: false, name: 'One' })
 const wrapper = page('movies/unwatched')
 await flushPromises()
 expect(wrapper.findAll('.media-card')).toHaveLength(1)
 await fixture.catalog.patch(version.id, { watched: true })
 await flushPromises()
 expect(wrapper.findAll('.media-card')).toHaveLength(0)
})

it('marks all movie versions from the catalog menu in one transaction', async () => {
 const [first, second] = fixture.catalog.items
 Object.assign(first, {tmdbId: 888})
 Object.assign(second, {name: first.name, tmdbId: 888})
 const wrapper = page('movies/all')
 await flushPromises()
 expect(wrapper.findAll('.media-card')).toHaveLength(1)
 await wrapper.get('.media-card').trigger('contextmenu')
 await flushPromises()
 menuButton('标记为已观看')
 await flushPromises()
 expect(fixture.catalog.update).toHaveBeenCalledOnce()
 expect(fixture.catalog.patch).not.toHaveBeenCalled()
 expect(fixture.catalog.items.map((item: VideoItem) => [item.watched, item.progress]))
  .toEqual([[true, 100], [true, 100]])
})

it('submits all selected movie versions to one catalog removal', async () => {
 const [first, second] = fixture.catalog.items
 Object.assign(first, {tmdbId: 888})
 Object.assign(second, {name: first.name, tmdbId: 888})
 const wrapper = page('movies/all')
 await flushPromises()
 await wrapper.get('.media-card').trigger('contextmenu')
 await flushPromises()
 menuButton('删除')
 await flushPromises()
 const dialog = new DOMWrapper(document.body).findAll('.arco-modal')
  .find(row => row.find('.arco-modal-title').exists() && row.find('.arco-modal-title').text() === '从媒体库移除')!
 await dialog.get('.arco-modal-footer .arco-btn-primary').trigger('click')
 await flushPromises()
 expect(fixture.catalog.remove).toHaveBeenCalledExactlyOnceWith([first.id, second.id])
})

it('looks up episode watched state by file identity while retaining the artwork node', async () => {
 const {originalItem} = await import('@/features/library/adapters/libraryData')
 const first = item('share_file_title', {
  type: 'tv', tmdbId: 271, seasonNumber: 1, episodeNumber: 1, watched: true,
  poster: 'https://example.invalid/art.jpg',
 })
 const alternate = {...first, id: 'alternate_file', watched: false}
 const second = {...first, id: 'second_file', episodeNumber: 2}
 fixture.catalog.data.items = [first, alternate, second]
 const wrapper = mount(LibraryMediaDetail, {
  props: {mediaItem: originalItem(first, [first, alternate, second])},
  attachTo: document.body,
 })
 wrappers.push(wrapper)
 await flushPromises()
 const cards = wrapper.findAll('.episodes-grid .episode-card')
 expect(cards).toHaveLength(2)
 expect(cards[0]!.find('.watched-corner').exists()).toBe(true)
 expect(cards[1]!.find('.watched-corner').exists()).toBe(false)
 const artwork = cards[0]!.get('.episode-image').element
 await fixture.catalog.patch(alternate.id, {watched: true})
 await flushPromises()
 expect(cards[0]!.find('.watched-corner').exists()).toBe(false)
 expect(cards[0]!.get('.episode-image').element).toBe(artwork)
})

describe('Home management server preference intent', () => {
 const row=(sourceId:string,key:string,title:string,optIn=false)=>({id:sourceId+':'+key,sourceId,title,available:true,optIn})
 const rows=[row('server','library:a1','Jellyfin A1'),row('server','library:a2','Jellyfin A2'),row('emby','library:b1','Emby B1'),row('emby','library:b2','Emby B2')]
 async function setup() {
  useFileSourcesStore().accounts.push(serverAccount,{...serverAccount,id:'emby',providerId:'emby',name:'Emby'})
  const target=document.createElement('div'); target.id='server-intent-toolbar'; document.body.append(target)
  const wrapper=page('home','#server-intent-toolbar')
  await flushPromises()
  const server=wrapper.findComponent({name:'ServerHomeSections'})
  server.vm.$emit('items',rows)
  await flushPromises()
  // Arco retains the dialog DOM through its leave transition; visible is the
  // actual controlled open state, and the next session must start fresh.
  const modal=()=> {
   const homeModal=wrapper.findAllComponents({name:'Modal'}).find(component=>component.props('modalClass')==='unified-home-management-modal')
   expect(homeModal).toBeDefined()
   return homeModal!
  }
  const waitClosed=()=>vi.waitFor(()=>expect(modal().props('visible')).toBe(false))
  const open=async(editing=true)=>{
   await waitClosed()
   await new DOMWrapper(target.querySelector('[aria-label="媒体管理"]')!).trigger('click')
   await flushPromises()
   expect(modal().props('visible')).toBe(true)
   const management=new DOMWrapper(document.body).get('[data-testid="unified-home-management"]')
   expect(management.find('.confirm').exists()).toBe(false)
   if(editing) await management.findAll('button').find(button=>button.text()==='编辑')!.trigger('click')
   await flushPromises()
   return management
  }
  return {open,server,modal,waitClosed}
 }
 const toggle=async(management:Pick<DOMWrapper<Element>,'findAll'>,title:string)=>{
  await management.findAll('button.visibility').find(button=>button.attributes('aria-label')?.includes(title))!.trigger('click')
 }
 it.each(['Jellyfin A1','音乐'])('saves only intent while leaving unrelated default discovery enabled (%s)', async title=>{
  const {open}=await setup()
  const management=await open()
  await toggle(management,title)
  await management.get('.confirm').trigger('click')
  await flushPromises()
  expect(saved.has(preferenceKey('emby'))).toBe(false)
  expect(saved.has(preferenceKey('server'))).toBe(title==='Jellyfin A1')
  if(title==='Jellyfin A1') expect(readPreferences('server').home).not.toContain('library:a1')
  expect(effectiveServerHomeKeys('emby',readPreferences('emby'),[{id:'new-b',libraryType:'tvshows'}])).toContain('library:new-b')
 })
 it('keeps both defaults on no-op toggles and cancel, including while B discovers a library',async()=>{
  const {open,server,waitClosed}=await setup()
  let management=await open()
  await toggle(management,'Jellyfin A1')
  await toggle(management,'Jellyfin A1')
  server.vm.$emit('items',[...rows,row('emby','library:b3','Emby B3')])
  await flushPromises()
  await management.get('.confirm').trigger('click')
  await flushPromises()
  expect(saved.has(preferenceKey('server'))).toBe(false)
  expect(saved.has(preferenceKey('emby'))).toBe(false)
  await waitClosed()
  management=await open()
  await toggle(management,'Emby B1')
  await management.get('[aria-label="关闭"]').trigger('click')
  await waitClosed()
  expect(saved.has(preferenceKey('emby'))).toBe(false)
  management=await open()
  const untoggled=management.findAll('button.visibility').find(button=>button.attributes('aria-label')?.includes('Emby B1'))!
  expect(untoggled.classes()).not.toContain('hidden')
 })
 it('preserves missing saved keys and other preferences on a deliberate server edit',async()=>{
  const {open}=await setup()
  writePreferences('emby',{version:1,homeCustomized:true,home:['library:b1','library:missing','library:b2'],favorites:[],layout:'list',portrait:false})
  const management=await open()
  await toggle(management,'Emby B1')
  await management.get('.confirm').trigger('click')
  await flushPromises()
  expect(saved.has(preferenceKey('server'))).toBe(false)
  expect(readPreferences('emby')).toMatchObject({homeCustomized:true,home:['library:missing','library:b2'],layout:'list',portrait:false})
 })
 it('serializes rapid reorder and explicit Save without closing on the preceding write',async()=>{
  const {open,modal,waitClosed}=await setup()
  const placement=usePlacement()
  const apply=placement.applyHome.bind(placement)
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  const spy=vi.spyOn(placement,'applyHome').mockImplementationOnce(async value=>{await gate;return apply(value)})
  try{
   const management=await open(false)
   await management.get('[data-sort-id="server:library:a2"] .reorder-handle').trigger('keydown',{key:'ArrowUp'})
   await management.get('[data-sort-id="emby:library:b2"] .reorder-handle').trigger('keydown',{key:'ArrowUp'})
   await management.findAll('button').find(button=>button.text()==='编辑')!.trigger('click')
   await toggle(management,'Emby B1')
   await management.get('.confirm').trigger('click')
   expect(management.get('.confirm').attributes('aria-busy')).toBe('true')
   expect(modal().props('visible')).toBe(true)
   expect(saved.has(preferenceKey('emby'))).toBe(false)
   release()
   await flushPromises()
   expect(readPreferences('server').home.indexOf('library:a2')).toBeLessThan(readPreferences('server').home.indexOf('library:a1'))
   expect(readPreferences('emby').home).toContain('library:b2')
   expect(readPreferences('emby').home).not.toContain('library:b1')
   await waitClosed()
   await open(false)
  }finally{release();spy.mockRestore()}
 })
 it('persists an intra-server keyboard reorder without freezing other servers',async()=>{
  const {open}=await setup()
  const management=await open(false)
  await management.get('[data-sort-id="server:library:a2"] .reorder-handle').trigger('keydown',{key:'ArrowUp'})
  await flushPromises()
  expect(saved.has(preferenceKey('emby'))).toBe(false)
  const {home,homeCustomized}=readPreferences('server')
  expect(homeCustomized).toBe(true)
  expect(home.indexOf('library:a2')).toBeLessThan(home.indexOf('library:a1'))
 })
})
