import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { asAppError, isNative, playerControl, playerState } from '@/platform/native'
import type { PlayerSnapshot } from '@/platform/contracts'
import { sameTimeline, targetsTimeline } from './timelineTarget'

export type QueueAction = 'queue' | 'next' | 'previous'

function queueOwner(state: PlayerSnapshot | null) {
  if (state?.sessionId && state.state !== 'idle') return state.queueRevision || state.sessionId
}

function readSnapshot(previous: PlayerSnapshot | null) {
  return playerState(previous?.queue === undefined ? undefined : previous.queueRevision)
}

export function usePlayer() {
  const snapshot = shallowRef<PlayerSnapshot | null>(null)
  const error = ref('')
  let stop: (() => void) | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let disposed = false
  let reading = false
  let controlRevision = 0
  let queueCommands = Promise.resolve()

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
    if (queueOwner(next) !== queueOwner(current)) queueCommands = Promise.resolve()
    // A read started before the queue arrived can return another copy of its rows.
    snapshot.value = sameQueue && current.queue !== undefined ? { ...next, queue: current.queue } : next
  }

  async function refresh() {
    if (disposed || reading) return
    reading = true
    const previous = snapshot.value
    const revision = controlRevision
    try {
      accept(await readSnapshot(previous))
    } catch (cause) {
      if (!disposed && snapshot.value === previous && revision === controlRevision) {
        error.value = asAppError(cause).message
      }
    } finally {
      reading = false
    }
  }

  function navigateQueue(action: QueueAction, value?: number, origin = snapshot.value) {
    const owner = queueOwner(origin)
    if (disposed || !owner || owner !== queueOwner(snapshot.value)) return
    const revision = ++controlRevision
    queueCommands = queueCommands.then(async () => {
      let current = snapshot.value
      while (!disposed && current && queueOwner(current) === owner) {
        try {
          await playerControl(current.sessionId, action, value, undefined)
          if (!disposed && queueOwner(snapshot.value) === owner && revision === controlRevision) {
            error.value = ''
            void refresh()
          }
          return
        } catch (cause) {
          const failure = asAppError(cause)
          if (disposed || queueOwner(snapshot.value) !== owner) return
          if (failure.code === 'SESSION_STALE' && current.queueRevision) {
            // Native rejected this command before applying it. The new episode's
            // event may still be in transit, so read state after the rejection.
            if (snapshot.value?.sessionId === current.sessionId) {
              try {
                accept(await readSnapshot(current))
              } catch {
                // Keep the original command error when state is unavailable.
              }
            }
            const latest = snapshot.value
            if (latest && latest.sessionId !== current.sessionId) {
              current = latest
              continue
            }
          }
          if (!disposed && queueOwner(snapshot.value) === owner && snapshot.value?.sessionId === current.sessionId
            && revision === controlRevision) {
            error.value = failure.message
          }
          return
        }
      }
    })
  }

  async function control(action: string, value?: number, trackId?: number, failurePrefix = '') {
    const current = snapshot.value
    if (disposed || !current?.sessionId) return false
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
      if (!isCurrent()) return false
      error.value = ''
      await refresh()
      return isCurrent()
    } catch (cause) {
      if (isCurrent()) error.value = failurePrefix + asAppError(cause).message
      return false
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
  return { snapshot, error, control, navigateQueue }
}
