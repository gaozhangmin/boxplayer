import { describe, expect, it } from 'vitest'
import {
  buildDirectorySidecarIndex,
  isSeasonDirectoryName,
  matchDirectorySidecars,
  mergeShowAndEpisodeNfo,
  parseNfoXml,
  stableNfoSyntheticId
} from '@/features/library/nfoParser'

describe('Tauri TMM / Kodi NFO parser', () => {
  it('parses movie NFO metadata including uniqueid, rating, set, and strays', () => {
    const parsed = parseNfoXml(`
<movie>
  <title>Dune &amp; Part One</title>
  <originaltitle>Dune</originaltitle>
  <ratings><rating name="themoviedb"><value>7.8</value></rating></ratings>
  <plot>Desert epic</plot>
  <year>2021</year>
  <premiered>2021-09-15</premiered>
  <uniqueid type="tmdb">438631</uniqueid>
  <genre>Sci-Fi</genre>
  <set><name>Dune Collection</name></set>
</movie>`)
    expect(parsed).toMatchObject({
      kind: 'movie',
      tmdbId: 438631,
      title: 'Dune & Part One',
      year: '2021',
      rating: 7.8,
      genres: ['Sci-Fi'],
      collectionName: 'Dune Collection'
    })
  })

  it('rejects unsupported or invalid XML instead of treating nested metadata as a valid NFO', () => {
    expect(parseNfoXml('<unsupported><movie><title>Wrong Title</title></movie></unsupported>')).toBeNull()
    expect(parseNfoXml('<movie><title>Incomplete</title>')).toBeNull()
    expect(parseNfoXml('<!DOCTYPE movie [<!ENTITY custom "Bad">]><movie><title>&custom;</title></movie>')).toBeNull()
  })

  it('merges show and episode NFOs and assigns stable negative synthetic IDs offline', () => {
    const show = parseNfoXml(`<tvshow><title>Show Title</title><year>2024</year></tvshow>`)
    const ep = parseNfoXml(`<episodedetails><title>Pilot</title><season>1</season><episode>1</episode></episodedetails>`)
    const merged = mergeShowAndEpisodeNfo(show, ep)
    expect(merged).toMatchObject({
      kind: 'tvshow',
      title: 'Show Title',
      episodeTitle: 'Pilot',
      season: 1,
      episode: 1
    })
    expect(stableNfoSyntheticId('local|Show Title|2024')).toBeLessThan(0)
    expect(stableNfoSyntheticId('local|Show Title|2024')).toBe(stableNfoSyntheticId('local|Show Title|2024'))
  })

  it('matches sidecars across Season subdirectories', () => {
    expect(isSeasonDirectoryName('Season 1')).toBe(true)
    const parent = buildDirectorySidecarIndex([{ name: 'tvshow.nfo' }, { name: 'poster.jpg' }, { name: 'fanart.jpg' }])
    const child = buildDirectorySidecarIndex([{ name: 'E01.mkv' }, { name: 'E01.nfo' }, { name: 'E01-thumb.png' }])
    const matched = matchDirectorySidecars(child, 'E01.mkv', parent)
    expect(matched.tvshowNfo?.name).toBe('tvshow.nfo')
    expect(matched.posterFile?.name).toBe('poster.jpg')
    expect(matched.fanartFile?.name).toBe('fanart.jpg')
    expect(matched.thumbFile?.name).toBe('E01-thumb.png')
  })

  it('does not propagate episodedetails tmdbId or year into show lookup metadata', () => {
    const ep = parseNfoXml(`<episodedetails><showtitle>Gen V</showtitle><title>God U.</title><uniqueid type="tmdb">3829025</uniqueid><year>2023</year><season>1</season><episode>1</episode></episodedetails>`)
    expect(ep?.title).toBe('Gen V')
    expect(ep?.episodeTitle).toBe('God U.')
    const merged = mergeShowAndEpisodeNfo({ kind: 'tvshow', title: 'Gen V', genres: [], studios: [] }, ep)
    expect(merged?.tmdbId).toBeUndefined()
    expect(merged?.year).toBeUndefined()
  })

  it('preserves season 0 specials, accepts themoviedb uniqueid, and isolates shared movie.nfo in multi-movie folders', () => {
    const show = parseNfoXml(`<tvshow><title>Show</title><uniqueid type="themoviedb">12345</uniqueid></tvshow>`)
    const special = parseNfoXml(`<episodedetails><title>OVA 1</title><season>0</season><episode>2</episode></episodedetails>`)
    expect(show?.tmdbId).toBe(12345)
    expect(mergeShowAndEpisodeNfo(show, special)).toMatchObject({ kind: 'tvshow', season: 0, episode: 2 })

    const multi = buildDirectorySidecarIndex([
      { name: 'movie.nfo' },
      { name: 'poster.jpg' },
      { name: 'MovieA.2021.mkv' },
      { name: 'MovieA.2021.nfo' },
      { name: 'MovieB.2021.mkv' }
    ])
    const m1 = matchDirectorySidecars(multi, 'MovieA.2021.mkv', undefined, false)
    expect(m1.videoNfo?.name).toBe('MovieA.2021.nfo')
    expect(m1.movieNfo).toBeUndefined()
    expect(m1.posterFile).toBeUndefined()

    const m2 = matchDirectorySidecars(multi, 'MovieB.2021.mkv', undefined, false)
    expect(m2.videoNfo).toBeUndefined()
    expect(m2.movieNfo).toBeUndefined()
    expect(m2.posterFile).toBeUndefined()

    const single = matchDirectorySidecars(multi, 'MovieB.2021.mkv', undefined, true)
    expect(single.movieNfo?.name).toBe('movie.nfo')
    expect(single.posterFile?.name).toBe('poster.jpg')
  })
})
