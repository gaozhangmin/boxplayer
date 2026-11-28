import { reactive, readonly, ref } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import { emit, listen } from '@tauri-apps/api/event'

export const DANMAKU_FILTER_KEY = 'tauri.danmakuFilter'
export const DANMAKU_PREFERENCES_KEY = 'tauri.danmakuPreferences'
export const DANMAKU_PREFERENCES_EVENT = 'boxplayer:danmaku-preferences'
export interface DanmakuPreferences {
  enabled: boolean
  /** Empty means the existing player font/CSS, not a new platform font default. */
  font: string
  topToRolling: boolean
  bottomToRolling: boolean
  filter: string
}
const defaults: DanmakuPreferences = { enabled: true, font: '', topToRolling: false, bottomToRolling: false, filter: '' }
const state = reactive({ ...defaults })
const error = ref('')
export const danmakuPreferences = readonly(state)
export const danmakuPreferencesError = readonly(error)
let initializing: Promise<void> | undefined
let storageListening = false
let nativeListening = false
let saves: Promise<unknown> = Promise.resolve()

type Change = { key: keyof DanmakuPreferences; value: string | boolean }
function failure(cause: unknown, prefix = '弹幕设置保存失败'): Error {
  const detail = cause instanceof Error ? cause.message : String(cause)
  error.value = `${prefix}：${detail}`
  return new Error(error.value)
}
function storage(): Storage {
  if (!globalThis.localStorage) throw new Error('本地存储不可用')
  return globalThis.localStorage
}
function validate(key: keyof DanmakuPreferences, value: unknown): string | boolean {
  if (key === 'filter') {
    if (typeof value !== 'string') throw new Error('屏蔽词必须为文本')
    return value.slice(0, 1024) // Keep the existing key, delimiter and size contract.
  }
  if (key === 'font') {
    if (typeof value !== 'string' || value.length > 128 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('字体名称无效（最多128字符）')
    return value.trim()
  }
  if (!['enabled', 'topToRolling', 'bottomToRolling'].includes(key) || typeof value !== 'boolean') throw new Error('弹幕选项无效')
  return value
}
function readStored(): DanmakuPreferences {
  const target = storage()
  const raw = target.getItem(DANMAKU_PREFERENCES_KEY)
  const next = { ...defaults }
  if (raw !== null) {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('弹幕设置格式无效，未覆盖原数据')
    for (const key of ['enabled', 'font', 'topToRolling', 'bottomToRolling'] as const) {
      if (key in parsed) Object.assign(next, { [key]: validate(key, (parsed as Record<string, unknown>)[key]) })
    }
  }
  next.filter = target.getItem(DANMAKU_FILTER_KEY)?.slice(0, 1024) || ''
  return next
}
function refreshStored(): void { Object.assign(state, readStored()) }
/** Persist before publishing: failures keep the last saved reactive value. One key per write. */
function persist(change: Change): void {
  const value = validate(change.key, change.value)
  const target = storage()
  if (change.key === 'filter') target.setItem(DANMAKU_FILTER_KEY, String(value))
  else {
    const raw = target.getItem(DANMAKU_PREFERENCES_KEY)
    const parsed = raw === null ? {} : JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('弹幕设置格式无效，未覆盖原数据')
    target.setItem(DANMAKU_PREFERENCES_KEY, JSON.stringify({ ...parsed, [change.key]: value }))
  }
  Object.assign(state, { [change.key]: value })
}
function storageChanged(event: StorageEvent): void {
  if (event.key !== null && event.key !== DANMAKU_FILTER_KEY && event.key !== DANMAKU_PREFERENCES_KEY) return
  try { refreshStored(); error.value = '' } catch (cause) { failure(cause, '弹幕设置同步失败') }
}
/** Singleton listeners belong to the WebView, not to a particular player session/component. */
export function initializeDanmakuPreferences(): Promise<void> {
  if (!initializing) {
    initializing = (async () => {
      try {
        if (!storageListening && typeof window !== 'undefined') {
          window.addEventListener('storage', storageChanged)
          storageListening = true
        }
        refreshStored()
        if (isTauri() && !nativeListening) {
          await listen(DANMAKU_PREFERENCES_EVENT, () => {
            try {
              // Same-origin WebViews share storage. Notifications may arrive out of order:
              // reread authoritative storage, never write a delayed event's old payload back.
              refreshStored()
              error.value = ''
            } catch (cause) { failure(cause, '弹幕设置跨窗口同步失败') }
          })
          nativeListening = true
        }
        error.value = ''
      } catch (cause) { throw failure(cause, '弹幕设置加载失败') }
    })().catch(cause => { initializing = undefined; throw cause })
  }
  return initializing
}
export async function reloadDanmakuPreferences(): Promise<void> {
  await initializeDanmakuPreferences()
  try { refreshStored(); error.value = '' }
  catch (cause) { throw failure(cause, '弹幕设置加载失败') }
}
async function broadcast(): Promise<void> {
  if (isTauri()) {
    try { await emit(DANMAKU_PREFERENCES_EVENT) }
    catch (cause) { throw failure(cause, '弹幕设置已保存，但跨窗口同步失败') }
  }
}
export function setDanmakuPreference<K extends keyof DanmakuPreferences>(key: K, value: DanmakuPreferences[K]): Promise<void> {
  const work = saves.then(async () => {
    await initializeDanmakuPreferences()
    try { persist({ key, value }); error.value = '' }
    catch (cause) { throw failure(cause) }
    await broadcast()
  })
  saves = work.catch(() => {}) // Keep subsequent saves usable; callers still receive the rejection.
  return work
}
/** Compatibility for existing callers; new UI uses the async setter for delivery acknowledgement. */
export function readDanmakuFilter(): string {
  try { state.filter = storage().getItem(DANMAKU_FILTER_KEY)?.slice(0, 1024) || '' }
  catch (cause) { failure(cause, '弹幕屏蔽词读取失败') }
  return state.filter
}
export function writeDanmakuFilter(value: string): string {
  try { persist({ key: 'filter', value }); error.value = '' }
  catch (cause) { throw failure(cause) }
  void broadcast().catch(() => { /* broadcast already exposes the error to both UIs. */ })
  return state.filter
}
