import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import HomeShelfViewport from '@/features/library/electron/HomeShelfViewport.vue'

function mockObservers() {
  const intersections: MockIntersection[] = []
  const resizes: MockResize[] = []
  class MockIntersection {
    readonly targets = new Set<Element>()
    constructor(private callback: IntersectionObserverCallback, readonly options?: IntersectionObserverInit) {
      intersections.push(this)
    }
    observe(target: Element) { this.targets.add(target) }
    unobserve(target: Element) { this.targets.delete(target) }
    disconnect() { this.targets.clear() }
    notify(entries: IntersectionObserverEntry[]) {
      this.callback(entries, this as unknown as IntersectionObserver)
    }
  }
  class MockResize {
    readonly targets = new Set<Element>()
    constructor(private callback: ResizeObserverCallback) { resizes.push(this) }
    observe(target: Element) { this.targets.add(target) }
    unobserve(target: Element) { this.targets.delete(target) }
    disconnect() { this.targets.clear() }
    notify(entries: ResizeObserverEntry[]) {
      this.callback(entries, this as unknown as ResizeObserver)
    }
  }
  vi.stubGlobal('IntersectionObserver', MockIntersection)
  vi.stubGlobal('ResizeObserver', MockResize)
  return {
    intersections, resizes,
    intersect(target: Element, isIntersecting: boolean) {
      intersections.find(observer => observer.targets.has(target))!.notify([{ target, isIntersecting } as IntersectionObserverEntry])
    },
  }
}

it('keeps the same shelf in the layout after leaving and reentering the viewport', async () => {
  const { intersect } = mockObservers()
  const snapshot = { height: 280, scrollLeft: 30 }
  const wrapper = mount(HomeShelfViewport, {
    props: { snapshot, reserveHeight: true },
    slots: { default: '<div class="horizontal-row">Shelf</div>' }
  })
  try {
    expect(wrapper.find('.horizontal-row').exists()).toBe(false)
    intersect(wrapper.element, true)
    await nextTick()
    await nextTick()
    const row = wrapper.get<HTMLElement>('.horizontal-row').element
    expect(wrapper.element.style.minHeight).toBe('280px')
    await wrapper.setProps({ reserveHeight: false })
    expect(wrapper.element.style.minHeight).toBe('')
    expect(row.scrollLeft).toBe(30)
    row.scrollLeft = 90

    intersect(wrapper.element, false)
    await nextTick()
    expect(wrapper.get('.horizontal-row').element).toBe(row)
    expect(wrapper.element.style.height).toBe('')

    intersect(wrapper.element, true)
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
  const { intersect } = mockObservers()
  const snapshots = Array.from({ length: 4 }, () => ({ height: 280, scrollLeft: 0 }))
  const wrappers = snapshots.map(snapshot => mount(HomeShelfViewport, {
    attachTo: document.body, props: { snapshot },
    slots: { default: '<div class="horizontal-row"><button>Poster</button></div>' },
  }))
  try {
    wrappers.forEach(wrapper => intersect(wrapper.element, true))
    await nextTick()
    const focused = wrappers[0]!.get('button').element as HTMLButtonElement
    focused.focus()
    expect(document.activeElement).toBe(focused)
    const expired = wrappers[1]!
    const priorRow = expired.get<HTMLElement>('.horizontal-row').element
    priorRow.scrollLeft = 135
    vi.spyOn(expired.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 312))

    wrappers.forEach(wrapper => intersect(wrapper.element, false))
    await nextTick()
    expect(document.activeElement).toBe(focused)
    expect(expired.find('.horizontal-row').exists()).toBe(false)
    expect(expired.element.style.height).toBe('312px')
    expect(snapshots[1]).toEqual({ height: 312, scrollLeft: 135 })
    expect(wrappers[2]!.find('.horizontal-row').exists()).toBe(true)
    expect(wrappers[3]!.find('.horizontal-row').exists()).toBe(true)

    intersect(expired.element, true)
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

it('shares observers across shelves, isolates scroll roots and releases their targets', async () => {
  const { intersect, intersections, resizes } = mockObservers()
  const roots = [document.createElement('div'), document.createElement('div')]
  for (const root of roots) {
    root.className = 'unified-home'
    document.body.append(root)
  }
  const snapshots = [{}, {}, {}] as Array<{ height?: number }>
  const visibility = snapshots.map(() => vi.fn())
  const wrappers = snapshots.map((snapshot, i) => mount(HomeShelfViewport, {
    attachTo: roots[i === 2 ? 1 : 0],
    attrs: { onVisible: visibility[i] },
    props: { snapshot },
    slots: { default: '<div class="horizontal-row">Shelf</div>' },
  }))
  const [a, b, c] = wrappers.map(wrapper => wrapper.element) as [Element, Element, Element]
  try {
    expect(intersections.map(observer => observer.options?.root)).toEqual(roots)
    expect([...intersections[0]!.targets]).toEqual([a, b])
    expect([...intersections[1]!.targets]).toEqual([c])
    expect(resizes).toHaveLength(0)
    intersect(a, true)
    intersect(c, true)
    await nextTick()
    expect(resizes).toHaveLength(1)
    expect([...resizes[0]!.targets]).toEqual([a, c])
    resizes[0]!.notify([{ target: a, contentRect: new DOMRect(0, 0, 600, 304) } as ResizeObserverEntry])
    expect(snapshots[0]!.height).toBe(304)
    wrappers[0]!.unmount()
    expect([...intersections[0]!.targets]).toEqual([b])
    expect([...resizes[0]!.targets]).toEqual([c])
    intersections[0]!.notify([{ target: a, isIntersecting: true } as IntersectionObserverEntry])
    expect(visibility[0]!.mock.calls).toEqual([[true], [false]])
  } finally {
    wrappers.forEach(wrapper => { if (wrapper.element.isConnected) wrapper.unmount() })
    roots.forEach(root => root.remove())
    vi.unstubAllGlobals()
  }
  expect(intersections.every(observer => observer.targets.size === 0)).toBe(true)
  expect(resizes.every(observer => observer.targets.size === 0)).toBe(true)
})

it.each(['exit first', 'enter first'])('keeps a returning shelf mounted throughout a scroll batch (%s)', async order => {
  const { intersections, resizes } = mockObservers()
  const wrappers = Array.from({ length: 3 }, () => mount(HomeShelfViewport, {
    props: { snapshot: { height: 280 } },
    slots: { default: '<div class="horizontal-row">Shelf</div>' },
  }))
  const [returning, retained, leaving] = wrappers.map(wrapper => wrapper.element)
  const entry = (target: Element, isIntersecting: boolean) => ({ target, isIntersecting } as IntersectionObserverEntry)
  const observer = intersections[0]!
  try {
    observer.notify([entry(returning!, true), entry(retained!, true), entry(leaving!, true)])
    await nextTick()
    observer.notify([entry(returning!, false), entry(retained!, false)])
    await nextTick()

    const row = wrappers[0]!.get<HTMLElement>('.horizontal-row').element
    row.scrollLeft = 85
    const measure = vi.spyOn(returning!, 'getBoundingClientRect')
    const unobserve = vi.spyOn(resizes[0]!, 'unobserve')
    const observe = vi.spyOn(resizes[0]!, 'observe')
    const entries = [entry(leaving!, false), entry(returning!, true)]
    observer.notify(order === 'exit first' ? entries : entries.reverse())
    await nextTick()

    expect({
      measurements: measure.mock.calls.length,
      resizeUnobserves: unobserve.mock.calls.length,
      resizeObserves: observe.mock.calls.length,
    }).toEqual({ measurements: 0, resizeUnobserves: 0, resizeObserves: 0 })
    expect(wrappers[0]!.get('.horizontal-row').element).toBe(row)
    expect(row.scrollLeft).toBe(85)
    expect(wrappers.every(wrapper => wrapper.find('.horizontal-row').exists())).toBe(true)
  } finally {
    wrappers.forEach(wrapper => wrapper.unmount())
    vi.unstubAllGlobals()
  }
})

it('releases both visibility observers when a server Home shelf unmounts', () => {
  const { intersections } = mockObservers()
  const inViewport = vi.fn()
  const wrapper = mount(HomeShelfViewport, {
    props: { snapshot: {}, reportViewport: true },
    attrs: { onInViewport: inViewport },
  })
  try {
    const target = wrapper.element
    const viewport = intersections.find(observer => observer.options?.rootMargin === '0px')!
    const entry = { target, isIntersecting: true } as IntersectionObserverEntry
    viewport.notify([entry])
    expect(inViewport.mock.calls).toEqual([[true]])
    wrapper.unmount()
    expect(intersections.every(observer => observer.targets.size === 0)).toBe(true)
    viewport.notify([entry])
    expect(inViewport.mock.calls).toEqual([[true], [false]])
  } finally {
    vi.unstubAllGlobals()
  }
})

it('paces offscreen shelf mounts during active scroll and cancels shelves that scroll past before mounting', async () => {
  const { intersect } = mockObservers()
  const root = document.createElement('div')
  root.className = 'unified-home'
  document.body.appendChild(root)
  const wrappers = Array.from({ length: 3 }, () => mount(HomeShelfViewport, {
    attachTo: root,
    props: { snapshot: { height: 280 } },
    slots: { default: '<div class="horizontal-row">Shelf</div>' },
  }))
  try {
    root.dispatchEvent(new Event('scroll'))
    intersect(wrappers[0]!.element, true)
    intersect(wrappers[1]!.element, true)
    intersect(wrappers[2]!.element, true)
    await nextTick()
    expect(wrappers[0]!.find('.horizontal-row').exists()).toBe(true)
    expect(wrappers[1]!.find('.horizontal-row').exists()).toBe(false)
    expect(wrappers[2]!.find('.horizontal-row').exists()).toBe(false)

    // Shelf 1 scrolls out of view before its animation frame fires -> skipped; Shelf 2 mounts on frame.
    intersect(wrappers[1]!.element, false)
    await new Promise(r => setTimeout(r, 40))
    await nextTick()
    expect(wrappers[1]!.find('.horizontal-row').exists()).toBe(false)
    expect(wrappers[2]!.find('.horizontal-row').exists()).toBe(true)
  } finally {
    wrappers.forEach(w => w.unmount())
    root.remove()
    vi.unstubAllGlobals()
  }
})
