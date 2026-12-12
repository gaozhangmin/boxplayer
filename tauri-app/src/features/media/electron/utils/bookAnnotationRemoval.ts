import type { IBookNote } from '../types/bookNote'
import type { IBookBookmark } from '../types/bookBookmark'

export type AnnotationRows = { notes: IBookNote[]; bookmarks: IBookBookmark[] }
export type AnnotationRemoval = AnnotationRows & { bookId: string; all: boolean }
export class AnnotationSelectionChanged extends Error {}

export function captureAnnotations(bookId: string, rows: AnnotationRows, all = false): AnnotationRemoval {
  if (!bookId || [...rows.notes, ...rows.bookmarks].some(row => !row.id || row.book_id !== bookId)
    || !(rows.notes.length || rows.bookmarks.length)) throw new AnnotationSelectionChanged()
  return { bookId, all, notes: JSON.parse(JSON.stringify(rows.notes)), bookmarks: JSON.parse(JSON.stringify(rows.bookmarks)) }
}

// Native JSON may reorder object keys. Compare the confirmed content, not its serialization order.
function canonical(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v)
}
function verify<T extends { id: string; book_id: string }>(rows: T[], selected: T[], plan: AnnotationRemoval) {
  const wanted = new Map(selected.map(row => [row.id, row]))
  const current = rows.filter(row => row.book_id === plan.bookId && (plan.all || wanted.has(row.id)))
  if (wanted.size !== selected.length || current.length !== wanted.size
    || new Set(current.map(row => row.id)).size !== wanted.size
    || current.some(row => !wanted.has(row.id) || canonical(row) !== canonical(wanted.get(row.id)))) {
    throw new AnnotationSelectionChanged()
  }
  return wanted
}
export function applyAnnotationRemoval(data: AnnotationRows, plan: AnnotationRemoval) {
  // Validate BOTH groups before mutating either of them. Re-run on each native revision conflict.
  const notes = verify(data.notes, plan.notes, plan)
  const bookmarks = verify(data.bookmarks, plan.bookmarks, plan)
  data.notes = data.notes.filter(row => row.book_id !== plan.bookId || !notes.has(row.id))
  data.bookmarks = data.bookmarks.filter(row => row.book_id !== plan.bookId || !bookmarks.has(row.id))
  return notes.size + bookmarks.size
}
export function withoutConfirmed<T extends { id: string; book_id: string }>(rows: T[], confirmed: T[]): T[] {
  const matches = new Map(confirmed.map(row => [row.id, row]))
  return rows.filter(row => { const old = matches.get(row.id); return !old || canonical(row) !== canonical(old) })
}
export function selectAnnotationIds<T extends { id: string }>(rows: T[], ids: string[]): T[] {
  const wanted = new Set(ids)
  const selected = rows.filter(row => wanted.has(row.id))
  if (wanted.size !== ids.length || selected.length !== wanted.size) throw new AnnotationSelectionChanged()
  return selected
}
