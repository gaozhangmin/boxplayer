export interface MineradioHotkey {
  id: string
  label: string
  value: string
}

export const DEFAULT_MINERADIO_HOTKEYS: MineradioHotkey[] = [
  { id: 'toggle', label: '播放 / 暂停', value: 'Space' },
  { id: 'prev', label: '上一首', value: 'Shift+ArrowLeft' },
  { id: 'next', label: '下一首', value: 'Shift+ArrowRight' },
  { id: 'seekBack', label: '快退 5 秒', value: 'ArrowLeft' },
  { id: 'seekForward', label: '快进 5 秒', value: 'ArrowRight' },
  { id: 'volUp', label: '音量增加', value: 'ArrowUp' },
  { id: 'volDown', label: '音量降低', value: 'ArrowDown' },
  { id: 'immersiveExit', label: '退出沉浸模式', value: 'Escape' }
]

export function normalizeHotkeyValue(value: string) {
  return value.split('+').map((part) => part.trim()).filter(Boolean).join('+')
}

export function hotkeyFromEvent(e: KeyboardEvent, physical = true) {
  const parts: string[] = []
  if (e.ctrlKey) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  if (e.metaKey) parts.push('Meta')
  const codeKey=physical&&/^(?:Key[A-Z]|Digit[0-9])$/.test(e.code)?e.code.replace(/^Key|^Digit/,''):''
  const key = codeKey || (e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key)
  if (!['Control', 'Alt', 'Shift', 'Meta'].includes(key)) parts.push(key)
  return parts.join('+')
}

export function hasHotkeyConflict(items: MineradioHotkey[], item: MineradioHotkey) {
  const value = normalizeHotkeyValue(item.value)
  return !!value && items.some((other) => other.id !== item.id && normalizeHotkeyValue(other.value) === value)
}

export function loadHotkeys(): MineradioHotkey[] {
  try {
    const raw = JSON.parse(localStorage.getItem('pm.hotkeys') || '[]')
    const byId = new Map(Array.isArray(raw) ? raw.map((item: MineradioHotkey) => [item.id, item]) : [])
    return DEFAULT_MINERADIO_HOTKEYS.map((item) => ({ ...item, value: normalizeHotkeyValue(typeof (byId.get(item.id) as MineradioHotkey | undefined)?.value === 'string' ? (byId.get(item.id) as MineradioHotkey).value : item.value) }))
  } catch {
    return DEFAULT_MINERADIO_HOTKEYS.map((item) => ({ ...item }))
  }
}

export function saveHotkeys(items: MineradioHotkey[]) {
  localStorage.setItem('pm.hotkeys', JSON.stringify(items.map((item) => ({ ...item, value: normalizeHotkeyValue(item.value) }))))
}

export type HotkeyScope = 'local' | 'global'
export interface MineradioHotkeySettings {
  version: 2
  local: Record<string, string>
  global: Record<string, string>
}
export const HOTKEY_SETTINGS_KEY = 'pm.hotkeys.v2'
const extraActions: MineradioHotkey[] = [
  {id:'fullscreen',label:'全屏',value:'F'},
  {id:'desktopLyrics',label:'桌面歌词',value:'Alt+L'}
]
/** Keep the original local defaults for fresh installs, while migrating saved Tauri bindings unchanged. */
export function defaultScopedHotkeys(scope: HotkeyScope): MineradioHotkey[] {
  const global:Record<string,string>={toggle:'Ctrl+Alt+Space',prev:'Ctrl+Alt+ArrowLeft',next:'Ctrl+Alt+ArrowRight',volUp:'Ctrl+Alt+ArrowUp',volDown:'Ctrl+Alt+ArrowDown',fullscreen:'Ctrl+Alt+F',desktopLyrics:'Ctrl+Alt+L'}
  const local:Record<string,string>={prev:'ArrowLeft',next:'ArrowRight',seekBack:'Shift+ArrowLeft',seekForward:'Shift+ArrowRight'}
  return [...DEFAULT_MINERADIO_HOTKEYS,...extraActions].map(item=>({...item,value:scope==='global'?(global[item.id]??''):(local[item.id]??item.value)}))
}
export function scopedHotkeyItems(settings:MineradioHotkeySettings,scope:HotkeyScope):MineradioHotkey[]{
 return defaultScopedHotkeys(scope).map(item=>({...item,value:settings[scope][item.id]??item.value}))
}
export function hotkeyCategory(id:string):'playback'|'volume'|'window'|'lyrics'{
 return id==='desktopLyrics'?'lyrics':id==='fullscreen'||id==='immersiveExit'?'window':id==='volUp'||id==='volDown'?'volume':'playback'
}
function bindingMap(value:unknown):Record<string,string>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid hotkey settings')
 const rows=Object.entries(value)
 if(rows.some(([,binding])=>typeof binding!=='string'))throw Error('Invalid hotkey binding')
 return Object.fromEntries(rows.map(([id,binding])=>[id,normalizeHotkeyValue(binding as string)]))
}
export function defaultHotkeySettings():MineradioHotkeySettings{
 return {version:2,local:Object.fromEntries(defaultScopedHotkeys('local').map(item=>[item.id,item.value])),global:Object.fromEntries(defaultScopedHotkeys('global').map(item=>[item.id,item.value]))}
}
export function loadHotkeySettings():MineradioHotkeySettings{
 const current=localStorage.getItem(HOTKEY_SETTINGS_KEY)
 if(current!==null){
  const value=JSON.parse(current)
  if(value?.version!==2)throw Error('Unsupported hotkey settings version')
  return {...value,local:bindingMap(value.local),global:bindingMap(value.global)}
 }
 const next=defaultHotkeySettings(),legacy=localStorage.getItem('pm.hotkeys')
 const enabledLegacyGlobal=localStorage.getItem('pm.globalHotkeysEnabled')==='true'
 if(legacy!==null||enabledLegacyGlobal){
  const rows=legacy!==null?JSON.parse(legacy):DEFAULT_MINERADIO_HOTKEYS
  if(!Array.isArray(rows)||rows.some(row=>!row||typeof row.id!=='string'||typeof row.value!=='string'))throw Error('Invalid legacy hotkey settings')
  for(const row of rows)next.local[row.id]=normalizeHotkeyValue(row.value)
  // Previously enabled system bindings used the same list. Preserve that user's configured behavior.
  if(enabledLegacyGlobal){next.global=Object.fromEntries(defaultScopedHotkeys('global').map(item=>[item.id,'']));for(const row of rows)next.global[row.id]=normalizeHotkeyValue(row.value)}
 }
 return next
}
export function updateHotkeyScope(settings:MineradioHotkeySettings,scope:HotkeyScope,items:MineradioHotkey[]):MineradioHotkeySettings{
 return {...settings,[scope]:{...settings[scope],...Object.fromEntries(items.map(item=>[item.id,normalizeHotkeyValue(item.value)]))}}
}
export function saveHotkeySettings(settings:MineradioHotkeySettings){
 // One commit for both scopes; retain the legacy key and unknown future action records.
 localStorage.setItem(HOTKEY_SETTINGS_KEY,JSON.stringify(settings))
}
export function hotkeyAccelerator(binding:string):string{
 const names:Record<string,string>={Ctrl:'Control',Meta:'Super',ArrowLeft:'Left',ArrowRight:'Right',ArrowUp:'Up',ArrowDown:'Down'}
 return normalizeHotkeyValue(binding).split('+').map(part=>names[part]??part.replace(/^Key([A-Z])$/,'$1').replace(/^Digit([0-9])$/,'$1')).join('+')
}
