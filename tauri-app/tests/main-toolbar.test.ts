import { beforeEach, afterEach,expect,it,vi } from 'vitest'
import { mount,flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import Main from '@/entries/main/App.vue'
import { useVideoCatalog } from '@/features/library/catalog'
import { nativeCall } from '@/platform/native'
const host = vi.hoisted(() => ({ native: false, minimize: vi.fn(), toggleMaximize: vi.fn(), close: vi.fn() }))
vi.mock('@/platform/native',async original=>({...await original<typeof import('@/platform/native')>(),isNative:()=>host.native,nativeCall: vi.fn(async (command: string) => {
 if (['player_direct_video_history', 'agent_session_list'].includes(command)) return []
 if (command === 'player_open_video_url') return undefined
 throw new Error(`No native fixture for ${command}`)
})}))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => new Promise(() => {})) }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => host }))
vi.mock('vue-sonner',()=>({Toaster:{template:'<div />'},toast:{info:vi.fn(),error:vi.fn(),dismiss:vi.fn()}}))
beforeEach(()=>{const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})})
afterEach(()=>{host.native=false;document.body.innerHTML='';vi.unstubAllGlobals();vi.clearAllMocks()})
it('keeps file actions mounted in the header across root navigation',async()=>{
 const wrapper=mount(Main,{attachTo:document.body,global:{plugins:[createPinia()]}})
 await wrapper.get('[data-sidebar-root="files"] button.group-heading').trigger('click');await flushPromises()
 expect(document.querySelector('#file-toolbar-actions .file-source-add')).toBeTruthy()
 expect(document.querySelector('.files-browser .file-source-add')).toBeNull()
 await wrapper.get('[data-sidebar-root="home"] button.group-heading').trigger('click');await flushPromises()
 await wrapper.get('[data-sidebar-root="files"] button.group-heading').trigger('click');await flushPromises()
 expect(document.querySelectorAll('#file-toolbar-actions .file-source-add')).toHaveLength(1)
 wrapper.unmount()
})

it('opens the standalone Network Links page from the sidebar URL button and submits an HTTP media playlist', async () => {
 const wrapper = mount(Main, { attachTo: document.body, global: { plugins: [createPinia()] } })
 try {
  await wrapper.get('button[aria-label="播放网址"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[role="dialog"][aria-label="播放网址"]').exists()).toBe(false)
  const form = wrapper.get('form.module-url-composer')
  expect(form.get('button[type="submit"]').attributes('disabled')).toBeDefined()
  await form.get('input[type="url"]').setValue('https://example.invalid/films.m3u8?key=value')
  await flushPromises()
  expect(form.get('button[type="submit"]').text()).toContain('导入播放列表')
  await form.get('input[type="url"]').setValue('https://example.invalid/video.mp4')
  await form.trigger('submit')
  await flushPromises()
  expect(nativeCall).toHaveBeenCalledWith('player_open_video_url', { address: 'https://example.invalid/video.mp4' })
 } finally {
  wrapper.unmount()
 }
})


it('keeps Windows caption controls outside the Home and Files toolbars', async () => {
 const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
 host.native = true
 const wrapper = mount(Main, { attachTo: document.body, global: { plugins: [createPinia()] } })
 try {
  const titleBar = wrapper.get('.standalone-title-bar')
  const buttons = titleBar.findAll('.window-controls button')
  expect(buttons).toHaveLength(3)
  expect(wrapper.find('.main-content .window-controls').exists()).toBe(false)
  expect(wrapper.find('#library-toolbar-actions').exists()).toBe(true)
  await buttons[0].trigger('click')
  await buttons[1].trigger('click')
  await buttons[2].trigger('click')
  expect(host.minimize).toHaveBeenCalledOnce()
  expect(host.toggleMaximize).toHaveBeenCalledOnce()
  expect(host.close).toHaveBeenCalledOnce()
  await wrapper.get('[data-sidebar-root="files"] button.group-heading').trigger('click')
  await flushPromises()
  expect(wrapper.get('.standalone-title-bar').element).toBe(titleBar.element)
  expect(wrapper.find('#file-toolbar-actions').exists()).toBe(true)
  expect(wrapper.find('.main-content .window-controls').exists()).toBe(false)
 } finally {
  wrapper.unmount()
  platform.mockRestore()
 }
})

it('shows the global bottom scraping progress bar across navigation and stops on click', async () => {
 const pinia = createPinia()
 const wrapper = mount(Main, { attachTo: document.body, global: { plugins: [pinia] } })
 const catalog = useVideoCatalog(pinia)
 catalog.scanning = true
 catalog.scanCount = 12
 await flushPromises()
 const bar = wrapper.find('[data-testid="global-scan-progress-bar"]')
 expect(bar.exists()).toBe(true)
 expect(bar.text()).toContain('已处理 12 个视频')
 await wrapper.get('[data-sidebar-root="files"] button.group-heading').trigger('click')
 await flushPromises()
 expect(wrapper.find('[data-testid="global-scan-progress-bar"]').exists()).toBe(true)
 await wrapper.get('[data-testid="global-scan-progress-bar"] .global-scan-stop').trigger('click')
 await flushPromises()
 expect(catalog.scanning).toBe(false)
 expect(wrapper.find('[data-testid="global-scan-progress-bar"]').exists()).toBe(false)
 wrapper.unmount()
})
