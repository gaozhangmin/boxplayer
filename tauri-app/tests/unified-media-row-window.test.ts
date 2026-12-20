import { mount } from '@vue/test-utils'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { h, KeepAlive, nextTick, ref } from 'vue'
import UnifiedMediaRow from '@/features/library/electron/UnifiedMediaRow.vue'
import { generalPreferences } from '@/features/library/electron/seriesVersionPreferences'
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
    await wrapper.get('.media-card').trigger('click', { detail: 1 })
    activeRow.value = posterRow('tv/all')
    await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    expect(action).not.toHaveBeenCalled()

    await wrapper.get('.media-card').trigger('click', { detail: 1 })
    shown.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    expect(action).not.toHaveBeenCalled()

    shown.value = true
    await nextTick()
    await wrapper.get('.media-card').trigger('click', { detail: 1 })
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

function posters(...cards: { key: string; action: () => void }[]): UnifiedLibraryRow {
  return {
    key: 'server:movies', title: 'Movies', more: () => {},
    cards: cards.map(card => ({
      ...card, title: card.key,
      posterMenu: { server: true, tv: false, watched: false, disabled: [], action: vi.fn() },
    })),
  }
}

it.each(['Enter', ' '])('activates a menu-enabled poster immediately and ignores held %j', async (key) => {
  const action = vi.fn()
  const wrapper = mount(UnifiedMediaRow, { props: { row: posters({ key: 'film', action }) } })
  try {
    const card = wrapper.get('.media-card')
    await card.trigger('keydown', { key })
    expect(action).toHaveBeenCalledOnce()
    await card.trigger('keydown', { key, repeat: true })
    expect(action).toHaveBeenCalledOnce()

    await wrapper.setProps({ reordering: true })
    await card.trigger('keydown', { key })
    expect(action).toHaveBeenCalledOnce()
  } finally {
    wrapper.unmount()
  }
})

it('replaces pending pointer activation with a newer keyboard or accessible click', async () => {
  vi.useFakeTimers()
  const pointer = vi.fn()
  const accessible = vi.fn()
  const wrapper = mount(UnifiedMediaRow, {
    props: { row: posters({ key: 'pointer', action: pointer }, { key: 'accessible', action: accessible }) },
  })
  try {
    const [first, second] = wrapper.findAll('.media-card')
    await first!.trigger('click', { detail: 1 })
    await second!.trigger('click', { detail: 0 })
    expect(accessible).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(350)
    expect(pointer).not.toHaveBeenCalled()

    await first!.trigger('click', { detail: 1 })
    await second!.trigger('keydown', { key: 'Enter' })
    expect(accessible).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(350)
    expect(pointer).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

it('resolves a waiting pointer activation against the current card after a same-shelf refresh', async () => {
  vi.useFakeTimers()
  const previous = vi.fn()
  const current = vi.fn()
  const unrelated = vi.fn()
  const wrapper = mount(UnifiedMediaRow, { props: { row: posters({ key: 'film', action: previous }) } })
  try {
    await wrapper.get('.media-card').trigger('click', { detail: 1 })
    await wrapper.setProps({ row: posters({ key: 'film', action: current }) })
    await vi.advanceTimersByTimeAsync(350)
    expect(previous).not.toHaveBeenCalled()
    expect(current).toHaveBeenCalledOnce()

    await wrapper.get('.media-card').trigger('click', { detail: 1 })
    await wrapper.setProps({ row: posters({ key: 'other-film', action: unrelated }) })
    await vi.advanceTimersByTimeAsync(350)
    expect(current).toHaveBeenCalledOnce()
    expect(unrelated).not.toHaveBeenCalled()

    await wrapper.get('.media-card').trigger('click', { detail: 1 })
    await wrapper.setProps({ reordering: true })
    await wrapper.setProps({ reordering: false })
    await vi.advanceTimersByTimeAsync(350)
    expect(unrelated).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

it('keeps search poster titles visible and does not leave subtitle orphaned when posterTitles is off', async () => {
  const previousPosterTitles = generalPreferences.posterTitles
  generalPreferences.posterTitles = false
  const taggedRow: UnifiedLibraryRow = {
    key: 'tv/all',
    title: '所有电视剧',
    more: () => {},
    cards: [{ key: 'show-1', title: '权力的游戏', subtitle: '2011  1080p', action: () => {} }],
  }
  const wrapper = mount(UnifiedMediaRow, { props: { row: taggedRow, mode: 'grid' } })
  try {
    expect(wrapper.find('.media-card strong').exists()).toBe(false)
    expect(wrapper.find('.media-card small').exists()).toBe(false)

    await wrapper.setProps({ alwaysShowTitles: true })
    expect(wrapper.get('.media-card strong').text()).toBe('权力的游戏')
    expect(wrapper.get('.media-card small').text()).toBe('2011  1080p')
  } finally {
    generalPreferences.posterTitles = previousPosterTitles
    wrapper.unmount()
  }
})
