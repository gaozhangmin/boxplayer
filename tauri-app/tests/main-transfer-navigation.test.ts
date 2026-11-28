import {beforeEach,afterEach,it,expect,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import {createPinia} from 'pinia'
import Main from '@/entries/main/App.vue'
import Sources from '@/entries/sources/App.vue'
import SourceWindowEntry from '@/features/files/adapters/SourceWindowEntry.vue'
import {openWindow,isNative} from '@/platform/native'
vi.mock('@/platform/native',async original=>({...await original<typeof import('@/platform/native')>(),isNative:vi.fn(()=>false),nativeCall:vi.fn(),openWindow:vi.fn().mockResolvedValue(undefined)}))
vi.mock('vue-sonner',()=>({Toaster:{template:'<div/>'},toast:{info:vi.fn(),error:vi.fn()}}))
beforeEach(()=>{vi.mocked(isNative).mockReturnValue(false);const saved=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key)});vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})})
afterEach(()=>{document.body.innerHTML='';vi.unstubAllGlobals();vi.clearAllMocks()})
it('opens the native transfer window without replacing the main page or creating an overlay',async()=>{
 const wrapper=mount(Main,{attachTo:document.body,global:{plugins:[createPinia()],stubs:{LibraryWorkspace:{template:'<div/>'}}}})
 await wrapper.get('button[aria-label="传输"]').trigger('click');await flushPromises()
 expect(openWindow).toHaveBeenCalledWith('sources','transfers')
 expect(wrapper.find('.sidebar .electron-library-sidebar').exists()).toBe(true)
 expect(wrapper.find('.transfer-workspace').exists()).toBe(false)
 expect(document.querySelector('.source-transfer-modal')).toBeNull()
 window.dispatchEvent(new Event('boxplayer:open-transfers'));await flushPromises()
 expect(openWindow).toHaveBeenCalledTimes(2)
 wrapper.unmount();window.dispatchEvent(new Event('boxplayer:open-transfers'))
 expect(openWindow).toHaveBeenCalledTimes(2)
})
it('keeps source form state when transferring inside the same source window and returning',async()=>{
 const wrapper=mount(Sources,{attachTo:document.body,global:{plugins:[createPinia()]}});await flushPromises()
 const source=wrapper.get('.source-window-content')
 expect(source.find('.arco-modal').exists()).toBe(false)
 expect(source.find('.file-source-close').exists()).toBe(false)
 await source.findAll('.source-picker button').find(button=>button.text()==='Google Drive')!.trigger('click')
 await source.get('#source-name').setValue('Return to this draft')
 await source.findAll('.file-source-navigation button').find(button=>button.text()==='传输文件')!.trigger('click');await flushPromises()
 expect(source.isVisible()).toBe(false)
 const nav=wrapper.get('.native-source-transfers .transfer-sidebar'),content=wrapper.get('.transfers-content')
 for(const label of ['下载中','已下载','上传中','已上传']){await nav.findAll('.transfer-tab').find(item=>item.text()===label)!.trigger('click');await flushPromises();expect(content.get(`[aria-label="${label}"]`).isVisible()).toBe(true)}
 await wrapper.get('.source-transfer-heading button').trigger('click');await flushPromises()
 expect(source.isVisible()).toBe(true)
 expect((source.get('#source-name').element as HTMLInputElement).value).toBe('Return to this draft')
 expect(wrapper.find('.native-source-transfers').exists()).toBe(false)
 wrapper.unmount()
})
it('opens the source manager as a native source window instead of an app overlay',async()=>{
 vi.mocked(isNative).mockReturnValue(true)
 const wrapper=mount(SourceWindowEntry,{props:{visible:true,deviceName:'Mac',sources:[]}});await flushPromises()
 expect(openWindow).toHaveBeenCalledWith('sources','shares');expect(wrapper.emitted('close')).toHaveLength(1)
 expect(wrapper.find('.arco-modal').exists()).toBe(false);wrapper.unmount()
})
it('shares collapsed navigation state across source and transfer views and preserves icon labels',async()=>{
 const wrapper=mount(Sources,{attachTo:document.body,global:{plugins:[createPinia()]}});await flushPromises()
 await wrapper.get('button[aria-label="折叠侧边栏"]').trigger('click');await flushPromises()
 expect(wrapper.get('.file-source-layout').classes()).toContain('is-sidebar-collapsed')
 expect(wrapper.get('.source-sidebar-toggle').attributes('aria-expanded')).toBe('false')
 await wrapper.get('.file-source-navigation button[aria-label="传输文件"]').trigger('click');await flushPromises()
 expect(wrapper.get('.native-source-transfers .transfer-sidebar').classes()).toContain('collapsed')
 await wrapper.get('.transfer-tab[aria-label="已下载"]').trigger('click');await flushPromises()
 expect(wrapper.get('.transfers-content [aria-label="已下载"]').isVisible()).toBe(true)
 await wrapper.get('.source-transfer-heading button').trigger('click');await flushPromises()
 expect(wrapper.get('.file-source-layout').classes()).toContain('is-sidebar-collapsed')
 await wrapper.get('button[aria-label="展开侧边栏"]').trigger('click');await flushPromises()
 expect(wrapper.get('.file-source-layout').classes()).not.toContain('is-sidebar-collapsed')
 wrapper.unmount()
})
