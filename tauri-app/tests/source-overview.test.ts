import { expect, it } from 'vitest'
import { filterSourceOverview, mergeVisibleSourceOrder, sourceCategory } from '@/features/files/sourceOverview'

it('separates connections from shortcuts without merging identical display names or sources', () => {
  const root = { id: 'account', name: 'Movies', category: sourceCategory('aliyun', false), favorite: false }
  const shortcut = { ...root, id: 'folder', favorite: true }
  const local = { id: 'local', name: 'Movies', category: sourceCategory(undefined, true), favorite: false }
  const cards = [root, shortcut, local]
  expect(filterSourceOverview(cards, 'cloud')).toEqual({ connections: [root], favorites: [shortcut] })
  expect(filterSourceOverview(cards, 'all')).toEqual({ connections: [root, local], favorites: [shortcut] })
  expect(filterSourceOverview(cards, 'server')).toEqual({ connections: [], favorites: [] })
  expect(cards).toEqual([root, shortcut, local])
})

it.each(['smb', 'nfs', 'ftp', 'webdav', 'alist'])('places %s in network shares', provider => {
  expect(sourceCategory(provider, false)).toBe('network')
})

it.each(['emby', 'jellyfin', 'plex'])('places %s in media servers', provider => {
  expect(sourceCategory(provider, false)).toBe('server')
})

it('reorders a filtered group without moving hidden connections or favorites', () => {
  const all = ['cloud-a', 'server', 'favorite', 'cloud-b']
  expect(mergeVisibleSourceOrder(all, ['cloud-a', 'cloud-b'], ['cloud-b', 'cloud-a']))
    .toEqual(['cloud-b', 'server', 'favorite', 'cloud-a'])
  expect(all).toEqual(['cloud-a', 'server', 'favorite', 'cloud-b'])
})
