import { expect, it } from 'vitest'
import { mediaFileNormalizer } from '@/features/library/mediaFileNormalizer'

it.each([
  ['For the Birds (2000).mkv', 'for the birds'],
  ['鸟！鸟！鸟！ (2000).mkv', '鸟！鸟！鸟！'],
  ['For the Birds [2000].mkv', 'for the birds'],
  ['For the Birds（2000）.mkv', 'for the birds'],
])('separates bracketed year from the metadata search title: %s', (fileName, title) => {
  expect(mediaFileNormalizer.normalize(fileName)).toMatchObject({ searchTitle: title, releaseYear: 2000 })
})

it('preserves immediate parent dir without extension and handles folder/season/bilingual cases', () => {
  expect(mediaFileNormalizer.normalize(
    '13 - Peppa\'s Christmas.avi',
    '【英语版】小猪佩奇第四季【公众号：手机软件资源局】'
  )).toMatchObject({ searchTitle: '小猪佩奇', seasonNumber: 4, episodeNumber: 13 })

  expect(mediaFileNormalizer.normalize(
    '01.mp4',
    '/所有文件/爱情公寓S05 4K（2020）(全36集)'
  )).toMatchObject({ searchTitle: '爱情公寓', seasonNumber: 5, episodeNumber: 1, releaseYear: undefined })

  expect(mediaFileNormalizer.normalize(
    'Paw.Patrol.S01E44E45.Pups.Save.Ryder.1080p.mkv'
  )).toMatchObject({ searchTitle: 'paw patrol', seasonNumber: 1, episodeNumber: 44, episodeNumbers: [44, 45] })

  const split = mediaFileNormalizer.normalize('异形2.Aliens.1986.mkv')
  expect(split.searchTitles).toContain('aliens')
})
