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

it('handles Batches 2 through 4 scraping root causes cleanly', () => {
  const paw = mediaFileNormalizer.normalize('01.mp4', '/剧集/W 汪汪队立大功国语版/第8季央配/01.mp4')
  expect(paw).toMatchObject({ seasonNumber: 8, episodeNumber: 1 })
  expect(paw.searchTitles).toContain('汪汪队立大功')

  const dora = mediaFileNormalizer.normalize('哆啦A梦：大雄与翼之勇者 Eiga Doraemon Nobita&#39;s Winged Braves 2003.mp4')
  expect(dora.releaseYear).toBe(2003)
  expect(dora.searchTitles).toContain('哆啦a梦：大雄与翼之勇者')
  expect(dora.searchTitles).toContain('eiga doraemon nobita s winged braves')

  const noryang = mediaFileNormalizer.normalize('露梁海战.노량 죽음의 바다.2023.1080p.mp4')
  expect(noryang.searchTitles).toContain('露梁海战')

  const alienoid2 = mediaFileNormalizer.normalize('外星+人2.외계+인.2부.2024.1080p.mp4')
  expect(alienoid2.searchTitles).toContain('外星人2')

  const okiku = mediaFileNormalizer.normalize('Worlds of Okiku / 世界的阿菊.せかいのおきく.2023.1080p.mp4')
  expect(okiku.searchTitles).toContain('世界的阿菊')
  expect(okiku.searchTitles).toContain('worlds of okiku')

  expect(mediaFileNormalizer.normalize('混凝土乌托邦【小玩剧译制版本】.2023.1080p.mp4')).toMatchObject({ searchTitle: '混凝土乌托邦', releaseYear: 2023 })
  expect(mediaFileNormalizer.normalize('勿言推理 电影版.应逃山猪字幕.2023.1080p.mp4')).toMatchObject({ searchTitle: '勿言推理 电影版', releaseYear: 2023 })
  expect(mediaFileNormalizer.normalize('[2024韩影][破墓][1080p][小玩剧].mp4')).toMatchObject({ searchTitle: '破墓', releaseYear: 2024 })
  expect(mediaFileNormalizer.normalize('Alienoid.2022.KOREAN.1080p.WEB-DL.H264.AAC-Zero.mkv')).toMatchObject({ searchTitle: 'alienoid', releaseYear: 2022 })
  expect(mediaFileNormalizer.normalize('No.71｜鬼玩人3.1992.DC.加长版.1080p.mkv')).toMatchObject({ searchTitle: '鬼玩人3', releaseYear: 1992 })
  expect(mediaFileNormalizer.normalize('The Protector 2005 Ultimate Edition 1080p BluRay 4audio x264-Kingboot@beAst.mkv')).toMatchObject({ searchTitle: 'the protector', releaseYear: 2005 })
  expect(mediaFileNormalizer.normalize('Blade Runner 1982 Special Edition 1080p.mkv')).toMatchObject({ searchTitle: 'blade runner', releaseYear: 1982 })
  expect(mediaFileNormalizer.normalize('No.07｜月光光心慌慌.中字.720p.mp4', '/Movies/No.07｜月光光心慌慌.中字.1978.720p/No.07｜月光光心慌慌.中字.720p.mp4')).toMatchObject({ searchTitle: '月光光心慌慌', releaseYear: 1978 })

  const loneWolf = mediaFileNormalizer.normalize('孤狼1.mp4', '/Movies/孤狼之血/孤狼1.mp4')
  expect(loneWolf.searchTitles).toContain('孤狼之血')

  const wicker = mediaFileNormalizer.normalize('No.58｜异j徒.1973.1080p.mp4', '/Movies/异教徒 (1973)/No.58｜异j徒.1973.1080p.mp4')
  expect(wicker.searchTitles).toContain('异教徒')

  const unrelated = mediaFileNormalizer.normalize('Dune.2021.mkv', '/Movies/Alien/Dune.2021.mkv')
  expect(unrelated.searchTitle).toBe('dune')
  expect(unrelated.searchTitles ?? ['dune']).not.toContain('alien')

  expect(mediaFileNormalizer.normalize('Hoshikuzu Telepath 01.mkv')).toMatchObject({ searchTitle: 'hoshikuzu telepath', seasonNumber: 1, episodeNumber: 1 })
  expect(mediaFileNormalizer.normalize('Arknights：Perish in Frost 01.mkv')).toMatchObject({ searchTitle: 'arknights：perish in frost', seasonNumber: 1, episodeNumber: 1 })
  expect(mediaFileNormalizer.normalize('Rurouni.Kenshin.The.Beginning.2021.BluRay.1080p.10bit.TrueHD.7.1.x265-beAst.mkv')).toMatchObject({ searchTitle: 'rurouni kenshin the beginning', releaseYear: 2021 })
  expect(mediaFileNormalizer.normalize('Rurouni.Kenshin.The.Final.2021.BluRay.1080p.10bit.TrueHD(Atmos).7.1.x265-beAst.mkv')).toMatchObject({ searchTitle: 'rurouni kenshin the final', releaseYear: 2021 })
  expect(mediaFileNormalizer.normalize('My.Show.S00E01.Special.1080p.mkv', '/TV/My Show/Season 0/My.Show.S00E01.Special.1080p.mkv')).toMatchObject({ seasonNumber: 0, episodeNumber: 1 })
  expect(mediaFileNormalizer.normalize('My.Show.0x04.Special.mkv')).toMatchObject({ seasonNumber: 0, episodeNumber: 4 })
})
