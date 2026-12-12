import { nextTick } from 'vue'

/** Keep a keyboard user's place when a successful retry removes its own button. */
export async function retryWithFocus(
  event: MouseEvent,
  region: HTMLElement | undefined,
  retry: () => unknown | Promise<unknown>,
  resultSelector?: string,
) {
  const trigger = event.currentTarget
  const doc = region?.ownerDocument
  if (!region || !doc || event.detail !== 0 || !(trigger instanceof HTMLElement) || doc.activeElement !== trigger) {
    await retry()
    return
  }
  let moved = false
  const cancel = () => { moved = true }
  const focusMoved = (e: FocusEvent) => { if (e.target !== doc.body && e.target !== trigger) moved = true }
  doc.addEventListener('pointerdown', cancel, true)
  doc.addEventListener('focusin', focusMoved, true)
  try {
    await retry()
    await nextTick()
    if (moved || !region.isConnected || doc.activeElement !== doc.body) return
    const target = region.querySelector<HTMLElement>('[role="alert"] button:not(:disabled)')
      || (resultSelector ? region.querySelector<HTMLElement>(resultSelector) : undefined) || region
    target.focus({ preventScroll: true })
  } finally {
    doc.removeEventListener('pointerdown', cancel, true)
    doc.removeEventListener('focusin', focusMoved, true)
  }
}
