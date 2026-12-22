import { reactive } from 'vue'

export interface ResourceModulePrefs {
  localFiles: boolean
  mediaLibrary: boolean
  privateSpace: boolean
  photoVideos: boolean
  networkLinks: boolean
  iptv: boolean
  recordsGeneral: boolean
  recordsWatched: boolean
  recordsFavorites: boolean
}

const STORAGE_KEY = 'boxplayer.resourceModules.v1'
export const RESOURCE_MODULE_PREFS_EVENT = 'boxplayer:resource-modules-changed'

const defaults: ResourceModulePrefs = {
  localFiles: true,
  mediaLibrary: true,
  privateSpace: true,
  photoVideos: true,
  networkLinks: true,
  iptv: true,
  recordsGeneral: true,
  recordsWatched: true,
  recordsFavorites: true,
}

function readStored(): ResourceModulePrefs {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...defaults }
    const parsed = JSON.parse(raw) as Partial<ResourceModulePrefs>
    const next: ResourceModulePrefs = {
      localFiles: typeof parsed.localFiles === 'boolean' ? parsed.localFiles : defaults.localFiles,
      mediaLibrary: typeof parsed.mediaLibrary === 'boolean' ? parsed.mediaLibrary : defaults.mediaLibrary,
      privateSpace: typeof parsed.privateSpace === 'boolean' ? parsed.privateSpace : defaults.privateSpace,
      photoVideos: typeof parsed.photoVideos === 'boolean' ? parsed.photoVideos : defaults.photoVideos,
      networkLinks: typeof parsed.networkLinks === 'boolean' ? parsed.networkLinks : defaults.networkLinks,
      iptv: typeof parsed.iptv === 'boolean' ? parsed.iptv : defaults.iptv,
      recordsGeneral: typeof parsed.recordsGeneral === 'boolean' ? parsed.recordsGeneral : defaults.recordsGeneral,
      recordsWatched: typeof parsed.recordsWatched === 'boolean' ? parsed.recordsWatched : defaults.recordsWatched,
      recordsFavorites: typeof parsed.recordsFavorites === 'boolean' ? parsed.recordsFavorites : defaults.recordsFavorites,
    }
    if (!next.recordsGeneral && !next.recordsWatched && !next.recordsFavorites) {
      next.recordsGeneral = true
    }
    return next
  } catch {
    return { ...defaults }
  }
}

export const resourceModulePrefs = reactive<ResourceModulePrefs>(readStored())

export function refreshResourceModulePrefs() {
  Object.assign(resourceModulePrefs, readStored())
}

export function setResourceModulePref(key: keyof ResourceModulePrefs, value: boolean): boolean {
  if (!value && (key === 'recordsGeneral' || key === 'recordsWatched' || key === 'recordsFavorites')) {
    const activeCount = [
      resourceModulePrefs.recordsGeneral,
      resourceModulePrefs.recordsWatched,
      resourceModulePrefs.recordsFavorites,
    ].filter(Boolean).length
    if (activeCount <= 1 && resourceModulePrefs[key]) return false
  }
  resourceModulePrefs[key] = value
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...resourceModulePrefs }))
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(RESOURCE_MODULE_PREFS_EVENT))
    }
  } catch {
    // ignore storage quota errors in restricted webviews
  }
  return true
}

export function onResourceModulePrefsChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const handler = () => {
    refreshResourceModulePrefs()
    listener()
  }
  const storageHandler = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) handler()
  }
  window.addEventListener(RESOURCE_MODULE_PREFS_EVENT, handler)
  window.addEventListener('storage', storageHandler)
  return () => {
    window.removeEventListener(RESOURCE_MODULE_PREFS_EVENT, handler)
    window.removeEventListener('storage', storageHandler)
  }
}
