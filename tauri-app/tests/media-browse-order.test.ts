import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { useMediaBrowseOrder } from '@/features/library/useMediaBrowseOrder'
import type { MediaBrowseOrderMessage } from '@/features/library/mediaBrowseOrder.worker'

class BrowseWorker {
  static instances: BrowseWorker[] = []
  message?: MediaBrowseOrderMessage
  onmessage?: (event: { data: Uint32Array }) => void
  onerror?: () => void
  terminate = vi.fn()

  constructor() { BrowseWorker.instances.push(this) }

  postMessage(message: MediaBrowseOrderMessage) { this.message = message }

  complete() {
    this.onmessage?.({ data: Uint32Array.from(this.message!.keys, (_, index) => index).reverse() })
  }
}

afterEach(() => {
  BrowseWorker.instances = []
  vi.unstubAllGlobals()
})

it('sorts only keys in a worker and rejects results from a replaced list', async () => {
  vi.stubGlobal('Worker', BrowseWorker)
  const scope = effectScope()
  const makeItems = (prefix: string) => Array.from({ length: 4_000 }, (_, index) => ({
    title: prefix + index,
    payload: { source: 'library' },
  }))
  const first = makeItems('first')
  const second = makeItems('second')
  const items = shallowRef(first)
  const sorted = scope.run(() => useMediaBrowseOrder(
    () => ({ items: items.value, sort: 'title', preserve: false }),
    ({ title }) => ({ title }),
  ))!
  try {
    const original = BrowseWorker.instances[0]!
    expect(original.message?.keys[0]).toEqual({ title: 'first0' })
    expect(sorted.value).toBeUndefined()
    items.value = second
    await nextTick()
    expect(original.terminate).toHaveBeenCalledOnce()
    original.complete()
    expect(sorted.value).toBeUndefined()
    const current = BrowseWorker.instances[1]!
    current.complete()
    expect(sorted.value?.[0]).toBe(second[3_999])
  } finally {
    scope.stop()
  }
})

it('falls back to the shared ordering when the worker fails', async () => {
  vi.stubGlobal('Worker', BrowseWorker)
  const items = Array.from({ length: 4_000 }, (_, index) => ({ title: 'Title ' + (4_000 - index) }))
  const scope = effectScope()
  try {
    const sorted = scope.run(() => useMediaBrowseOrder(
      () => ({ items, sort: 'title', preserve: false }), item => item,
    ))!
    BrowseWorker.instances[0]!.onerror?.()
    await nextTick()
    expect(sorted.value?.[0]?.title).toBe('Title 1')
    expect(sorted.value?.at(-1)?.title).toBe('Title 4000')
  } finally {
    scope.stop()
  }
})
