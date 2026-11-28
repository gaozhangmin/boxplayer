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
