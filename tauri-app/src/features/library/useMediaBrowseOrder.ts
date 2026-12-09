import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { sortMediaBrowseItems, type MediaBrowseSort, type MediaBrowseSortValues } from './mediaBrowseSort'
import type { MediaBrowseOrderMessage } from './mediaBrowseOrder.worker'

interface BrowseOrderRequest<T> {
  items: readonly T[]
  sort: MediaBrowseSort
  descending?: boolean
  preserve: boolean
}

const workerThreshold = 4_000

export function useMediaBrowseOrder<T>(
  request: () => BrowseOrderRequest<T>,
  keys: (item: T, sort: MediaBrowseSort) => MediaBrowseSortValues,
) {
  const input = computed(request)
  const ready = shallowRef<{ request: BrowseOrderRequest<T>; items: T[] }>()
  const workerFailed = shallowRef(false)
  const background = computed(() => !input.value.preserve && input.value.items.length >= workerThreshold
    && !workerFailed.value && typeof Worker === 'function')

  let worker: Worker | undefined
  let inFlight = false

  function disposeWorker() {
    inFlight = false
    if (!worker) return
    worker.onmessage = null
    worker.onerror = null
    worker.onmessageerror = null
    worker.terminate()
    worker = undefined
  }

  onScopeDispose(disposeWorker)

  watch([input, background], ([current, useWorker], _, onCleanup) => {
    if (!useWorker) {
      disposeWorker()
      ready.value = undefined
      return
    }
    let active = true
    onCleanup(() => {
      active = false
      // Preempt a running sort immediately; keep an idle worker warm for the next sort toggle.
      if (inFlight) disposeWorker()
    })
    function fail() {
      if (!active || input.value !== current) return
      disposeWorker()
      workerFailed.value = true
    }
    try {
      if (!worker) {
        worker = new Worker(new URL('./mediaBrowseOrder.worker.ts', import.meta.url), { type: 'module' })
      }
      worker.onerror = fail
      worker.onmessageerror = fail
      worker.onmessage = ({ data }: MessageEvent<Uint32Array>) => {
        if (!active || input.value !== current) return
        inFlight = false
        ready.value = { request: current, items: Array.from(data, index => current.items[index]!) }
      }
      const message: MediaBrowseOrderMessage = {
        keys: current.items.map(item => keys(item, current.sort)), sort: current.sort, descending: current.descending,
      }
      inFlight = true
      worker.postMessage(message)
    } catch {
      fail()
    }
  }, { immediate: true })

  const sorted = computed(() => {
    const current = input.value
    if (current.preserve) return current.items
    if (!background.value) return sortMediaBrowseItems(current.items, item => keys(item, current.sort), current.sort, current.descending)
    // A sort toggle can retain the previous ordering while its replacement runs.
    return ready.value?.request.items === current.items ? ready.value.items : undefined
  })

  return sorted
}
