import { reactive } from 'vue'

export interface ResourceModulePrefs {
  searchTab: boolean
  localFiles: boolean
  mediaLibrary: boolean
  privateSpace: boolean
  photoVideos: boolean
  networkLinks: boolean
  iptv: boolean
  videoNotes: boolean
}

const STORAGE_KEY = 'boxplayer.resourceModules.v1'
export const RESOURCE_MODULE_PREFS_EVENT = 'boxplayer:resource-modules-changed'
export const LIBRARY_OPEN_MODULE_EVENT = 'boxplayer:library-open-module'
const PENDING_MODULE_KEY = 'boxplayer.resourceModules.pending'

export type LibraryModuleTarget = 'local' | 'media' | 'private' | 'photos' | 'network' | 'iptv' | 'video-notes'

export function requestLibraryModule(target: LibraryModuleTarget) {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(PENDING_MODULE_KEY, target)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(LIBRARY_OPEN_MODULE_EVENT, { detail: target }))
    }
  } catch {
    // ignore restricted webview storage
  }
}

export function consumePendingLibraryModule(): LibraryModuleTarget | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    const value = sessionStorage.getItem(PENDING_MODULE_KEY) as LibraryModuleTarget | null
    if (value) sessionStorage.removeItem(PENDING_MODULE_KEY)
    return value
  } catch {
    return null
  }
}

const defaults: ResourceModulePrefs = {
  searchTab: true,
  localFiles: true,
  mediaLibrary: true,
  privateSpace: true,
  photoVideos: true,
  networkLinks: true,
  iptv: true,
  videoNotes: true,
}

function readStored(): ResourceModulePrefs {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...defaults }
    const parsed = JSON.parse(raw) as Partial<ResourceModulePrefs>
    return {
      searchTab: typeof parsed.searchTab === 'boolean' ? parsed.searchTab : defaults.searchTab,
      localFiles: typeof parsed.localFiles === 'boolean' ? parsed.localFiles : defaults.localFiles,
      mediaLibrary: typeof parsed.mediaLibrary === 'boolean' ? parsed.mediaLibrary : defaults.mediaLibrary,
      privateSpace: typeof parsed.privateSpace === 'boolean' ? parsed.privateSpace : defaults.privateSpace,
      photoVideos: typeof parsed.photoVideos === 'boolean' ? parsed.photoVideos : defaults.photoVideos,
      networkLinks: typeof parsed.networkLinks === 'boolean' ? parsed.networkLinks : defaults.networkLinks,
      iptv: typeof parsed.iptv === 'boolean' ? parsed.iptv : defaults.iptv,
      videoNotes: typeof parsed.videoNotes === 'boolean' ? parsed.videoNotes : defaults.videoNotes,
    }
  } catch {
    return { ...defaults }
  }
}

export const resourceModulePrefs = reactive<ResourceModulePrefs>(readStored())

export function refreshResourceModulePrefs() {
  Object.assign(resourceModulePrefs, readStored())
}

export function setResourceModulePref(key: keyof ResourceModulePrefs, value: boolean): boolean {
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
