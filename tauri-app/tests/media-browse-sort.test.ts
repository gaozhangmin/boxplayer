import { expect, it, vi } from 'vitest'
import { sortMediaBrowseItems } from '@/features/library/mediaBrowseSort'

it('extracts sort keys once per item and leaves the input order intact', () => {
  const items = [
    { title: 'Film 10' },
    { title: 'Film 2', fileName: 'Part 10.mkv' },
    { title: 'Film 3', fileName: 'Part 2.mkv' },
  ]
  const keys = vi.fn((item: (typeof items)[number]) => item)
  expect(sortMediaBrowseItems(items, keys, 'fileName')).toEqual([items[0], items[2], items[1]])
  expect(keys).toHaveBeenCalledTimes(items.length)
  expect(items.map(item => item.title)).toEqual(['Film 10', 'Film 2', 'Film 3'])
})

it('preserves natural title ties, missing dates and duplicate entries', () => {
  const items = [
    { title: 'Film 10', addedAt: 'broken' },
    { title: 'Film 2', addedAt: '2026-10-10' },
    { title: 'Film 3', addedAt: '2026-10-10' },
    { title: 'Film 3' },
  ]
  expect(sortMediaBrowseItems(items, item => item, 'addedAt')).toEqual([items[1], items[2], items[3], items[0]])
  expect(sortMediaBrowseItems(items, item => item, 'addedAt', false)).toEqual([items[3], items[0], items[1], items[2]])
  expect(sortMediaBrowseItems(items, item => item, 'title')).toEqual([items[1], items[2], items[3], items[0]])
  expect(sortMediaBrowseItems([], () => ({ title: '' }), 'title')).toEqual([])
})
