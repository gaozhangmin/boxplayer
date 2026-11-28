import {mount,flushPromises} from '@vue/test-utils'
import {createPinia} from 'pinia'
import {afterEach,expect,it,vi} from 'vitest'
import Main from '@/entries/main/App.vue'
import {nativeCall,openWindow} from '@/platform/native'
vi.mock('@/platform/native',async original=>({...await original<typeof import('@/platform/native')>(),isNative:()=>false,nativeCall:vi.fn(),openWindow:vi.fn()}))
vi.mock('@/features/media/MediaWorkspace.vue',()=>({default:{props:['kind','embedded','payload'],template:'<div class="test-media" :data-kind="kind" :data-embedded="embedded" :data-view="payload?.view"/>'}}))
afterEach(()=>{vi.clearAllMocks();document.body.innerHTML=''})
it('shows music and books under Home and renders them in the right pane without opening windows',async()=>{
 const wrapper=mount(Main,{attachTo:document.body,global:{plugins:[createPinia()],stubs:{LibraryWorkspace:{template:'<div class="video-workspace"/>'}}}})
 const home=wrapper.get('[data-sidebar-root="home"]');expect(home.get('[data-testid="unified-nav-music"]').text()).toBe('音乐');expect(home.get('[data-testid="unified-nav-book"]').text()).toBe('图书')
 await home.get('[data-testid="unified-nav-music"]').trigger('click');await flushPromises()
 expect(wrapper.get('.main-content .test-media[data-kind="music"]').isVisible()).toBe(true)
 expect(wrapper.get('.test-media[data-kind="music"]').attributes('data-view')).toBe('musicLibrary')
 await home.get('[data-testid="unified-nav-book"]').trigger('click');await flushPromises()
 expect(wrapper.get('.main-content .test-media[data-kind="reader"]').isVisible()).toBe(true)
 expect(wrapper.get('.test-media[data-kind="music"]').attributes('style')).toContain('display: none')
 expect(openWindow).not.toHaveBeenCalled();expect(nativeCall).not.toHaveBeenCalledWith('media_window_open',expect.anything());wrapper.unmount()
})
