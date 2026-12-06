import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { asAppError, isNative, playerControl, playerState } from '@/platform/native'
import type { PlayerSnapshot } from '@/platform/contracts'

export function usePlayer() {
  const snapshot = shallowRef<PlayerSnapshot | null>(null)
  const error = ref('')
  let stop: (() => void) | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let disposed = false
  let reading = false
  let controlRevision = 0

  function accept(next: PlayerSnapshot) {
    if (!disposed && (!snapshot.value || next.sequence > snapshot.value.sequence)) snapshot.value = next
  }

  async function refresh() {
    if (disposed || reading) return
    reading = true
    const previous = snapshot.value
    const revision = controlRevision
    try {
      accept(await playerState())
    } catch (cause) {
      if (!disposed && snapshot.value === previous && revision === controlRevision) {
        error.value = asAppError(cause).message
      }
    } finally {
      reading = false
    }
  }

  async function control(action: string, value?: number, trackId?: number) {
    const current = snapshot.value
    if (disposed || !current?.sessionId) return
    const revision = ++controlRevision
    const isCurrent = () => !disposed && revision === controlRevision
      && snapshot.value?.sessionId === current.sessionId && snapshot.value.itemId === current.itemId
      && snapshot.value.sourceId === current.sourceId && snapshot.value.queueIndex === current.queueIndex
    try {
      const seek = action === 'seek' || action === 'seekForward' || action === 'seekBackward'
      if (seek) await playerControl(current.sessionId, action, value, trackId, current)
      else await playerControl(current.sessionId, action, value, trackId)
      if (!isCurrent()) return
      error.value = ''
      await refresh()
    } catch (cause) {
      if (isCurrent()) error.value = asAppError(cause).message
    }
  }

  onMounted(async () => {
    if (!isNative()) return
    try {
      const unlisten = await listen<PlayerSnapshot>('player:state', event => accept(event.payload))
      if (disposed) {
        unlisten()
        return
      }
      stop = unlisten
    } catch (cause) {
      if (disposed) return
      error.value = asAppError(cause).message
    }
    timer = setInterval(() => void refresh(), 1000)
    await refresh()
  })

  onUnmounted(() => {
    disposed = true
    stop?.()
    if (timer) clearInterval(timer)
  })
  return { snapshot, error, control }
}
