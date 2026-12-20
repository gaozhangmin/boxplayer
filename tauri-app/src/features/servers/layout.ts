import { onBeforeUnmount, ref, watch } from 'vue'
import {
  isBrowsePreferenceStorageKey,
  readScopeLayout,
  writeScopeLayout,
  type BrowseLayout,
} from '../library/browsePreferences'

export const browseModeKey = 'MediaLibrary_BrowseMode'
export const browseModeEvent = 'boxplayer:browse-mode-changed'

export function useServerBrowseMode(scopeGetter: () => string = () => 'server:default') {
  const layout = ref<BrowseLayout>(readScopeLayout(scopeGetter()))
  function sync() {
    layout.value = readScopeLayout(scopeGetter())
  }
  function storage(event: StorageEvent) {
    if (isBrowsePreferenceStorageKey(event.key)) sync()
  }
  function setLayout(value: BrowseLayout) {
    layout.value = value
    writeScopeLayout(scopeGetter(), value)
  }
  watch(scopeGetter, sync, { immediate: true })
  window.addEventListener('boxplayer:general-preferences', sync)
  window.addEventListener('storage', storage)
  onBeforeUnmount(() => {
    window.removeEventListener('boxplayer:general-preferences', sync)
    window.removeEventListener('storage', storage)
  })
  return { layout, setLayout }
}
