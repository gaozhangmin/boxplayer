import { mount } from '@vue/test-utils'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { h, KeepAlive, nextTick, ref } from 'vue'
import UnifiedMediaRow from '@/features/library/electron/UnifiedMediaRow.vue'
import type { UnifiedLibraryRow } from '@/features/library/electron/types'

const row = (count: number): UnifiedLibraryRow => ({
  key: 'movies', title: 'Movies', cards: [], count,
  cardAt: index => ({ key: String(index), title: `Movie ${index}`, action: () => {} }),
  more: () => {},
})

const requestFrame = vi.fn(() => 47)
const cancelFrame = vi.fn()
const observe = vi.fn()
const disconnect = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('requestAnimationFrame', requestFrame)
  vi.stubGlobal('cancelAnimationFrame', cancelFrame)
  vi.stubGlobal('ResizeObserver', class { observe = observe; disconnect = disconnect })
})
afterEach(() => vi.unstubAllGlobals())

it('evaluates a lazy shelf preview once and refreshes it when its inputs change', async () => {
  const count = ref(24)
  const preview = vi.fn(() => Array.from({ length: count.value }, (_, index) => ({
    key: String(index), title: `Movie ${index}`, action: () => {},
  })))
  const activeRow = ref<UnifiedLibraryRow>({
    key: 'preview', title: 'Preview', get cards() { return preview() }, more: () => {},
  })
  const wrapper = mount({ setup: () => () => h(UnifiedMediaRow, { row: activeRow.value }) })
  try {
    expect(wrapper.findAll('.media-card')).toHaveLength(24)
    expect(preview).toHaveBeenCalledTimes(1)

    count.value = 8
    await nextTick()
    expect(wrapper.findAll('.media-card')).toHaveLength(8)
    expect(preview).toHaveBeenCalledTimes(2)

    activeRow.value = {
      ...row(100),
      get cards(): UnifiedLibraryRow['cards'] { throw Error('Indexed rows use cardAt') },
    }
    await nextTick()
    expect(preview).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('.media-card')).toHaveLength(100)
  } finally {
    wrapper.unmount()
  }
})

it('only schedules layout work while the row uses a virtualized list or grid', async () => {
  const wrapper = mount(UnifiedMediaRow, { props: { row: row(100) }, attachTo: document.body })
  try {
    const scroll = () => wrapper.get('.horizontal-row').element.dispatchEvent(new Event('scroll'))
    const resize = () => window.dispatchEvent(new Event('resize'))
    scroll()
    resize()
    expect(requestFrame).not.toHaveBeenCalled()
    expect(observe).not.toHaveBeenCalled()

    await wrapper.setProps({ mode: 'grid' })
    expect(requestFrame).toHaveBeenCalledTimes(1)
    expect(observe).toHaveBeenCalledTimes(1)
    scroll()
    resize()
    expect(requestFrame).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ row: row(40) })
    expect(cancelFrame).toHaveBeenCalledWith(47)
    expect(disconnect).toHaveBeenCalledTimes(1)
    scroll()
    resize()
    expect(requestFrame).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ row: row(100) })
    expect(requestFrame).toHaveBeenCalledTimes(2)
    expect(observe).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
  }
  window.dispatchEvent(new Event('resize'))
  expect(disconnect).toHaveBeenCalledTimes(2)
  expect(requestFrame).toHaveBeenCalledTimes(2)
})

it('suspends a kept-alive grid and measures again when it returns', async () => {
  const shown = ref(true)
  const library = row(100)
  const wrapper = mount({
    setup: () => () => h(KeepAlive, null, {
      default: () => shown.value ? h(UnifiedMediaRow, { mode: 'grid', row: library }) : undefined,
    }),
  })
  try {
    await nextTick()
    expect(requestFrame).toHaveBeenCalledTimes(1)
    shown.value = false
    await nextTick()
    expect(cancelFrame).toHaveBeenCalledWith(47)
    expect(disconnect).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('resize'))
    expect(requestFrame).toHaveBeenCalledTimes(1)

    shown.value = true
    await nextTick()
    expect(observe).toHaveBeenCalledTimes(2)
    expect(requestFrame).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
  }
})

it('drops pending poster activation when the library route or active page changes', async () => {
  vi.useFakeTimers()
  const action = vi.fn()
  const shown = ref(true)
  const posterRow = (key: string): UnifiedLibraryRow => ({
    key, title: key, more: () => {},
    cards: [{
      key, title: key, action: () => action(key),
      posterMenu: { server: false, tv: false, watched: false, disabled: [], action: vi.fn() },
    }],
  })
  const activeRow = ref(posterRow('movies/all'))
  const wrapper = mount({
    setup: () => () => h(KeepAlive, null, {
      default: () => shown.value ? h(UnifiedMediaRow, { mode: 'grid', row: activeRow.value }) : undefined,
    }),
  })
  try {
    await wrapper.get('.media-card').trigger('click')
    activeRow.value = posterRow('tv/all')
    await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    expect(action).not.toHaveBeenCalled()

    await wrapper.get('.media-card').trigger('click')
    shown.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    expect(action).not.toHaveBeenCalled()

    shown.value = true
    await nextTick()
    await wrapper.get('.media-card').trigger('click')
    await vi.advanceTimersByTimeAsync(300)
    expect(action).toHaveBeenCalledExactlyOnceWith('tv/all')

    await wrapper.get('.media-card').trigger('contextmenu')
    expect(document.body.querySelector('.home-poster-popup')).not.toBeNull()
    activeRow.value = posterRow('tv/mini')
    await nextTick()
    expect(document.body.querySelector('.home-poster-popup')).toBeNull()
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})
