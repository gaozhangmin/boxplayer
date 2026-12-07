import { describe, expect, it } from 'vitest'
import { directoryRowAt, directoryRowOffsets } from '../src/features/files/adapters/directoryWindow'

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
