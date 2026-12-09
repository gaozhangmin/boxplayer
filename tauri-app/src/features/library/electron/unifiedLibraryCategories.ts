import { seriesPreferences, expandedMovieCollections } from './seriesVersionPreferences'
import type { MediaEpisode, MediaLibraryItem, MediaSeason } from '@/features/files/electron/mediaTypes'
import { t } from '@/features/files/electron/i18n'
import { tmdbImageUrl } from '@/features/files/adapters/tmdb'
import { categoryGroupValue, categoryRoute } from '../categoryPlacement'

const FEATURED_NETWORKS = new Map<number, string>([
  [213, 'Netflix'], [453, 'Hulu'], [2552, 'Apple TV+'], [2739, 'Disney+'],
  [1024, 'Prime Video'], [3186, 'Max'], [49, 'HBO'], [67, 'Showtime'],
  [4330, 'Paramount+'], [3353, 'Peacock']
])

function networkGroup(id: number, name: string): string {
  const featured = FEATURED_NETWORKS.get(id)
  if (featured) return featured
  const aliases: Record<string, string> = {
    netflix: 'Netflix', hulu: 'Hulu', 'apple tv': 'Apple TV+', 'apple tv+': 'Apple TV+',
    'disney+': 'Disney+', 'prime video': 'Prime Video', 'amazon prime video': 'Prime Video',
    'hbo max': 'Max', max: 'Max', hbo: 'HBO', showtime: 'Showtime',
    'paramount+': 'Paramount+', peacock: 'Peacock'
  }
  return aliases[name.trim().toLowerCase()] || t('unified.other')
}

// Sidebar navigation is fixed and independent of library contents and Home visibility.
export const LIBRARY_SIDEBAR_ROUTES = [
  'playlist', 'daily', 'movies/all', 'tv/all', 'tv/mini', 'recent', 'unwatched',
  'series', 'movies/genres', 'tv/networks', 'movies/ratings', 'movies/years', 'movies/certification',
  'movies/concerts', 'movies/shorts', 'other', 'music', 'books'
] as const

export const LIBRARY_CATEGORY_IDS = ['playlist', 'series', 'recent', 'unwatched', 'daily', 'movies', 'tv', 'other', 'music', 'books'] as const
export const MOVIE_CATEGORY_IDS = ['all', 'recent', 'unwatched', 'genres', 'ratings', 'years', 'certification', 'resolution', 'concerts', 'shorts'] as const
export const TV_CATEGORY_IDS = ['all', 'recent', 'unwatched', 'mini', 'genres', 'ratings', 'years', 'certification', 'resolution', 'networks'] as const
export type LibraryCategoryId = typeof LIBRARY_CATEGORY_IDS[number]
export { LIBRARY_HOME_ROUTES, libraryHomeId } from '../categoryPlacement'

export function libraryGroupRoute(route: string, name: string) { return categoryRoute(route + '/' + encodeURIComponent(name)) }
export function libraryGroupLabel(category: string, value: string): string {
  if (category === 'networks' && value === 'network:other') return t('unified.other')
  if (category === 'ratings') {
    if (value === 'rating:top30') return t('aggregation.top30')
    if (value === 'rating:8-10') return t('aggregation.rating8To10')
    if (value === 'rating:1-4') return t('aggregation.rating1To4')
    if (/^rating:[5-7]$/.test(value)) return t('home.ratingStars', { count: value.slice(7) })
  }
  if (category === 'years') {
    if (value === 'year:newest') return t('aggregation.newest')
    if (value === 'year:earlier') return t('aggregation.earlier')
  }
  return value
}

export function libraryYearGroup(year: string) {
  const value = Number(year)
  return value >= 2020 ? '2020+' : value < 1940 ? t('aggregation.earlier') : `${Math.floor(value / 10) * 10}s`
}
export function libraryRatingGroup(rating: number) {
  return rating >= 8 ? t('aggregation.rating8To10') : rating >= 5 ? t('home.ratingStars', { count: Math.floor(rating) }) : t('aggregation.rating1To4')
}

export function libraryMediaFiles(item: MediaLibraryItem) {
  return item.type === 'tv' ? (item.seasons || []).flatMap(season => season.episodes || []).flatMap(episode => episode.driveFiles || []) : item.driveFiles
}

export function libraryResolution(item: MediaLibraryItem): string[] {
  const heights = libraryMediaFiles(item).map(file => file.height || Number(file.name.match(/\b(2160|1080|720|480)p\b/i)?.[1]) || (/\b4k\b/i.test(file.name) ? 2160 : 0))
  return [...new Set(heights.map(height => height >= 2160 ? '4K' : height >= 1080 ? '1080p' : height >= 720 ? '720p' : height > 0 ? 'SD' : ''))].filter(Boolean)
}

const compareLocale = new Intl.Collator().compare
const compareGroupName = new Intl.Collator(undefined, { numeric: true }).compare

function parseAddedTimestamp(value: string | number | Date | undefined): number {
  if (value === undefined || value === '') return Number.NEGATIVE_INFINITY
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : value.getTime()
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
}

function selectTopN<T>(items: readonly T[], limit: number, compare: (a: T, b: T) => number): T[] {
  if (items.length <= limit) return [...items].sort(compare)
  const top: T[] = []
  for (const item of items) {
    if (top.length < limit) {
      top.push(item)
      let pos = top.length - 1
      while (pos > 0 && compare(top[pos]!, top[pos - 1]!) < 0) {
        ;[top[pos - 1], top[pos]] = [top[pos]!, top[pos - 1]!]
        pos--
      }
    } else if (compare(item, top[limit - 1]!) < 0) {
      let pos = limit - 1
      while (pos > 0 && compare(item, top[pos - 1]!) < 0) {
        top[pos] = top[pos - 1]!
        pos--
      }
      top[pos] = item
    }
  }
  return top
}

function topRatedItems(items: readonly MediaLibraryItem[], limit: number): MediaLibraryItem[] {
  const rated: { item: MediaLibraryItem; rating: number }[] = []
  for (const item of items) {
    if ((item.rating ?? 0) > 0) rated.push({ item, rating: item.rating! })
  }
  return selectTopN(rated, limit, (a, b) => b.rating - a.rating).map(entry => entry.item)
}

function newestYearItems(items: readonly MediaLibraryItem[], limit: number): MediaLibraryItem[] {
  const dated: { item: MediaLibraryItem; key: string }[] = []
  for (const item of items) {
    if (item.year) dated.push({ item, key: String(item.releaseDate || item.year) })
  }
  return selectTopN(dated, limit, (a, b) => compareLocale(b.key, a.key)).map(entry => entry.item)
}

function sortByRecentAdded(items: readonly MediaLibraryItem[]): MediaLibraryItem[] {
  const dated: { item: MediaLibraryItem; time: number }[] = []
  const undated: MediaLibraryItem[] = []
  for (const item of items) {
    const time = parseAddedTimestamp(item.addedAt)
    if (Number.isFinite(time)) dated.push({ item, time })
    else undated.push(item)
  }
  dated.sort((a, b) => b.time - a.time)
  return dated.map(entry => entry.item).concat(undated)
}

export function filterLibraryCategory(items: MediaLibraryItem[], route: string, watched: (item: MediaLibraryItem) => boolean): MediaLibraryItem[] {
  const [root, category = 'all', rawValue = ''] = categoryRoute(route).split('/')
  const value = libraryGroupLabel(category, categoryGroupValue(category, decodeURIComponent(rawValue)))
  let result = expandedMovieCollections(items).filter(item =>
    root === 'movies'
      ? item.type === 'movie'
      : root === 'tv'
        ? item.type === 'tv'
        : root === 'other'
          ? item.type === 'unmatched'
          : (root === 'unwatched' || root === 'recent')
            ? (item.type === 'movie' || item.type === 'tv')
            : true
  )
  if (root === 'unwatched' || category === 'unwatched') result = result.filter(item => !watched(item))
  if (category === 'genres' && value) result = result.filter(item => item.genres.includes(value))
  if (category === 'ratings' && value) {
    if (value === t('aggregation.top30')) return topRatedItems(result, 30)
    const normalizedValue = /^\d+$/.test(value) ? libraryRatingGroup(Number(value)) : value
    result = result.filter(item => item.rating !== undefined && item.rating > 0 && item.rating <= 10 && libraryRatingGroup(item.rating) === normalizedValue)
  }
  if (category === 'years' && value) {
    if (value === t('aggregation.newest')) return newestYearItems(result, 30)
    result = result.filter(item => item.year === value || libraryYearGroup(item.year || '') === value)
  }
  if (category === 'resolution' && value) result = result.filter(item => libraryResolution(item).includes(value))
  if (category === 'certification' && value) result = result.filter(item => item.certification === value)
  if (category === 'networks' && value) result = result.filter(item => item.networks?.some(network => networkGroup(network.id, network.name) === value))
  // Unknown source metadata must not be guessed from the title or season count.
  if (category === 'mini') result = result.filter(item => item.isMiniseries === true)
  if (category === 'concerts') result = result.filter(item => item.mediaSubtype === 'concert')
  if (category === 'shorts') result = result.filter(item => item.mediaSubtype === 'short')
  if (category === 'movies') result = result.filter(item => !item.mediaSubtype || item.mediaSubtype === 'movie')
  if (root === 'recent' || category === 'recent') result = sortByRecentAdded(result)
  return result
}

export function libraryCategoryGroups(items: MediaLibraryItem[], category: string) {
  if (category === 'ratings') {
    const rated = items.filter(item => item.rating !== undefined && item.rating > 0 && item.rating <= 10)
    const groups = new Map<string, MediaLibraryItem[]>([
      [t('aggregation.top30'), topRatedItems(rated, 30)],
      [t('aggregation.rating8To10'), []], [t('home.ratingStars', { count: 7 }), []],
      [t('home.ratingStars', { count: 6 }), []], [t('home.ratingStars', { count: 5 }), []],
      [t('aggregation.rating1To4'), []]
    ])
    for (const item of rated) groups.get(libraryRatingGroup(item.rating!))!.push(item)
    return [...groups].filter(([, members]) => members.length).map(([name, members]) => ({ name, members }))
  }
  if (category === 'years') {
    const dated = items.filter(item => item.year && Number(item.year) > 0)
    const names = ['2020+', '2010s', '2000s', '1990s', '1980s', '1970s', '1960s', '1950s', '1940s', t('aggregation.earlier')]
    const groups = new Map<string, MediaLibraryItem[]>([[t('aggregation.newest'), newestYearItems(dated, 30)], ...names.map(name => [name, [] as MediaLibraryItem[]] as [string, MediaLibraryItem[]])])
    for (const item of dated) groups.get(libraryYearGroup(item.year!))!.push(item)
    return [...groups].filter(([, members]) => members.length).map(([name, members]) => ({ name, members }))
  }
  const groups = new Map<string, MediaLibraryItem[]>()
  for (const item of items) {
    if (category === 'networks' && item.type !== 'tv') continue
    const values = category === 'genres' ? item.genres : category === 'ratings' ? (item.rating === undefined ? [] : [String(Math.floor(item.rating))]) : category === 'years' ? (item.year ? [libraryYearGroup(item.year)] : []) : category === 'resolution' ? libraryResolution(item) : category === 'certification' ? (item.certification ? [item.certification] : []) : category === 'networks' ? (item.networks?.map(network => networkGroup(network.id, network.name)) || []) : []
    for (const value of new Set(values)) {
      const members = groups.get(value)
      if (members) members.push(item)
      else groups.set(value, [item])
    }
  }
  return [...groups].map(([name, members]) => ({ name, members })).sort((a, b) => {
    if (category === 'networks') {
      const other = t('unified.other')
      if ((a.name === other) !== (b.name === other)) return a.name === other ? 1 : -1
    }
    return compareGroupName(a.name, b.name)
  })
}

export function libraryMovieSeries(items: MediaLibraryItem[]) {
  if (!seriesPreferences.useTMDB) return []
  const groups = new Map<string, { id: string; title: string; members: MediaLibraryItem[]; seen: Set<string> }>()
  for (const item of items) {
    if (item.type !== 'movie' || !item.collectionId) continue
    const id = String(item.collectionId)
    let group = groups.get(id)
    if (!group) {
      group = { id, title: item.collectionName || item.name, members: [], seen: new Set<string>() }
      groups.set(id, group)
    }
    // A collection may already be stored as one aggregate item with its movies nested.
    const members = item.collectionMovies?.length ? item.collectionMovies : [item]
    for (const member of members) {
      if (group.seen.has(member.id)) continue
      group.seen.add(member.id)
      group.members.push({
        ...member,
        collectionId: item.collectionId,
        collectionName: item.collectionName,
        collectionMovies: undefined,
      })
    }
  }
  return Array.from(groups.values(), ({ id, title, members }) => ({ id, title, members }))
}

export function createLibraryMemberLookup(items: readonly MediaLibraryItem[]) {
  const byId = new Map<string, MediaLibraryItem>()
  const shows = new Map<string, MediaLibraryItem[]>()
  for (const item of items) {
    byId.set(item.id, item)
    for (const movie of item.collectionMovies ?? []) byId.set(movie.id, movie)
    if (item.type !== 'tv') continue
    const entries = shows.get(item.id)
    if (entries) entries.push(item)
    else shows.set(item.id, [item])
  }

  type EpisodeMatch = { series: MediaLibraryItem; season: MediaSeason; episode: MediaEpisode }
  const episodesByShow = new Map<string, Map<string, EpisodeMatch>>()
  function episodeMatch(id: string): EpisodeMatch | undefined {
    const episodeSeparator = id.lastIndexOf('_')
    if (episodeSeparator <= 0) return
    const seasonSeparator = id.lastIndexOf('_', episodeSeparator - 1)
    if (seasonSeparator < 0) return
    const seriesId = id.slice(0, seasonSeparator)
    const seriesItems = shows.get(seriesId)
    if (!seriesItems) return

    let matches = episodesByShow.get(seriesId)
    if (!matches) {
      matches = new Map()
      for (const series of seriesItems) {
        for (const season of series.seasons ?? []) {
          for (const episode of season.episodes ?? []) {
            const suffix = `${episode.seasonNumber}_${episode.episodeNumber}`
            if (!matches.has(suffix)) matches.set(suffix, { series, season, episode })
          }
        }
      }
      episodesByShow.set(seriesId, matches)
    }
    return matches.get(id.slice(seasonSeparator + 1))
  }

  return (ids: readonly string[]): MediaLibraryItem[] => {
    const members: MediaLibraryItem[] = []
    for (const id of ids) {
      const exact = byId.get(id)
      if (exact) {
        members.push(exact)
        continue
      }
      const match = episodeMatch(id)
      if (!match) continue
      const { series, season, episode } = match
      members.push({
        ...series, id, parentId: series.id, type: 'unmatched',
        name: `${series.name} · S${episode.seasonNumber}E${episode.episodeNumber}${episode.name ? ` ${episode.name}` : ''}`,
        posterUrl: season.posterPath ? tmdbImageUrl(season.posterPath) : series.posterUrl,
        seasons: [{ ...season, episodes: [episode] }], driveFiles: episode.driveFiles,
      })
    }
    return members
  }
}

export function libraryPlaylistMembers(items: MediaLibraryItem[], ids: string[]): MediaLibraryItem[] {
  return ids.length ? createLibraryMemberLookup(items)(ids) : []
}
