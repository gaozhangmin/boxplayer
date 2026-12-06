import {toast} from 'vue-sonner'
import {isNative,localList,nativeCall} from '@/platform/native'
vi.mock('vue-sonner',()=>({toast:{error:vi.fn()}}))
vi.mock('@tauri-apps/api/event', async original => ({
 ...await original<typeof import('@tauri-apps/api/event')>(),
 listen: vi.fn(async () => () => {}),
}))
import {mount,flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import Controller from '@/features/files/TauriDirectoryController.vue'
import Browser from '@/features/files/electron/MediaPanRight.vue'
import {useFileSourcesStore} from '@/stores/fileSources'
import {useVideoCatalog,type VideoItem} from '@/features/library/catalog'
import {openMediaFile} from '@/features/media/openMedia'
vi.mock('@/platform/native',async original=>({...await original<typeof import('@/platform/native')>(),isNative:vi.fn(()=>false),nativeCall:vi.fn(),localList:vi.fn(async()=>({sourceId:'local',relativePath:'',parentPath:null,entries:['sample.docx','sample.xlsx','sample.mhtml','sample.json','sample.epub','sample.wav','movie.mp4','unknown.bin'].map(name=>({id:name,relativePath:name,name,isDirectory:false,playable:name.endsWith('.mp4'),size:20}))}))}))
vi.mock('@/features/media/openMedia',async original=>({...await original<typeof import('@/features/media/openMedia')>(),openMediaFile:vi.fn(async()=>true)}))
beforeEach(()=>{const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)});vi.clearAllMocks()})
afterEach(()=>vi.unstubAllGlobals())
it('keeps supported non-video files visible in a favorite and opens the original media route',async()=>{
 const pinia=createPinia();setActivePinia(pinia)
 const sources=useFileSourcesStore();sources.replaceSnapshot({localFolders:[{id:'local',name:'Mixed'}],drives:[],mediaServers:[],hasDirectURLs:false});sources.bookmark('local','','Mixed',true)
 const favorite=sources.preferences.favorites[0]!
 const view=mount(Controller,{props:{source:{id:'favorite',sourceId:'local',favoriteId:favorite.id,kind:'favorite',title:'Mixed'} as any},global:{plugins:[pinia],stubs:{NativeFilesDialogs:true,MediaMetadataEditorModal:true,MediaPersonalRatingModal:true,MediaShareModal:true,MediaCollectionPicker:true,LocalMediaFileCard:{props:['name'],template:'<button>{{name}}</button>'}}}})
 try{await flushPromises();const browser=view.getComponent(Browser)
 expect(browser.props('files').map((row:any)=>row.name)).toEqual(expect.arrayContaining(['sample.docx','sample.xlsx','sample.mhtml','sample.json','sample.epub','sample.wav','movie.mp4']))
 expect(view.text()).toContain('sample.docx');expect(view.text()).toContain('sample.wav');expect(view.text()).not.toContain('unknown.bin')
 const doc=browser.props('files').find((row:any)=>row.name==='sample.docx')
 browser.vm.$emit('openFile',doc);await flushPromises();expect(openMediaFile).toHaveBeenCalledWith(expect.objectContaining({sourceId:'local',fileId:'sample.docx',name:'sample.docx'}))
 }finally{view.unmount()}
})

it('reports browse failure inline with retry without a global toast or a false empty folder',async()=>{
 const pinia=createPinia();setActivePinia(pinia)
 const sources=useFileSourcesStore();sources.replaceSnapshot({localFolders:[{id:'local',name:'Mixed'}],drives:[],mediaServers:[],hasDirectURLs:false})
 vi.mocked(localList).mockRejectedValueOnce(new Error('Fixture browse failure'))
 const view=mount(Controller,{props:{source:{id:'local',sourceId:'local',kind:'localFolder',title:'Mixed'} as any},global:{plugins:[pinia],stubs:{NativeFilesDialogs:true,MediaMetadataEditorModal:true,MediaPersonalRatingModal:true,MediaShareModal:true,MediaCollectionPicker:true}}})
 try{await flushPromises();expect(toast.error).not.toHaveBeenCalled();expect(view.get('[role=alert]').text()).toContain('Fixture browse failure');expect(view.get('[role=alert] button').text()).toBeTruthy();expect(view.findComponent({name:'MediaEmptyFolder'}).exists()).toBe(false)}finally{view.unmount()}
})

it('dismisses the favorite prompt while its scan is still pending', async () => {
 const pinia = createPinia()
 setActivePinia(pinia)
 const sources = useFileSourcesStore()
 sources.replaceSnapshot({ localFolders: [{ id: 'local', name: 'Mixed' }], drives: [], mediaServers: [], hasDirectURLs: false })
 vi.mocked(localList).mockResolvedValueOnce({
  sourceId: 'local', relativePath: '', parentPath: null,
  entries: [{ id: 'folder', relativePath: 'folder', name: 'Folder', isDirectory: true, playable: false, size: 0, modified: 0 }],
 })
 let finishScan!: () => void
 const scanFolder = vi.fn(() => new Promise<void>(resolve => { finishScan = resolve }))
 const view = mount(Controller, {
  props: { source: { id: 'local', sourceId: 'local', kind: 'localFolder', title: 'Mixed' }, folderCatalog: { scanFolder, removeFolder: vi.fn() } },
  global: { plugins: [pinia], stubs: { NativeFilesDialogs: true, MediaMetadataEditorModal: true, MediaPersonalRatingModal: true, MediaShareModal: true, MediaCollectionPicker: true } },
 })
 try {
  await flushPromises()
  const browser = view.getComponent(Browser)
  const folder = browser.props('files')[0]!
  const prompt = view.findAllComponents({ name: 'Modal' }).find(modal => modal.props('title') === '添加到收藏夹')!

  browser.vm.$emit('fileAction', 'favorite', folder)
  await view.vm.$nextTick()
  expect(prompt.props('visible')).toBe(true)
  prompt.vm.$emit('cancel')
  await view.vm.$nextTick()
  expect(prompt.props('visible')).toBe(false)
  expect(scanFolder).not.toHaveBeenCalled()

  browser.vm.$emit('fileAction', 'favorite', folder)
  await view.vm.$nextTick()
  prompt.vm.$emit('ok')
  await view.vm.$nextTick()
  expect(scanFolder).toHaveBeenCalledWith('local', 'folder')
  expect(prompt.props('visible')).toBe(false)
  finishScan()
  await flushPromises()
  expect(sources.preferences.favorites.some(favorite => favorite.path === 'folder')).toBe(true)
 } finally {
  view.unmount()
 }
})

it('loads the catalog once and keeps file times and metadata scoped to the directory source', async () => {
 const pinia = createPinia()
 setActivePinia(pinia)
 const sources = useFileSourcesStore()
 const catalog = useVideoCatalog()
 sources.replaceSnapshot({ localFolders: [{ id: 'local', name: 'Local' }, { id: 'other', name: 'Other' }], drives: [], mediaServers: [], hasDirectURLs: false })
 sources.preferences.sort = 'watched'
 const folder = { id: 'folder', relativePath: 'folder', name: 'Folder', isDirectory: true, playable: false, size: 0, modified: 0 }
 const movies = ['one.mp4', 'two.mp4'].map(name => ({ id: name, relativePath: name, name, isDirectory: false, playable: true, size: 1, modified: 0 }))
 const one = (id: string, sourceId: string, lastWatched: string): VideoItem => ({
  id, sourceId, lastWatched, fileId: 'one.mp4', fileName: 'one.mp4', name: id,
  type: 'movie', local: true, addedAt: '2026-01-01', genres: [], size: 1,
 })
 const localFirst = one('first version', 'local', '2026-01-01')
 const localLast = one('last version', 'local', '2026-12-01')
 const other = one('other source', 'other', '2026-12-31')
 const two = { ...one('second file', 'local', '2026-05-01'), fileId: 'two.mp4' }
 const data: typeof catalog.data = { schemaVersion: 1, revision: 7, items: [other, localFirst, localLast, two], playlists: {}, series: {} }
 vi.mocked(isNative).mockReturnValue(true)
 vi.mocked(nativeCall).mockImplementation(async command => {
  if (command === 'catalog_load') return structuredClone(data)
  if (command === 'transfer_snapshot') return { sequence: 0, uploads: [] }
 })
 vi.mocked(localList).mockImplementationOnce(async () => ({ sourceId: 'local', relativePath: '', parentPath: null, entries: [folder, ...movies] }))
 const view = mount(Controller, {
  props: { source: { id: 'local', sourceId: 'local', kind: 'localFolder', title: 'Local' } },
  global: { plugins: [pinia], stubs: { NativeFilesDialogs: true, MediaMetadataEditorModal: true, MediaPersonalRatingModal: true, MediaShareModal: true, MediaCollectionPicker: true, LocalMediaFileCard: true } },
 })
 try {
  await flushPromises()
  const browser = () => view.getComponent(Browser)
  const names = () => browser().props('files').map(file => file.name)
  const mediaNames = () => [...browser().props('media').values()].map(item => item.name)
  expect(names()).toEqual(['Folder', 'one.mp4', 'two.mp4'])
  expect(mediaNames()).toEqual(['last version', 'second file'])
  sources.preferences.descending = true
  await view.vm.$nextTick()
  expect(names()).toEqual(['Folder', 'two.mp4', 'one.mp4'])

  const update = vi.spyOn(catalog, 'update').mockImplementation(async action => { action(data) })
  browser().vm.$emit('fileAction', 'watched', browser().props('files')[2]!)
  await flushPromises()
  expect(update).toHaveBeenCalledOnce()
  expect(localFirst.watched).toBe(true)
  expect(localLast.watched).toBeUndefined()

  vi.mocked(localList).mockImplementationOnce(async () => ({ sourceId: 'other', relativePath: '', parentPath: null, entries: movies }))
  await view.setProps({ source: { id: 'other', sourceId: 'other', kind: 'localFolder', title: 'Other' } })
  await flushPromises()
  expect(mediaNames()).toEqual(['other source'])
  expect(vi.mocked(nativeCall).mock.calls.filter(([command]) => command === 'catalog_load')).toHaveLength(1)
 } finally {
  view.unmount()
  vi.mocked(nativeCall).mockReset()
  vi.mocked(isNative).mockReturnValue(false)
 }
})
