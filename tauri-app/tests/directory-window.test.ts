import { describe, expect, it } from 'vitest'
import { directoryRowAt, directoryRowOffsets, directoryVisibleRows } from '../src/features/files/adapters/directoryWindow'

describe('directory render window', () => {
  it('mounts only the grid rows within the artwork prefetch margin', () => {
    const offsets = directoryRowOffsets(20, 400, new Map())
    expect(directoryVisibleRows(offsets, 1_650, 450, false)).toEqual({ first: 3, end: 6 })
    expect(directoryVisibleRows(offsets, 1_650, 450, true)).toEqual({ first: 1, end: 9 })
  })

  it('covers the full viewport and preview margin with shorter and uneven rows', () => {
    const offsets = directoryRowOffsets(10, 130, new Map([[2, 200], [4, 90]]))
    expect(directoryVisibleRows(offsets, 490, 340, false)).toEqual({ first: 2, end: 8 })
    expect(directoryVisibleRows(offsets, 0, 130, false).first).toBe(0)
    expect(directoryVisibleRows(offsets, 1_099, 230, false).end).toBe(10)
    expect(directoryVisibleRows(directoryRowOffsets(0, 130, new Map()), 0, 300, false))
      .toEqual({ first: 0, end: 0 })
  })
})

describe('variable-height directory geometry', () => {
  it('combines measured rows with the estimate and resolves exact row boundaries', () => {
    const offsets = directoryRowOffsets(4, 120, new Map([[0, 172], [2, 160]]))
    expect([...offsets]).toEqual([0, 172, 292, 452, 572])
    expect([-20, 0, 171.9, 172, 451, 452, 572].map(top => directoryRowAt(offsets, top)))
      .toEqual([0, 0, 0, 1, 2, 3, 3])
  })

  it('keeps extreme scroll positions within the final row and treats an empty directory as offset zero', () => {
    const offsets = directoryRowOffsets(10_001, 172, new Map([[10_000, 163]]))
    expect(directoryRowAt(offsets, 10_000 * 172)).toBe(10_000)
    expect(directoryRowAt(offsets, Infinity)).toBe(10_000)
    expect(directoryRowAt(directoryRowOffsets(0, 172, new Map()), 172)).toBe(0)
  })
})
