import { describe, it, beforeEach, afterEach, expect, vi } from 'vitest'
import { createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import ShortcutsPreferences from '@/features/settings/ShortcutsPreferences.vue'
import { pendingShortcutReset, playerShortcuts, defaultPlayerShortcuts } from '@/features/player/shortcutPreferences'

const render=()=>mount(ShortcutsPreferences,{attachTo:document.body,global:{plugins:[createPinia()]}})
beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) })
  Object.assign(playerShortcuts, defaultPlayerShortcuts)
  pendingShortcutReset.value = undefined
})
afterEach(()=>{document.body.replaceChildren();vi.restoreAllMocks();vi.unstubAllGlobals()})
describe('shortcut recording input boundaries',()=>{
  it.each([false,true])('Tab ends recording and moves exactly one rendered control (Shift=%s)',async shiftKey=>{
    const w=render()
    try {
      const cap=w.get<HTMLButtonElement>('[data-testid="shortcut-stop"]')
      cap.element.focus();await cap.trigger('click')
      expect(cap.attributes('aria-pressed')).toBe('true')
      const key=new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Tab',code:'Tab',shiftKey})
      expect(cap.element.dispatchEvent(key)).toBe(false);await flushPromises()
      expect((document.activeElement as HTMLElement).dataset.testid).toBe(shiftKey ? 'shortcut-pause' : 'shortcut-nextVideo')
      expect(cap.attributes('aria-pressed')).toBe('false');expect(playerShortcuts.stop).toBe('')
    }finally{w.unmount()}
  })
  it.each([
    ['shortcut-toggleSubtitle', {}],
    ['shortcut-stop', {ctrlKey: true}],
    ['shortcut-stop', {metaKey: true}],
    ['shortcut-stop', {altKey: true}],
  ] as const)('hands the end of the panel and modified Tab back to the platform (%s, %o)', async(id, modifiers) => {
    const w = render()
    try {
      const cap = w.get<HTMLButtonElement>(`[data-testid="${id}"]`)
      cap.element.focus(); await cap.trigger('click')
      const key = new KeyboardEvent('keydown', {bubbles:true, cancelable:true, key:'Tab', code:'Tab', ...modifiers})
      expect(cap.element.dispatchEvent(key)).toBe(true); await flushPromises()
      expect(cap.attributes('aria-pressed')).toBe('false')
    } finally {w.unmount()}
  })
  it('leaves composing/229 and key repeats alone, cancels with Escape, then can bind a fresh key',async()=>{
    const w=render()
    try {
      const cap=w.get<HTMLButtonElement>('[data-testid="shortcut-stop"]');cap.element.focus();await cap.trigger('click')
      for(const e of [new KeyboardEvent('keydown',{key:'Escape',code:'Escape',isComposing:true,bubbles:true,cancelable:true}),new KeyboardEvent('keydown',{key:'y',code:'KeyY',keyCode:229,bubbles:true,cancelable:true})]){
        expect(cap.element.dispatchEvent(e)).toBe(true);await flushPromises();expect(cap.attributes('aria-pressed')).toBe('true');expect(playerShortcuts.stop).toBe('')
      }
      await cap.trigger('keydown',{key:'y',code:'KeyY',repeat:true});expect(playerShortcuts.stop).toBe('')
      await cap.trigger('keydown',{key:'Escape',code:'Escape'});expect(cap.attributes('aria-pressed')).toBe('false')
      await cap.trigger('click');await cap.trigger('keydown',{key:'y',code:'KeyY'});expect(playerShortcuts.stop).toBe('KeyY')
      expect(cap.attributes('aria-label')).toContain('Y')
    }finally{w.unmount()}
  })
  it('keeps pending Undo when the settings panel unmounts and is revisited in the same window',async()=>{
    const first=render();const cap=first.get('[data-testid="shortcut-stop"]');await cap.trigger('click');await cap.trigger('keydown',{code:'KeyY',key:'y'})
    await first.get('[data-testid="shortcuts-reset"]').trigger('click');first.unmount()
    const second=render()
    try {await second.get('[data-testid="shortcuts-undo"]').trigger('click');expect(playerShortcuts.stop).toBe('KeyY');expect(second.find('[data-testid="shortcuts-undo"]').exists()).toBe(false)}finally{second.unmount()}
  })
})
