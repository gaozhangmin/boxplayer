import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import HomeShelfViewport from '@/features/library/electron/HomeShelfViewport.vue'

it('keeps the same shelf in the layout after leaving and reentering the viewport', async () => {
  let intersect!: (visible: boolean) => void
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      intersect = isIntersecting => callback([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
    }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  const snapshot = { height: 280, scrollLeft: 30 }
  const wrapper = mount(HomeShelfViewport, {
    props: { snapshot, reserveHeight: true },
    slots: { default: '<div class="horizontal-row">Shelf</div>' }
  })
  try {
    expect(wrapper.find('.horizontal-row').exists()).toBe(false)
    intersect(true)
    await nextTick()
    await nextTick()
    const row = wrapper.get<HTMLElement>('.horizontal-row').element
    expect(wrapper.element.style.minHeight).toBe('280px')
    await wrapper.setProps({ reserveHeight: false })
    expect(wrapper.element.style.minHeight).toBe('')
    expect(row.scrollLeft).toBe(30)
    row.scrollLeft = 90

    intersect(false)
    await nextTick()
    expect(wrapper.get('.horizontal-row').element).toBe(row)
    expect(wrapper.element.style.height).toBe('')

    intersect(true)
    await nextTick()
    expect(wrapper.get('.horizontal-row').element).toBe(row)
    expect(row.scrollLeft).toBe(90)
    expect(wrapper.emitted('visible')).toEqual([[true], [false], [true]])
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
  expect(snapshot.scrollLeft).toBe(90)
})

it('releases older shelves while retaining their height, horizontal position, and focused shelf', async () => {
  const intersections: Array<(visible: boolean) => void> = []
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      intersections.push(isIntersecting => callback([{ isIntersecting } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver))
    }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  const snapshots = Array.from({ length: 4 }, () => ({ height: 280, scrollLeft: 0 }))
  const wrappers = snapshots.map(snapshot => mount(HomeShelfViewport, {
    attachTo: document.body, props: { snapshot },
    slots: { default: '<div class="horizontal-row"><button>Poster</button></div>' },
  }))
  try {
    intersections.forEach(intersect => intersect(true))
    await nextTick()
    const focused = wrappers[0]!.get('button').element as HTMLButtonElement
    focused.focus()
    expect(document.activeElement).toBe(focused)
    const expired = wrappers[1]!
    const priorRow = expired.get<HTMLElement>('.horizontal-row').element
    priorRow.scrollLeft = 135
    vi.spyOn(expired.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 312))

    intersections.forEach(intersect => intersect(false))
    await nextTick()
    expect(document.activeElement).toBe(focused)
    expect(expired.find('.horizontal-row').exists()).toBe(false)
    expect(expired.element.style.height).toBe('312px')
    expect(snapshots[1]).toEqual({ height: 312, scrollLeft: 135 })
    expect(wrappers[2]!.find('.horizontal-row').exists()).toBe(true)
    expect(wrappers[3]!.find('.horizontal-row').exists()).toBe(true)

    intersections[1]!(true)
    await nextTick()
    await nextTick()
    const newRow = expired.get<HTMLElement>('.horizontal-row').element
    expect(newRow).not.toBe(priorRow)
    expect(newRow.scrollLeft).toBe(135)
    expect(expired.element.style.height).toBe('')

    focused.blur()
    await nextTick()
    await nextTick()
    expect(wrappers[2]!.find('.horizontal-row').exists()).toBe(false)
  } finally {
    wrappers.forEach(wrapper => wrapper.unmount())
    vi.unstubAllGlobals()
  }
})
