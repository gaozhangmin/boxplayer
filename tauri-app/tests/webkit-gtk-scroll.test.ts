import { expect, it, vi } from 'vitest'
import { isNative } from '@/platform/native'
import { scrollVerticallyOnWebKitGtk } from '@/platform/webkitGtkScroll'

vi.mock('@/platform/native', () => ({ isNative: vi.fn() }))

it('routes vertical Linux webview input once and preserves horizontal input and browser defaults', () => {
  const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux aarch64')
  const scroller = document.createElement('div')
  Object.defineProperties(scroller, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } })
  const scrollBy = vi.spyOn(scroller, 'scrollBy')
  scroller.addEventListener('wheel', scrollVerticallyOnWebKitGtk)
  const send = (options: WheelEventInit) => {
    const event = new WheelEvent('wheel', { cancelable: true, ...options })
    // Happy DOM's WheelEvent constructor does not copy modifier keys.
    Object.defineProperties(event, {
      ctrlKey: { value: options.ctrlKey ?? false },
      shiftKey: { value: options.shiftKey ?? false },
    })
    scroller.dispatchEvent(event)
    return event.defaultPrevented
  }

  try {
    vi.mocked(isNative).mockReturnValue(true)
    expect(send({ deltaY: -40 })).toBe(true)
    expect(send({ deltaY: 1, deltaMode: 2 })).toBe(true)
    expect(send({ deltaX: 45, deltaY: 3 })).toBe(false)
    expect(send({ deltaY: 15, ctrlKey: true })).toBe(false)
    expect(send({ deltaY: 15, shiftKey: true })).toBe(false)
    expect(send({ deltaY: 15, cancelable: false })).toBe(false)
    platform.mockReturnValue('Win32')
    expect(send({ deltaY: 15 })).toBe(false)
    platform.mockReturnValue('Linux x86_64')
    vi.mocked(isNative).mockReturnValue(false)
    expect(send({ deltaY: 15 })).toBe(false)
    expect(scrollBy.mock.calls).toEqual([
      [{ top: -40, behavior: 'instant' }],
      [{ top: 300, behavior: 'instant' }],
    ])
  } finally {
    platform.mockRestore()
  }
})
