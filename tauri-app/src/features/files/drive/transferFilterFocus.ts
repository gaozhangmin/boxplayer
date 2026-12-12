/** Pressing Enter continues with queue navigation; on no results keep the editable filter. */
export function focusTransferResults(event: KeyboardEvent, resultCount: number) {
  if (resultCount === 0 && event.key !== 'Escape') return
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const pane = target.closest<HTMLElement>('.upload-task-pane')
  if (pane) {
    event.preventDefault()
    pane.focus({ preventScroll: true })
  }
}
