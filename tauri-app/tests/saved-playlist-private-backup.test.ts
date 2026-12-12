import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, ref } from 'vue'
import Lists from '@/features/files/SavedVideoPlaylists.vue'
import ElectronModal from '@/components/dialog/ElectronModal.vue'
import { nativeCall, isNative } from '@/platform/native'

vi.mock('@/platform/native', async original => ({
  ...await original<typeof import('@/platform/native')>(), nativeCall: vi.fn(), isNative: vi.fn(),
}))

const key = 'tauri.savedMountedVideoPlaylists'
const raw = 'broken:\r\nhttps://synthetic.invalid/fixture?private=only-test\u0000漢字\ud800'
const state = new Map<string,string>()
const read = vi.fn((k: string) => state.get(k) ?? null)
const write = vi.fn((k:string,v:string) => state.set(k,v))
const remove = vi.fn()
const global = {plugins:[createPinia()],stubs:{
  AButton:{template:'<button><slot /></button>'}, AInput:{props:['modelValue'],emits:['update:modelValue'],template:'<input :value="modelValue" @input="$emit(\'update:modelValue\',$event.target.value)"/>'},
}}
const host = defineComponent({
  components:{Lists,ElectronModal},
  setup(){const visible=ref(true);return {visible}},
  template:'<ElectronModal v-if="visible" title="Play URL" @close="visible=false"><input class="outer" value="outer draft"/><Lists :source="{web:true}" embedded/></ElectronModal>',
})
const render=()=>mount(host,{attachTo:document.body,global})
let v:ReturnType<typeof render>|undefined
const click=(s:string)=>v!.get(s).trigger('click')
async function open(){v=render();await click('.playlist-trigger')}
function assertQuiet(){expect(write).not.toHaveBeenCalled();expect(remove).not.toHaveBeenCalled();expect(nativeCall).not.toHaveBeenCalled()}
beforeEach(()=>{
  state.clear();state.set(key,raw);vi.clearAllMocks();read.mockImplementation(k=>state.get(k)??null)
  vi.mocked(isNative).mockReturnValue(false);vi.stubGlobal('localStorage',{getItem:read,setItem:write,removeItem:remove})
})
afterEach(()=>{v?.unmount();v=undefined;vi.unstubAllGlobals();vi.restoreAllMocks()})
it('distinguishes damaged bytes from unavailable storage and never offers reset or renders private paths',async()=>{
  await open();expect(v!.find('.playlist-backup-toggle').exists()).toBe(true);expect(v!.html()).not.toContain('synthetic.invalid')
  read.mockImplementation(()=>{throw Error('private OS details')});await click('.playlist-list-retry')
  expect(v!.find('.playlist-backup-toggle').exists()).toBe(false);expect(v!.text()).toContain('访问');expect(v!.text()).not.toContain('private OS details')
  expect(v!.find('.saved-empty').exists()).toBe(false);expect(v!.text()).not.toMatch(/清空|清除数据/);assertQuiet()
})
it('offers recovery only on failure and one source cannot expose a different source via play',async()=>{
  const other='other', good='web';state.set(key,JSON.stringify({[other]:null,[good]:[]}))
  await open();expect(v!.find('.playlist-backup-toggle').exists()).toBe(false);expect(v!.find('.saved-empty').exists()).toBe(true);assertQuiet()
})
it('preserves the exact malformed JS string including control characters, CRLF, CJK and an unpaired surrogate',async()=>{
  await open();await click('.playlist-backup-toggle');expect(v!.find('textarea').exists()).toBe(false)
  await click('.playlist-backup-manual');await flushPromises()
  const input=v!.get<HTMLTextAreaElement>('.playlist-backup-text');const backup=JSON.parse(input.element.value)
  expect(input.element.readOnly).toBe(true);expect(input.element.value).not.toContain('synthetic.invalid')
  expect(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(backup.data),c=>c.charCodeAt(0))))).toBe(raw)
  expect(document.activeElement).toBe(input.element);expect(input.element.selectionStart).toBe(0);expect(input.element.selectionEnd).toBe(input.element.value.length)
  expect(state.get(key)).toBe(raw);assertQuiet()
})
it('never exports or manually copies the former bytes after the snapshot changes or access is revoked',async()=>{
  await open();await click('.playlist-backup-toggle');await click('.playlist-backup-manual');await flushPromises()
  const area=v!.get('.playlist-backup-text');state.set(key,'different damaged value')
  const event=new Event('copy',{bubbles:true,cancelable:true});area.element.dispatchEvent(event);await flushPromises();expect(event.defaultPrevented).toBe(true)
  expect(v!.find('.playlist-backup-text').exists()).toBe(false);expect(v!.text()).toContain('已变化');expect(state.get(key)).toBe('different damaged value')
  await click('.playlist-list-retry');await click('.playlist-backup-toggle');read.mockImplementation(()=>{throw Error('private OS details')})
  await click('.playlist-backup-manual');expect(v!.find('.playlist-backup-text').exists()).toBe(false);expect(v!.text()).toContain('访问');assertQuiet()
})
it('does not make an unverified native download promise; manual backup stays available',async()=>{
  vi.mocked(isNative).mockReturnValue(true);await open();await click('.playlist-backup-toggle')
  expect(v!.find('.playlist-backup-download').exists()).toBe(false);expect(v!.find('.playlist-backup-manual').exists()).toBe(true)
  expect(v!.text()).toContain('剪贴板');assertQuiet()
})
it('checks only a user-selected local backup and rejects a wrong file without storing or echoing it',async()=>{
  await open();await click('.playlist-backup-toggle');await click('.playlist-backup-manual');await flushPromises()
  const bytes=v!.get<HTMLTextAreaElement>('.playlist-backup-text').element.value
  const pick=async(content:string)=>{const input=v!.get<HTMLInputElement>('.playlist-backup-file')
    Object.defineProperty(input.element,'files',{configurable:true,value:[new File([content],'private-name.json')]});await input.trigger('change');await flushPromises()}
  await pick('not a backup');expect(v!.text()).toContain('不匹配');await pick('\ufeff'+bytes+'\r\n');expect(v!.text()).toContain('一致')
  expect(v!.html()).not.toContain('private-name');expect(state.get(key)).toBe(raw);assertQuiet()
})
it('does not confirm a file for a replaced snapshot and discards the old disclosure on close',async()=>{
  await open();await click('.playlist-backup-toggle');await click('.playlist-backup-manual')
  const bytes=v!.get<HTMLTextAreaElement>('.playlist-backup-text').element.value
  let done!:(s:string)=>void;const input=v!.get<HTMLInputElement>('.playlist-backup-file')
  Object.defineProperty(input.element,'files',{configurable:true,value:[{size:bytes.length,text:()=>new Promise<string>(r=>{done=r})}]})
  await input.trigger('change');state.set(key,'new version');done(bytes);await flushPromises()
  expect(v!.text()).toContain('已变化');expect(v!.text()).not.toContain('与当前原始数据一致');expect(v!.find('.playlist-backup-text').exists()).toBe(false)
  await click('.playlist-trigger');await click('.playlist-trigger');expect(v!.find('.playlist-backup-text').exists()).toBe(false);assertQuiet()
})
it('Escape unwinds backup text → options → saved list → outer dialog in order with focus restored',async()=>{
  await open();await click('.playlist-backup-toggle');await click('.playlist-backup-manual')
  const esc=async(s:string)=>{v!.get<HTMLElement>(s).element.focus();await v!.get(s).trigger('keydown',{key:'Escape'});await flushPromises()}
  await esc('.playlist-backup-text');expect(document.activeElement).toBe(v!.get('.playlist-backup-manual').element)
  await esc('.playlist-backup-manual');expect(document.activeElement).toBe(v!.get('.playlist-backup-toggle').element)
  await esc('.playlist-backup-toggle');expect(document.activeElement).toBe(v!.get('.playlist-trigger').element)
  expect(v!.get<HTMLInputElement>('.outer').element.value).toBe('outer draft');expect(v!.get('.playlist-trigger').attributes('aria-expanded')).toBe('false')
  await esc('.playlist-trigger');expect(v!.find('[role=dialog]').exists()).toBe(false);assertQuiet()
})
it('one Escape in a healthy nested list returns to its trigger and reopening preserves the unsent URL',async()=>{
  state.clear();await open();const inner=v!.get<HTMLInputElement>('.saved-playlist-row input');await inner.setValue('https://draft.invalid/m3u')
  inner.element.focus();await inner.trigger('keydown',{key:'Escape'});await flushPromises()
  expect(v!.find('.outer').exists()).toBe(true);expect(document.activeElement).toBe(v!.get('.playlist-trigger').element)
  await click('.playlist-trigger');expect(v!.get<HTMLInputElement>('.saved-playlist-row input').element.value).toBe('https://draft.invalid/m3u');assertQuiet()
})
it('keyboard retry of a legacy local list with no playable rows never targets its remove action',async()=>{
  const view=mount(Lists,{props:{source:{localSourceId:'fixture'},embedded:true},attachTo:document.body,global})
  try {
    await view.get('.playlist-trigger').trigger('click')
    const retry=view.get<HTMLButtonElement>('.playlist-list-retry');retry.element.focus()
    state.set(key,JSON.stringify({[JSON.stringify(['local','fixture'])]:[{manifestId:'legacy',name:'fixture',entries:[]}]}))
    await retry.trigger('click',{detail:0});await flushPromises()
    expect(view.get('[data-list-play]').attributes('disabled')).toBeDefined()
    expect(document.activeElement).toBe(view.get('.playlist-lists').element)
    expect(view.get('button[aria-label^="移除"]').element).not.toBe(document.activeElement);assertQuiet()
  } finally {view.unmount()}
})
it('retains the verify button focus and prevents overlapping pickers during a local file check',async()=>{
  await open();await click('.playlist-backup-toggle');await click('.playlist-backup-manual')
  const bytes=v!.get<HTMLTextAreaElement>('.playlist-backup-text').element.value
  const button=v!.get<HTMLButtonElement>('.playlist-backup-verify'),input=v!.get<HTMLInputElement>('.playlist-backup-file')
  let done!:(s:string)=>void
  Object.defineProperty(input.element,'files',{configurable:true,value:[{size:bytes.length,text:()=>new Promise<string>(r=>{done=r})}]})
  const picker=vi.spyOn(input.element,'click')
  button.element.focus();await input.trigger('change');expect(button.element.disabled).toBe(false)
  expect(button.attributes('aria-disabled')).toBe('true');await button.trigger('click');expect(picker).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(button.element);done(bytes);await flushPromises()
  expect(button.attributes('aria-disabled')).toBeUndefined();expect(document.activeElement).toBe(button.element);assertQuiet()
})
it('keeps a private selection for unrelated events but hides it immediately when this storage key changes in another window',async()=>{
  await open();await click('.playlist-backup-toggle');await click('.playlist-backup-manual')
  window.dispatchEvent(new StorageEvent('storage',{key:'some-other-setting'}));await flushPromises();expect(v!.find('.playlist-backup-text').exists()).toBe(true)
  state.set(key,'next synthetic value');window.dispatchEvent(new StorageEvent('storage',{key}));await flushPromises()
  expect(v!.find('.playlist-backup-text').exists()).toBe(false);expect(v!.text()).toContain('已变化');expect(document.activeElement).toBe(v!.get('.playlist-list-retry').element);assertQuiet()
})
it('round trips both a zero-length damaged value and multiple encoding chunks exactly',async()=>{
  for(const fixture of ['', ('中\\r\\n /\\u0000🌏' + String.fromCharCode(0xd800)).repeat(5000)]) {
    state.set(key,fixture);await open();await click('.playlist-backup-toggle');await click('.playlist-backup-manual')
    const encoded=JSON.parse(v!.get<HTMLTextAreaElement>('.playlist-backup-text').element.value)
    expect(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded.data),c=>c.charCodeAt(0))))).toBe(fixture)
    v!.unmount();v=undefined
  }
  assertQuiet()
})

