import {toast} from 'vue-sonner'
import {localList} from '@/platform/native'
vi.mock('vue-sonner',()=>({toast:{error:vi.fn()}}))
import {mount,flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import Controller from '@/features/files/TauriDirectoryController.vue'
import Browser from '@/features/files/electron/MediaPanRight.vue'
import {useFileSourcesStore} from '@/stores/fileSources'
import {openMediaFile} from '@/features/media/openMedia'
vi.mock('@/platform/native',async original=>({...await original<typeof import('@/platform/native')>(),isNative:()=>false,localList:vi.fn(async()=>({sourceId:'local',relativePath:'',parentPath:null,entries:['sample.docx','sample.xlsx','sample.mhtml','sample.json','sample.epub','sample.wav','movie.mp4','unknown.bin'].map(name=>({id:name,relativePath:name,name,isDirectory:false,playable:name.endsWith('.mp4'),size:20}))}))}))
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
