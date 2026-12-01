import { describe, expect, it } from 'vitest'
import { applyFileSourceOrder, compareFileSourceCards, isFavoriteFileSourceKey, reorderFileSourceIds } from '../fileSourceOrder'

describe('file source drag ordering', () => {
  it('moves in both directions without mutating the original order', () => {
    const ids = ['folder:a', 'server:b', 'folder:c']
    expect(reorderFileSourceIds(ids, 'folder:a', 'folder:c')).toEqual(['server:b', 'folder:c', 'folder:a'])
    expect(reorderFileSourceIds(ids, 'folder:c', 'folder:a')).toEqual(['folder:c', 'folder:a', 'server:b'])
    expect(ids).toEqual(['folder:a', 'server:b', 'folder:c'])
  })
  it('ignores missing and identical targets', () => {
    const ids = ['a', 'b']
    expect(reorderFileSourceIds(ids, 'missing', 'a')).toEqual(ids)
    expect(reorderFileSourceIds(ids, 'a', 'missing')).toEqual(ids)
    expect(reorderFileSourceIds(ids, 'a', 'a')).toEqual(ids)
    expect(reorderFileSourceIds(ids, 'a', 'a')).not.toBe(ids)
  })
  it('preserves covers and unrelated overrides while saving contiguous positions', () => {
    const overrides = { a: { cover: 'https://example.com/cover.jpg', order: 8 }, other: { order: 9 } }
    expect(applyFileSourceOrder(overrides, ['b', 'a'])).toEqual({ a: { cover: 'https://example.com/cover.jpg', order: 1 }, b: { order: 0 }, other: { order: 9 } })
    expect(overrides.a.order).toBe(8)
  })
  it('places favorite entries ahead of cloud, network share, and media server sources by default while honoring manual order', () => {
    expect(isFavoriteFileSourceKey('folder:1')).toBe(true)
    expect(isFavoriteFileSourceKey('server-folder:s1:f1')).toBe(true)
    expect(isFavoriteFileSourceKey('server-category:home-entry/1')).toBe(true)
    expect(isFavoriteFileSourceKey('root:webdav:1')).toBe(false)
    expect(isFavoriteFileSourceKey('server:s1')).toBe(false)

    const cards = [
      { key: 'root:aliyun:1', title: 'AA Aliyun' },
      { key: 'server:emby-1', title: 'AA Emby' },
      { key: 'root:webdav:1', title: 'AA WebDAV' },
      { key: 'folder:fav-z', title: 'Z-Folder Fav' },
      { key: 'server-folder:emby-1:sec', title: 'M-Server Fav' },
    ]
    const asc = [...cards].sort((a, b) => compareFileSourceCards(a, b, {}, false))
    expect(asc.map(c => c.key)).toEqual(['server-folder:emby-1:sec', 'folder:fav-z', 'root:aliyun:1', 'server:emby-1', 'root:webdav:1'])
    const desc = [...cards].sort((a, b) => compareFileSourceCards(a, b, {}, true))
    expect(desc.map(c => c.key)).toEqual(['folder:fav-z', 'server-folder:emby-1:sec', 'root:webdav:1', 'server:emby-1', 'root:aliyun:1'])

    const manual = [...cards].sort((a, b) => compareFileSourceCards(a, b, { 'root:webdav:1': { order: 0 }, 'folder:fav-z': { order: 1 } }, false))
    expect(manual.slice(0, 2).map(c => c.key)).toEqual(['root:webdav:1', 'folder:fav-z'])
  })
})
