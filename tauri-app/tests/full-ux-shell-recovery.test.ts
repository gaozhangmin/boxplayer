import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import Settings from '@/entries/settings/App.vue'
import Sources from '@/entries/sources/App.vue'
import ProxyForm from '@/features/sources/NetworkProxySettings.vue'
import FontPicker from '@/features/settings/SystemFontPicker.vue'
import { resetSystemFontsCache } from '@/features/settings/systemFonts'
import { useSettingsStore } from '@/stores/settings'
import { useFileSourcesStore } from '@/stores/fileSources'
import { defaultSettings } from '@/platform/contracts'
import * as native from '@/platform/native'

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => {}) }))
vi.mock('@/platform/native', async orig => ({
  ...await orig<typeof import('@/platform/native')>(), isNative:vi.fn(() => false),
  localSources:vi.fn(async () => []), nativeCall:vi.fn(async () => []),
  listSystemFonts: vi.fn(async () => ['Fixture Mono','Fixture Serif']),
  runtimeInfo: vi.fn(async () => ({platform:'macos',version:'fixture'})),
  getSettings:vi.fn(), updateSettings:vi.fn(), onSettingsChanged:vi.fn(async () => () => {}),
}))
vi.mock('@/features/sources/transport', async orig=>({...await orig<object>(),accountsList:vi.fn(async()=>[])}))
vi.mock('vue-sonner',()=>({Toaster:{template:'<div/>'},toast:{dismiss:vi.fn(),success:vi.fn(),error:vi.fn(),info:vi.fn()}}))
beforeEach(() => {
  vi.clearAllMocks(); vi.mocked(native.isNative).mockReturnValue(false)
  vi.mocked(native.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(native.updateSettings).mockResolvedValue(defaultSettings())
  resetSystemFontsCache(); window.history.replaceState({},'', '/settings.html')
  const saved=new Map<string,string>()
  vi.stubGlobal('localStorage',{getItem:(k:string)=>saved.get(k)??null,setItem:(k:string,v:string)=>saved.set(k,v),removeItem:(k:string)=>saved.delete(k)})
  vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})
})
afterEach(() => { vi.unstubAllGlobals() })
const options = (pinia=createPinia()) => ({attachTo:document.body,global:{plugins:[pinia]}})

describe('task continuity across desktop entries', () => {
  it('keeps an unread settings snapshot out of the form and retries the selected panel without saving defaults', async () => {
    vi.mocked(native.isNative).mockReturnValue(true)
    vi.mocked(native.getSettings).mockRejectedValueOnce(new Error('Fixture storage not ready'))
    const pinia=createPinia(),v=mount(Settings,options(pinia))
    try{
      await useSettingsStore(pinia).initialize(); await flushPromises(); await v.get('[data-testid="settings-nav-network"]').trigger('click')
      expect(v.get('.settings-recovery').text()).toContain('Fixture storage not ready')
      expect(v.find('fieldset').exists()).toBe(false)
      const retry=v.get<HTMLButtonElement>('.settings-recovery button');retry.element.focus()
      await retry.trigger('click',{detail:0});await flushPromises()
      expect(v.find('.settings-recovery').exists()).toBe(false)
      expect(v.get('[data-testid="proxy-mode"]').isVisible()).toBe(true)
      expect(native.getSettings).toHaveBeenCalledTimes(2);expect(native.updateSettings).not.toHaveBeenCalled()
    } finally {v.unmount()}
  })

  it.each(['system','direct'] as const)('does not submit a hidden invalid draft or lose the previous valid address in %s mode', async mode => {
    const pinia=createPinia(); useSettingsStore(pinia).value={...defaultSettings(),proxy:{mode:'custom',url:'http://127.0.0.1:7890'}}
    const v=mount(ProxyForm,options(pinia))
    try{
      const input=v.get<HTMLInputElement>('[data-testid=proxy-url]')
      await input.setValue('http://private:invalid@example.test/path');await v.get('form').trigger('submit')
      expect(native.updateSettings).not.toHaveBeenCalled();expect(input.attributes('aria-invalid')).toBe('true')
      expect(input.attributes('aria-describedby')).toBe(v.get('[role=alert]').attributes('id'));expect(document.activeElement).toBe(input.element)
      await v.get('[data-testid=proxy-mode]').setValue(mode);expect(v.find('[role=alert]').exists()).toBe(false)
      await v.get('form').trigger('submit');await flushPromises()
      expect(native.updateSettings).toHaveBeenCalledExactlyOnceWith(0,{proxy:{mode,url:'http://127.0.0.1:7890'}})
      expect(native.nativeCall).not.toHaveBeenCalled()
    } finally {v.unmount()}
  })

  it('uses a single list tab stop, filters fonts, handles keyboard traversal, resets filter and returns to the launcher', async () => {
    vi.mocked(native.isNative).mockReturnValue(true)
    const v=mount(FontPicker,{...options(),props:{modelValue:'',defaultLabel:'System',en:true}})
    try{
      await flushPromises();const launch=v.get<HTMLButtonElement>('.font-picker-trigger');launch.element.focus();await launch.trigger('click');await flushPromises()
      const doc=new DOMWrapper(document.body), dialog=doc.get<HTMLDialogElement>('dialog.font-picker-backdrop')
      expect(dialog.element.open).toBe(true);const search=doc.get<HTMLInputElement>('[data-testid=font-picker-search]')
      expect(document.activeElement).toBe(search.element);await search.setValue('Fixture');expect(doc.findAll('[role=option][tabindex="0"]')).toHaveLength(1)
      await search.trigger('keydown',{key:'ArrowDown'});expect(document.activeElement?.textContent).toBe('Fixture Mono')
      await new DOMWrapper(document.activeElement!).trigger('keydown',{key:'End'});expect(document.activeElement?.textContent).toBe('Fixture Serif')
      await search.setValue('none matches');expect(doc.get('[role=status]').text()).toMatch(/No matching/)
      await dialog.trigger('cancel');await flushPromises();expect(doc.find('dialog').exists()).toBe(false);expect(document.activeElement).toBe(launch.element);expect(v.emitted('update:modelValue')).toBeUndefined()
      await launch.trigger('click');await flushPromises();expect(doc.get<HTMLInputElement>('[data-testid=font-picker-search]').element.value).toBe('')
      await doc.findAll('[role=option]').find(n=>n.text()==='Fixture Serif')!.trigger('click');await flushPromises();expect(v.emitted('update:modelValue')).toEqual([['Fixture Serif']]);expect(document.activeElement).toBe(launch.element)
    }finally{v.unmount()}
  })

  it('focuses the current transfer queue on entry and the original launcher on return, not the hidden form',async()=>{
    window.history.replaceState({},'', '/sources.html')
    const v=mount(Sources,options())
    try{
      await flushPromises();const launch=v.get<HTMLButtonElement>('.file-source-navigation button')
      launch.element.focus();await launch.trigger('click');await flushPromises();expect(document.activeElement).toBe(v.get('.transfer-tab[aria-current="page"]').element)
      const queue=v.findAll<HTMLButtonElement>('.transfer-tab')[2]!;queue.element.focus();await queue.trigger('click')
      const back=v.get<HTMLButtonElement>('.source-transfer-heading button');back.element.focus();await back.trigger('click');await flushPromises();expect(document.activeElement).toBe(launch.element)
      await launch.trigger('click');await flushPromises();expect(document.activeElement).toBe(v.findAll('.transfer-tab')[2]!.element)
    }finally{v.unmount()}
  })

  it('probes the runtime only when an unread source list is requested, without starting I/O for other consumers',async()=>{
    const pinia=createPinia()
    const store=useFileSourcesStore(pinia)
    expect(store.accounts).toEqual([]);expect(native.isNative).not.toHaveBeenCalled()
    expect(store.sourceListState).toBe('ready');expect(native.localSources).not.toHaveBeenCalled()
    vi.mocked(native.isNative).mockReturnValue(true)
    const nativeStore=useFileSourcesStore(createPinia());expect(nativeStore.sourceListState).toBe('idle')
    const read=nativeStore.refresh();expect(nativeStore.sourceListState).toBe('loading');await read;expect(nativeStore.sourceListState).toBe('ready')
  })
})
