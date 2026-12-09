import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { asAppError, isNative, playerControl, playerState } from '@/platform/native'
import type { PlayerSnapshot } from '@/platform/contracts'
import { sameTimeline, targetsTimeline } from './timelineTarget'

export function usePlayer() {
  const snapshot = shallowRef<PlayerSnapshot | null>(null)
  const error = ref('')
  let stop: (() => void) | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let disposed = false
  let reading = false
  let controlRevision = 0

  function accept(next: PlayerSnapshot) {
    if (disposed) return
    const current = snapshot.value
    const sameQueue = current && next.queueRevision !== undefined && next.queueRevision === current.queueRevision
    if (current && next.sequence <= current.sequence) {
      // A full read may finish after a newer event for the same queue.
      if (sameQueue && current.queue === undefined && next.queue !== undefined) {
        snapshot.value = { ...current, queue: next.queue }
      }
      return
    }
    // A read started before the queue arrived can return another copy of its rows.
    snapshot.value = sameQueue && current.queue !== undefined ? { ...next, queue: current.queue } : next
  }

  async function refresh() {
    if (disposed || reading) return
    reading = true
    const previous = snapshot.value
    const revision = controlRevision
    try {
      accept(await playerState(previous?.queue === undefined ? undefined : previous.queueRevision))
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
    const timeline = targetsTimeline(action)
    const isCurrent = () => {
      const latest = snapshot.value
      return !disposed && revision === controlRevision && latest !== null && (timeline
        ? sameTimeline(current, latest)
        : latest.sessionId === current.sessionId && latest.itemId === current.itemId
          && latest.sourceId === current.sourceId && latest.queueIndex === current.queueIndex)
    }
    try {
      if (timeline) await playerControl(current.sessionId, action, value, trackId, current)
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
