import { reactive, shallowRef } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import { emit, listen } from '@tauri-apps/api/event'

export const PLAYER_SHORTCUTS_EVENT = 'player:shortcuts-changed'

export const defaultPlayerShortcuts = {
  // Playback (matches macOS MacShortcutSection.playback + Tauri media info)
  pause: 'Space',
  stop: '',
  nextVideo: 'Shift+ArrowRight',
  previousVideo: 'Shift+ArrowLeft',
  seekForward: 'ArrowRight',
  seekBackward: 'ArrowLeft',
  nextChapter: 'Meta+ArrowRight',
  previousChapter: 'Meta+ArrowLeft',
  info: 'KeyI',
  advancedOptions: 'Meta+KeyS',
  // Video (matches macOS MacShortcutSection.video)
  fullscreen: 'KeyF',
  pictureInPicture: 'Ctrl+Meta+KeyP',
  alwaysOnTop: 'Ctrl+Meta+KeyT',
  speedUp: 'Shift+BracketRight',
  speedDown: 'Shift+BracketLeft',
  normalSpeed: 'Shift+Meta+BracketLeft',
  // Audio (matches macOS MacShortcutSection.audio)
  volumeUp: 'ArrowUp',
  volumeDown: 'ArrowDown',
  mute: 'Shift+Meta+ArrowDown',
  cycleAudioTrack: 'Ctrl+Meta+KeyA',
  // Subtitle (matches macOS MacShortcutSection.subtitle)
  cycleSubtitle: 'Ctrl+Meta+KeyS',
  toggleSubtitle: 'Ctrl+Meta+KeyG',
} as const

export type PlayerShortcutAction = keyof typeof defaultPlayerShortcuts
export const playerShortcutActions = Object.keys(defaultPlayerShortcuts) as PlayerShortcutAction[]

export interface PlayerShortcutSection {
  id: 'playback' | 'video' | 'audio' | 'subtitle'
  zh: string
  en: string
  actions: readonly PlayerShortcutAction[]
}

export const playerShortcutSections: readonly PlayerShortcutSection[] = [
  {
    id: 'playback',
    zh: '播放设置',
    en: 'Playback',
    actions: [
      'pause',
      'stop',
      'nextVideo',
      'previousVideo',
      'seekForward',
      'seekBackward',
      'nextChapter',
      'previousChapter',
      'info',
      'advancedOptions',
    ],
  },
  {
    id: 'video',
    zh: '视频',
    en: 'Video',
    actions: ['fullscreen', 'pictureInPicture', 'alwaysOnTop', 'speedUp', 'speedDown', 'normalSpeed'],
  },
  {
    id: 'audio',
    zh: '音频',
    en: 'Audio',
    actions: ['volumeUp', 'volumeDown', 'mute', 'cycleAudioTrack'],
  },
  {
    id: 'subtitle',
    zh: '字幕',
    en: 'Subtitles',
    actions: ['cycleSubtitle', 'toggleSubtitle'],
  },
]

export const playerShortcuts = reactive<Record<PlayerShortcutAction, string>>({ ...defaultPlayerShortcuts })
const storageKey = 'tauri.playerShortcuts'
const validCombo = /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?(?:Key[A-Z]|Digit[0-9]|Arrow(?:Right|Left|Up|Down)|Space|Enter|Backspace|Delete|Home|End|PageUp|PageDown|F(?:[1-9]|1[0-9]|2[0-4])|BracketLeft|BracketRight|Comma|Period|Slash|Semicolon|Quote|Backquote|Minus|Equal)$/

function isValidStoredCombo(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || validCombo.test(value))
}

function hasDuplicateBinding(map: Record<PlayerShortcutAction, string>): boolean {
  const seen = new Set<string>()
  for (const action of playerShortcutActions) {
    const combo = map[action]
    if (!combo) continue
    if (seen.has(combo)) return true
    seen.add(combo)
  }
  return false
}

function parseStored(raw: string | null, strict = false) {
  const next: Record<PlayerShortcutAction, string> = { ...defaultPlayerShortcuts }
  const stored = raw === null ? null : JSON.parse(raw)
  if (stored !== null && (typeof stored !== 'object' || Array.isArray(stored))) {
    throw new Error('快捷键设置格式无效，请先检查原数据')
  }
  if (stored && typeof stored === 'object') {
    for (const action of playerShortcutActions) {
      if (isValidStoredCombo(stored[action])) next[action] = stored[action]
      else if (strict && action in stored) throw new Error('已保存的快捷键无效，未覆盖原数据')
    }
    // Invalid or conflicting external data cannot shadow another action.
    if (hasDuplicateBinding(next)) {
      if (strict) throw new Error('已保存的快捷键存在冲突，未覆盖原数据')
      Object.assign(next, defaultPlayerShortcuts)
    }
  }
  return next
}

function readStored(strict = false) {
  return parseStored(localStorage.getItem(storageKey), strict)
}

function load() {
  try { Object.assign(playerShortcuts, readStored()) }
  catch { /* Read-only fallback; never overwrite unreadable storage or current mappings. */ }
}

function broadcastShortcutsChanged() {
  if (typeof window !== 'undefined' && isTauri()) {
    void emit(PLAYER_SHORTCUTS_EVENT).catch(() => {})
  }
}

if (typeof window !== 'undefined') {
  load()
  window.addEventListener('storage', event => { if (event.key === storageKey || event.key === null) load() })
  if (isTauri()) {
    void listen(PLAYER_SHORTCUTS_EVENT, () => load()).catch(() => {})
  }
}

export function shortcutCombo(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string | undefined {
  const combo = `${event.ctrlKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.metaKey ? 'Meta+' : ''}${event.code}`
  return validCombo.test(combo) ? combo : undefined
}

export function resolvePlayerShortcut(event: KeyboardEvent): PlayerShortcutAction | undefined {
  if (event.isComposing || event.defaultPrevented) return
  const combo = shortcutCombo(event)
  if (!combo) return
  return playerShortcutActions.find(action => playerShortcuts[action] === combo)
}

export function setPlayerShortcut(action: PlayerShortcutAction, combo: string) {
  if (combo !== '' && !validCombo.test(combo)) throw new Error('请选择有效的快捷键')
  // Re-read before writing to preserve edits from another settings window.
  const stored = readStored(true)
  if (combo !== '' && playerShortcutActions.some(other => other !== action && stored[other] === combo)) {
    throw new Error('此快捷键已被其他操作使用')
  }
  const next = { ...stored, [action]: combo }
  localStorage.setItem(storageKey, JSON.stringify(next))
  Object.assign(playerShortcuts, next)
  broadcastShortcutsChanged()
}

type ShortcutMap = Record<PlayerShortcutAction, string>
type ResetEntry = { action: PlayerShortcutAction; before: string; after: string }
export type ShortcutReset = { entries: readonly ResetEntry[]; origin?: PlayerShortcutAction }
// Per settings window, not global across windows or persisted. Survives switching panels.
export const pendingShortcutReset = shallowRef<ShortcutReset>()

export class ShortcutUndoConflict extends Error {
  constructor(readonly action: PlayerShortcutAction) { super('快捷键已更改，未覆盖新的设置') }
}

function publishMap(next: ShortcutMap, clear = false) {
  // Storage is synchronous: leave both reactive state and the Undo receipt intact on failure.
  if (clear) localStorage.removeItem(storageKey)
  else localStorage.setItem(storageKey, JSON.stringify(next))
  Object.assign(playerShortcuts, next)
  broadcastShortcutsChanged()
}

export function resetPlayerShortcuts(action?: PlayerShortcutAction): 'changed' | 'unchanged' | 'repaired' {
  // An unreadable storage backend is not permission to discard the user's assignments.
  const raw = localStorage.getItem(storageKey)
  let previous: ShortcutMap
  try { previous = parseStored(raw, true) }
  catch (error) {
    if (action) throw error
    // Preserve explicit Reset All as a way out of corrupt/duplicate stored mappings.
    // Do not advertise Undo for data that cannot be safely applied.
    publishMap({ ...defaultPlayerShortcuts }, true)
    pendingShortcutReset.value = undefined
    return 'repaired'
  }
  const entries = (action ? [action] : playerShortcutActions)
    .filter(id => previous[id] !== defaultPlayerShortcuts[id])
    .map(id => ({ action: id, before: previous[id], after: defaultPlayerShortcuts[id] }))
  if (!entries.length) return 'unchanged'
  const next = { ...previous }
  for (const entry of entries) next[entry.action] = entry.after
  if (hasDuplicateBinding(next)) throw new Error('此快捷键已被其他操作使用')
  publishMap(next, !action)
  pendingShortcutReset.value = { entries, origin: action }
  return 'changed'
}

export function undoPlayerShortcutReset() {
  const receipt = pendingShortcutReset.value
  if (!receipt) return
  // Re-read on the click, not just on a delivered storage/IPC event. Preserve unrelated edits;
  // abort the entire batch if an affected binding or a previous combination was reassigned.
  const current = readStored(true)
  const next = { ...current }
  for (const entry of receipt.entries) {
    if (current[entry.action] !== entry.after && current[entry.action] !== entry.before)
      throw new ShortcutUndoConflict(entry.action)
    next[entry.action] = entry.before
  }
  if (hasDuplicateBinding(next)) {
    const conflict = receipt.entries.find(entry => entry.before !== '' &&
      playerShortcutActions.some(other => other !== entry.action && next[other] === entry.before))!
    throw new ShortcutUndoConflict(conflict.action)
  }
  if (receipt.entries.some(entry => current[entry.action] !== entry.before)) publishMap(next)
  else Object.assign(playerShortcuts, current)
  pendingShortcutReset.value = undefined
  return receipt
}

export function formatShortcut(combo: string) {
  if (!combo) return '—'
  return combo
    .replace('Ctrl+', '⌃ ')
    .replace('Alt+', '⌥ ')
    .replace('Shift+', '⇧ ')
    .replace('Meta+', '⌘ ')
    .replace('ArrowRight', '→')
    .replace('ArrowLeft', '←')
    .replace('ArrowUp', '↑')
    .replace('ArrowDown', '↓')
    .replace('BracketLeft', '[')
    .replace('BracketRight', ']')
    .replace('Minus', '-')
    .replace('Equal', '=')
    .replace('Comma', ',')
    .replace('Period', '.')
    .replace('Slash', '/')
    .replace('Semicolon', ';')
    .replace('Quote', "'")
    .replace('Backquote', '`')
    .replace('Space', 'Space')
    .replace(/Key([A-Z])/, '$1')
    .replace(/Digit([0-9])/, '$1')
}
