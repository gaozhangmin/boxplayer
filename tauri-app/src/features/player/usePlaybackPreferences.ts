import { computed, onBeforeUnmount, watch, type Ref } from 'vue'
import { defaultPlaybackPreferences, type PlaybackPreferences } from '@/platform/contracts'
import { asAppError, nativeCall, playerControl } from '@/platform/native'
import { useSettingsStore } from '@/stores/settings'

const runtimeKeys = ['subtitleFont', 'subtitleSize', 'subtitleColor', 'subtitlePosition', 'audioDelay', 'subtitleDelay'] as const
export type RuntimePlaybackPreference = typeof runtimeKeys[number]
const subtitleProperties = { subtitleFont: 'sub-font', subtitleSize: 'sub-font-size', subtitleColor: 'sub-color', subtitlePosition: 'sub-pos' } as const

/** Native applies defaults at file boundaries. Only changed global defaults are
 * applied live here; polling and unrelated revisions must preserve session edits. */
export function usePlaybackPreferences(input: {
  sessionId: Readonly<Ref<string | undefined>>
  itemId: Readonly<Ref<string | undefined>>
  loaded: Readonly<Ref<boolean>>
  hydrate: (preferences: PlaybackPreferences, preserve: ReadonlySet<RuntimePlaybackPreference>) => void
  applied: (key: RuntimePlaybackPreference, value: string | number) => void
  failed: (message: string) => void
}) {
  const settings = useSettingsStore()
  const preferences = computed(() => ({ ...defaultPlaybackPreferences(), ...settings.value.playbackPreferences }))
  let applied: Partial<PlaybackPreferences> = {}
  let session: string | undefined
  let item: string | undefined
  let ready = false
  const edited = new Set<RuntimePlaybackPreference>()
  let generation = 0
  let disposed = false
  let queue = Promise.resolve()
  watch([preferences, input.sessionId, input.itemId, input.loaded, () => settings.ready], ([next, nextSession, nextItem, loaded, nextReady]) => {
    const token = ++generation
    const initialRead = nextReady && !ready
    ready = nextReady
    if (nextSession !== session || nextItem !== item) {
      session = nextSession
      item = nextItem
      // load() may have captured older defaults before an asynchronous gateway.
      // Nothing is acknowledged for this file until we push live fields when loaded.
      applied = {}
      edited.clear()
      input.hydrate(next, edited)
    } else if (initialRead) {
      // Preserve successful local edits made before the initial settings read.
      input.hydrate(next, edited)
    }
    if (!session || !settings.ready || !loaded) return
    const currentSession = session
    const currentItem = item
    queue = queue.then(async () => {
      for (const key of runtimeKeys) {
        if (disposed || token !== generation || !input.loaded.value || currentSession !== input.sessionId.value || currentItem !== input.itemId.value) return
        if (applied[key] === next[key]) continue
        if (applied[key] === undefined && edited.has(key)) { applied = { ...applied, [key]: next[key] }; continue }
        try {
          if (key === 'audioDelay' || key === 'subtitleDelay') {
            await playerControl(currentSession, key === 'audioDelay' ? 'audioDelay' : 'subDelay', next[key])
          } else {
            await nativeCall('player_subtitle_appearance', { sessionId: currentSession, key: subtitleProperties[key], value: String(next[key]) })
          }
          if (disposed || currentSession !== input.sessionId.value || currentItem !== input.itemId.value) return
          // Record commands already sent even if a newer revision arrived in flight.
          applied = { ...applied, [key]: next[key] }
          if (preferences.value[key] === next[key]) { edited.delete(key); input.applied(key, next[key]) }
        } catch (cause) {
          if (!disposed && token === generation && currentSession === input.sessionId.value && currentItem === input.itemId.value) input.failed(asAppError(cause).message)
          return
        }
      }
    })
  }, { immediate: true })
  onBeforeUnmount(() => { disposed = true; generation++ })
  return { preferences, markEdited: (key: RuntimePlaybackPreference) => edited.add(key) }
}
