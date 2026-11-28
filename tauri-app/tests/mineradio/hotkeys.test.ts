import {afterEach,expect,it,vi} from 'vitest'
import {loadHotkeys,saveHotkeys,DEFAULT_MINERADIO_HOTKEYS,loadHotkeySettings,saveHotkeySettings,scopedHotkeyItems,updateHotkeyScope,hotkeyAccelerator,hotkeyFromEvent,HOTKEY_SETTINGS_KEY} from '@/features/media/electron/utils/radio/HotkeyConfig'
afterEach(()=>vi.unstubAllGlobals())
it('keeps an explicitly cleared binding empty after reload while defaulting invalid values',()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value)})
 saveHotkeys(DEFAULT_MINERADIO_HOTKEYS.map(item=>({...item,value:item.id==='toggle'?'':item.value})))
 expect(loadHotkeys().find(item=>item.id==='toggle')?.value).toBe('')
 values.set('pm.hotkeys',JSON.stringify([{id:'toggle',value:45}]))
 expect(loadHotkeys().find(item=>item.id==='toggle')?.value).toBe('Space')
})

it('migrates saved local and enabled shared global bindings without mutating the old record',()=>{
 const legacy=JSON.stringify([{id:'toggle',label:'Play',value:'Ctrl+P'},{id:'next',label:'Next',value:''}]);const values=new Map([['pm.hotkeys',legacy],['pm.globalHotkeysEnabled','true']])
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)})
 const loaded=loadHotkeySettings();expect(loaded.local.toggle).toBe('Ctrl+P');expect(loaded.global.toggle).toBe('Ctrl+P');expect(loaded.global.next).toBe('');expect(loaded.global.fullscreen).toBe('')
 loaded.global.futureAction='Ctrl+Alt+Z'
 const next=updateHotkeyScope(loaded,'local',scopedHotkeyItems(loaded,'local').map(item=>({...item,value:item.id==='toggle'?'':item.value})))
 saveHotkeySettings(next);const reread=loadHotkeySettings();expect(reread.local.toggle).toBe('');expect(reread.global.toggle).toBe('Ctrl+P');expect(reread.global.futureAction).toBe('Ctrl+Alt+Z');expect(values.get('pm.hotkeys')).toBe(legacy)
})
it('preserves legacy defaults when global shortcuts were enabled without an explicit binding record',()=>{
 const values=new Map([['pm.globalHotkeysEnabled','true']]);vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)})
 const loaded=loadHotkeySettings()
 for(const item of DEFAULT_MINERADIO_HOTKEYS){expect(loaded.local[item.id]).toBe(item.value);expect(loaded.global[item.id]).toBe(item.value)}
 expect(loaded.global.fullscreen).toBe('');expect(loaded.global.desktopLyrics).toBe('');expect(values.has(HOTKEY_SETTINGS_KEY)).toBe(false);expect(values.has('pm.hotkeys')).toBe(false)
})
it('uses original local/global defaults for fresh settings and rejects unreadable future records without rewriting them',()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)})
 const defaults=loadHotkeySettings();expect(defaults.local.prev).toBe('ArrowLeft');expect(defaults.local.next).toBe('ArrowRight');expect(defaults.global.prev).toBe('Ctrl+Alt+ArrowLeft')
 values.set(HOTKEY_SETTINGS_KEY,'{"version":9,"local":{},"global":{}}');expect(()=>loadHotkeySettings()).toThrow();expect(values.get(HOTKEY_SETTINGS_KEY)).toContain('"version":9')
})
it('converts original accelerators and captures physical Option-letter keys while retaining legacy logical matching',()=>{
 expect(hotkeyAccelerator('Ctrl+Alt+ArrowLeft')).toBe('Control+Alt+Left');expect(hotkeyAccelerator('Meta+KeyL')).toBe('Super+L')
 const event=new KeyboardEvent('keydown',{key:'¬',code:'KeyL',altKey:true});expect(hotkeyFromEvent(event)).toBe('Alt+L');expect(hotkeyFromEvent(event,false)).toBe('Alt+¬')
})
