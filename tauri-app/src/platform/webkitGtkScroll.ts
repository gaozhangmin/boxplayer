import { isNative } from './native'

// Route vertical wheel deltas directly to these scroll containers on Linux.
// WebKitGTK's native momentum scrolling can jump in the opposite direction.
export function scrollVerticallyOnWebKitGtk(event: WheelEvent) {
  if (!isNative() || !/^Linux/i.test(navigator.platform)) return
  if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.shiftKey) return
  // Read deltaMode before deltaX/deltaY, which can use lines or pages.
  const mode = event.deltaMode
  if (!Number.isFinite(event.deltaY) || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return

  const scroller = event.currentTarget
  if (!(scroller instanceof HTMLElement) || scroller.scrollHeight <= scroller.clientHeight) return

  const scale = mode === 2 ? scroller.clientHeight
    : mode === 1 ? parseFloat(getComputedStyle(scroller).lineHeight) || 16
    : 1
  event.preventDefault()
  scroller.scrollBy({ top: event.deltaY * scale, behavior: 'instant' })
}
