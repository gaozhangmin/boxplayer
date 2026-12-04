import { expect, it } from 'vitest'
import { parseTrickplay, trickplayFrame } from '@/features/player/trickplay'

const version = 'abcdefab-abcd-abcd-abcd-abcdefabcdef'
const rawGrid = (width: number, extra = {}) => ({
  Width: width, Height: 180, TileWidth: 2, TileHeight: 2,
  Interval: 5000, ThumbnailCount: 6, ...extra,
})
it('selects the closest valid resolution from the selected version only', () => {
  const data = { Items: [{ Trickplay: {
    other: { 320: rawGrid(320) },
    [version.replaceAll('-', '').toUpperCase()]: {
      160: rawGrid(160),
      320: rawGrid(320, { TileWidth: 0 }),
      360: rawGrid(360),
    },
  } }] }
  expect(parseTrickplay(data, version)?.width).toBe(360)
  expect(parseTrickplay(data, 'unknown')).toBeUndefined()
})

it('maps exact interval and sheet boundaries and never selects a padded cell', () => {
  const grid = parseTrickplay({ Items: [{ Trickplay: { [version]: { 320: rawGrid(320) } } }] }, version)!
  expect(trickplayFrame(grid, -1)).toBeUndefined()
  expect(trickplayFrame(grid, 4.999)).toEqual({ sheet: 0, column: 0, row: 0 })
  expect(trickplayFrame(grid, 5)).toEqual({ sheet: 0, column: 1, row: 0 })
  expect(trickplayFrame(grid, 20)).toEqual({ sheet: 1, column: 0, row: 0 })
  expect(trickplayFrame(grid, 999)).toEqual({ sheet: 1, column: 1, row: 0 })
})
