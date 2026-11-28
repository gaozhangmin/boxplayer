import {afterEach,expect,it,vi} from 'vitest'
import {shallowMount,flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import Controller from '@/features/files/TauriDirectoryController.vue'
import Browser from '@/features/files/electron/MediaPanRight.vue'
import {useFileSourcesStore} from '@/stores/fileSources'
import {driver} from '@/features/sources/drivers'
import {useAgentStore} from '@/features/netdisk-agent/state/useAgentStore'
vi.mock('@/platform/native',async original=>({...await original<typeof import('@/platform/native')>(),isNative:()=>false}))
vi.mock('@/features/sources/drivers',()=>({driver:vi.fn(),playSource:vi.fn()}))
afterEach(()=>{vi.unstubAllGlobals();vi.clearAllMocks()})
it('keeps a cloud music folder when the source object is refreshed, but reloads on explicit search revision',async()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value)})
 const pinia=createPinia();setActivePinia(pinia)
 useFileSourcesStore().accounts=[{id:'cloud',providerId:'alipan-open',name:'Cloud',baseUrl:'https://cloud.invalid',authOrigins:[]}]
 const list=vi.fn(async(_account:unknown,path:string)=>({entries:path?[{id:'song',name:'Owned.wma',isDirectory:false,playable:false,size:20}]:[{id:'folder',name:'Music',isDirectory:true,playable:false,size:0}]}))
 vi.mocked(driver).mockReturnValue({list,resolve:vi.fn()} as any)
 const source={id:'cloud',sourceId:'cloud',kind:'drive',title:'Cloud'} as any
 const w=shallowMount(Controller,{props:{source},global:{plugins:[pinia]}})
 try{
  await flushPromises();const browser=()=>w.getComponent(Browser)
  browser().vm.$emit('enterFolder',browser().props('files')[0]);await flushPromises()
  expect(list).toHaveBeenCalledTimes(2);expect(browser().props('files')[0].name).toBe('Owned.wma')
  await w.setProps({source:{...source,title:'Cloud renamed'}});await flushPromises()
  expect(list).toHaveBeenCalledTimes(2);expect(browser().props('files')[0].name).toBe('Owned.wma')
  await w.setProps({searchRevision:1});await flushPromises()
  expect(list).toHaveBeenCalledTimes(3);expect(browser().props('files')[0].name).toBe('Music')
 }finally{w.unmount()}
})
it('reloads a previously visited cloud directory after an agent change',async()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value)})
 const pinia=createPinia();setActivePinia(pinia)
 useFileSourcesStore().accounts=[{id:'cloud',providerId:'alipan-open',name:'Cloud',baseUrl:'https://cloud.invalid',authOrigins:[]}]
 let changed=false
 const list=vi.fn(async(_account:unknown,path:string)=>({entries:path?[{id:'file',name:'Child.mkv',isDirectory:false,playable:true,size:1}]:[{id:'folder',name:'Season 02',isDirectory:true,playable:false,size:0},...(changed?[{id:'restored',name:'Restored.mkv',isDirectory:false,playable:true,size:1}]:[])]}))
 vi.mocked(driver).mockReturnValue({list,resolve:vi.fn()} as any)
 const w=shallowMount(Controller,{props:{source:{id:'cloud',sourceId:'cloud',kind:'drive',title:'Cloud'} as any},global:{plugins:[pinia]}})
 try{
  await flushPromises();const browser=()=>w.getComponent(Browser)
  browser().vm.$emit('enterFolder',browser().props('files')[0]);await flushPromises()
  changed=true;const agent=useAgentStore();agent.lastDirtyScope={sourceId:'cloud',driveId:'cloud',affectedParentIds:['']};agent.directoryDirtyRevision++
  await flushPromises();(w.vm as any).goBack();await flushPromises()
  expect(list.mock.calls.filter(([,path])=>path==='')).toHaveLength(2)
  expect(browser().props('files').map((item:any)=>item.name)).toContain('Restored.mkv')
 }finally{w.unmount()}
})
