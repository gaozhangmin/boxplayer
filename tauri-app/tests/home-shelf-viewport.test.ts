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
