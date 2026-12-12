import { shallowRef, ref } from 'vue'
import { AnnotationSelectionChanged, type AnnotationRemoval, type AnnotationRows } from './bookAnnotationRemoval'
import type { IBookNote } from '../types/bookNote'

type Request = { plan: AnnotationRemoval; title: string; current: () => boolean }
type Failure = { kind: 'storage' | 'changed' | 'paint'; request: Request; remaining: IBookNote[] }
type Bridge = {
  remove: (plan: AnnotationRemoval, current: () => boolean) => Promise<number>
  read: (bookId: string, current: () => boolean) => Promise<AnnotationRows>
  eraseMark: (row: IBookNote) => Promise<void>
  committed: (plan: AnnotationRemoval) => void
  completed: (plan: AnnotationRemoval) => void
}
export function useReaderAnnotationRemoval(bridge: Bridge) {
  const pending = shallowRef<Request>()
  const failure = shallowRef<Failure>()
  const busy = ref(false)
  let sequence = 0
  function reset() { sequence++; pending.value = undefined; failure.value = undefined; busy.value = false }
  function request(plan: AnnotationRemoval, title: string, current: () => boolean) {
    if (!busy.value && !failure.value && !pending.value && current()) pending.value = { plan, title, current }
  }
  function cancel() { if (!busy.value) pending.value = undefined }
  async function erase(req: Request, notes: IBookNote[], active: () => boolean) {
    const missed: IBookNote[] = []
    for (const note of notes) {
      if (!active()) return
      try { await bridge.eraseMark(note) } catch { missed.push(note) }
    }
    if (active()) failure.value = missed.length ? { kind: 'paint', request: req, remaining: missed } : undefined
  }
  async function confirm() {
    const req = pending.value
    if (!req || busy.value || !req.current()) return
    const token = ++sequence
    const current = () => token === sequence && req.current()
    busy.value = true
    try {
      try { await bridge.remove(req.plan, current) } catch (error) {
        if (current()) failure.value = { kind: error instanceof AnnotationSelectionChanged ? 'changed' : 'storage', request: req, remaining: [] }
        return
      }
      if (!current()) return
      bridge.committed(req.plan)
      await erase(req, req.plan.notes, current)
      if (current() && !failure.value) bridge.completed(req.plan)
    } finally {
      if (token === sequence) { busy.value = false; pending.value = undefined }
    }
  }
  async function recover() {
    const failed = failure.value
    if (!failed || busy.value || !failed.request.current()) return
    const { request: req } = failed
    const token = ++sequence
    const current = () => token === sequence && req.current()
    busy.value = true
    try {
      if (failed.kind === 'paint') {
        await erase(req, failed.remaining, current) // Already committed. Never delete a second time.
      } else {
        // A lost reply is not proof the write failed. Reconcile by reading; require fresh consent to delete again.
        const latest = await bridge.read(req.plan.bookId, current)
        if (current()) await erase(req, req.plan.notes.filter(old => !latest.notes.some(row => row.id === old.id)), current)
      }
    } catch { if (current()) failure.value = { ...failed, kind: 'storage' } }
    finally { if (token === sequence) busy.value = false }
  }
  return { pending, failure, busy, request, cancel, confirm, recover, reset }
}
