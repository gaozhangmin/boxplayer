import { serverIdentity } from './identity'
import type { Account, SourceEntry } from '../sources/contracts'
import { endpoint, json, request } from '../sources/transport'
import { mediaServerAccount, serverItemId } from '../sources/playlists'

export type StreamKind = 'video' | 'audio' | 'subtitle'
export interface StreamChoice { index?: number; ordinal: number; externalId?: string; disabled?: boolean }
export type StreamSelection = Partial<Record<StreamKind, StreamChoice>>
export interface MediaInfoCard { id: string; kind: StreamKind; title: string; rows: {label:string;value:string}[]; selected?: boolean; choice: StreamChoice }
export interface ServerVersion {id:string;title:string;filePath?:string;fileLabel?:string;mediaInfoCards:MediaInfoCard[]}

function streamCards(source: Record<string, any>, plex: boolean): MediaInfoCard[] {
  const streams = plex ? source.Part?.[0]?.Stream || [] : source.MediaStreams || []
  const kinds = ['video', 'audio', 'subtitle'] as const
  return kinds.flatMap((kind, type) => {
    let embeddedCount = 0
    return streams.filter((stream: any) => plex ? Number(stream.streamType) === type + 1 : stream.Type?.toLowerCase() === kind).map((stream: any, i: number) => {
      const index = stream.Index ?? stream.index
      const external = kind === 'subtitle' && (plex ? !!stream.key : stream.IsExternal === true)
      const externalId = plex ? stream.id : index
      const choice: StreamChoice = external
        ? { ordinal: 0, externalId: externalId == null ? '' : String(externalId) }
        : { ordinal: embeddedCount++, index: Number.isInteger(index) && index >= 0 ? index : undefined }
      const flag = (value: unknown) => typeof value === 'boolean' ? value ? '是' : '否' : undefined
      const width = stream.Width ?? stream.width, height = stream.Height ?? stream.height
      const frameRate = Number(stream.RealFrameRate || stream.AverageFrameRate || stream.frameRate)
      const bitrate = stream.BitRate ?? (stream.bitrate == null ? undefined : Number(stream.bitrate) * 1000) ?? (kind === 'video' ? source.Bitrate : undefined)
      const sampleRate = stream.SampleRate ?? stream.samplingRate
      const rows = [
        ['序号', index], ['语言', stream.Language ?? stream.language], ['Codec', stream.Codec ?? stream.codec],
        ...(kind === 'video' ? [
          ['分辨率', width && height ? `${width} × ${height}` : undefined],
          ['帧率', frameRate > 0 ? frameRate.toFixed(3) : undefined],
          ['Video range', stream.VideoRange ?? stream.videoRange], ['配置', stream.Profile ?? stream.profile],
          ['Level', stream.Level ?? stream.level], ['Bit depth', stream.BitDepth ?? stream.bitDepth],
          ['Pixel format', stream.PixelFormat ?? stream.pixelFormat], ['Aspect ratio', stream.AspectRatio ?? stream.aspectRatio],
          ['Interlaced', flag(stream.IsInterlaced)], ['Color primaries', stream.ColorPrimaries ?? stream.colorPrimaries],
          ['Color space', stream.ColorSpace ?? stream.colorSpace], ['Color transfer', stream.ColorTransfer ?? stream.colorTrc]
        ] : kind === 'audio' ? [
          ['布局', stream.ChannelLayout ?? stream.audioChannelLayout], ['Channels', stream.Channels ?? stream.channels],
          ['Audio sample', sampleRate ? `${sampleRate} Hz` : undefined]
        ] : [['强制', flag(stream.IsForced ?? stream.forced)]]),
        ['比特率', bitrate > 0 ? `${(bitrate / 1000).toFixed(0)} kbps` : undefined],
        ['默认', flag(stream.IsDefault ?? stream.default)], ['外部', flag(stream.IsExternal ?? (plex ? external : undefined))]
      ].filter(([, value]) => value != null && value !== '').map(([label, value]) => ({ label: String(label), value: String(value) }))
      return {
        id: `${kind}:${i}`, kind, choice, rows,
        title: stream.DisplayTitle || stream.displayTitle || stream.Title || stream.title || stream.Codec || stream.codec || '媒体轨道',
        selected: kind === 'video' ? i === 0 : !!(stream.IsDefault ?? stream.default ?? stream.selected)
      }
    })
  })
}

function mediaVersions(row: Record<string, any>, plex: boolean): ServerVersion[] {
  const sources = plex ? row.Media || [] : row.MediaSources || []
  const fallback = !plex && sources.length <= 1 && ['Movie','Episode','Video','MusicVideo'].includes(row.Type) && typeof row.Path === 'string' && row.Path.trim() ? row.Path : undefined
  return (sources.length ? sources : fallback ? [{ Id: '' }] : []).map((source: any, index: number) => {
    const path = plex ? source.Part?.[0]?.file : source.Path?.trim() || fallback
    return {
      id: String(plex ? source.id ?? source.Part?.[0]?.key ?? '' : source.Id),
      title: source.Name || [source.videoResolution ? source.videoResolution + 'p' : '', source.Container || source.container, source.videoCodec].filter(Boolean).join(' · ') || '版本 ' + (index + 1),
      filePath: path, fileLabel: path?.split(/[\\/]/).at(-1), mediaInfoCards: streamCards(source, plex)
    }
  }).filter((source: ServerVersion) => !plex || source.id !== '')
}
export interface ServerItem extends SourceEntry {
  externalLinks?:{title:string;url:string}[];
  birthday?:string;birthPlace?:string;deathDate?:string;
  versions?:ServerVersion[];criticRating?:number;
  backdropPath?:string;logoPath?:string;duration?:number;resumePosition?:number;progress?:number;height?:number;childCount?:number;
  tmdbId?: number; imdbId?: string; parentId?: string; libraryType?: string; people?: ServerPerson[]; kind: string; overview: string; year?: string; rating?: number; watched: boolean; imagePath?: string
  genres: string[]; studios: string[]; season?: number; episode?: number; sortValues?: Partial<Record<keyof typeof sortFields, string | number>>
}
export interface ServerPerson { id: string; name: string; role?: string; imagePath?: string }
export function isServerPlaylistCandidate(item: ServerItem) {
  return item.playable || ['series', 'show', 'season'].includes(item.kind)
}

export type Category = 'all' | 'movies' | 'shows' | 'collections' | 'playlists' | 'resume' | 'nextup' | 'latest' | 'favorites' | 'music'
export interface BrowseRoute { kind: 'home' | 'root' | 'category' | 'children' | 'detail' | 'search' | 'person'; title: string; id?: string; category?: Category; query?: string; favoriteType?: string; facet?: 'genre' | 'studio' | 'year' | 'certification' | 'rating' | 'network'; value?: string; personId?: string; libraryId?: string; seriesId?: string }
export const categories: { id: Category; title: string }[] = [
  { id: 'all', title: '所有视频' }, { id: 'movies', title: '电影' }, { id: 'shows', title: '电视剧' },
  { id: 'collections', title: '合集' }, { id: 'playlists', title: '播放列表' },
  { id: 'resume', title: '继续观看' }, { id: 'nextup', title: '接下来观看' }, { id: 'latest', title: '最近添加' }
]
export const favoriteTypes = ['Series', 'Episode', 'Movie', 'Video', 'BoxSet', 'Playlist', 'Person']
export const sortFields = {
 premiereDate: ['首映日期', 'PremiereDate', 'originallyAvailableAt'], title: ['名称', 'Name', 'titleSort'], createdAt: ['创建日期', 'DateCreated', 'addedAt'],
 rating: ['社区评分', 'CommunityRating', 'audienceRating'], criticRating: ['评论家评分', 'CriticRating', 'rating'], runtimeMinutes: ['时长', 'Runtime', 'duration'],
 year: ['制作年份', 'ProductionYear', 'year'], playCount: ['播放次数', 'PlayCount', 'viewCount'], sortName: ['排序名称', 'SortName', 'titleSort'],
 addedAt: ['添加日期', 'DateCreated', 'addedAt'], random: ['随机', 'SortName', 'titleSort'], videoBitrate: ['视频码率', 'VideoBitRate', 'titleSort'],
 airTime: ['播出时间', 'AirTime', 'titleSort'], studio: ['工作室', 'Studio', 'studio.titleSort'], artist: ['艺术家', 'Artist', 'titleSort'],
 officialRating: ['搜索评分', 'OfficialRating', 'contentRating'], seriesTitle: ['系列名称', 'SeriesSortName', 'titleSort'],
 seriesDatePlayed: ['系列观看日期', 'SeriesDatePlayed', 'lastViewedAt'], airOrder: ['播出顺序', 'AiredEpisodeOrder', 'titleSort']
} as const
export function randomRank(id: string, seed: number) { let hash = seed | 0; for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619); hash ^= hash >>> 16; hash = Math.imul(hash, 0x45d9f3b); return (hash ^ hash >>> 16) >>> 0 }

export interface BrowseOptions { offset?: number; limit?: number; sort?: keyof typeof sortFields; descending?: boolean; type?: string; genre?: string; studio?: string; year?: string; certification?: string; watched?: string; minRating?: string; maxRating?: string; signal?: AbortSignal }
const enc = encodeURIComponent
const videoKinds = new Set(['movie', 'series', 'show', 'season', 'episode', 'video', 'clip', 'musicvideo', 'boxset', 'collection', 'playlist', 'person', 'folder', 'collectionfolder', 'userview'])
function publicRating(value: unknown, maximum: number) {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined
  const score = Number(value)
  return Number.isFinite(score) && score > 0 && score <= maximum ? score : undefined
}
function plexPublicRating(row: Record<string, any>, type: 'audience' | 'critic', fallback: unknown) {
  const ratings = Array.isArray(row.Rating) ? row.Rating : []
  for (const rating of ratings) {
    if (rating?.type !== type) continue
    const score = publicRating(rating.value, 10)
    if (score !== undefined) return score
  }
  return publicRating(fallback, 10)
}

function plexNonnegativeInteger(value: unknown) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= 0 ? number : undefined
}

export function normalizeItem(row: Record<string, any>, plex: boolean, root = false): ServerItem {
  const kind = root ? 'folder' : String(plex ? row.type || '' : row.Type || '').toLowerCase()
  const rawId = String(plex ? row.ratingKey ?? row.key : row.Id)
  const id = root && plex ? `section:${rawId}` : kind === 'playlist' ? `playlist:${rawId}` : rawId
  const rating = plex ? plexPublicRating(row, 'audience', row.audienceRating) : publicRating(row.CommunityRating, 10)
  const plexCritic = plex ? plexPublicRating(row, 'critic', row.rating) : undefined
  const criticRating = plex ? (plexCritic === undefined ? undefined : plexCritic * 10) : publicRating(row.CriticRating, 100)
  const primaryTag = row.ImageTags?.Primary || row.PrimaryImageTag
  const thumbTag = root && row.ImageTags?.Thumb
  const plexDuration = plex ? plexNonnegativeInteger(row.duration) ?? 0 : 0
  const plexOffset = plex ? Math.min(plexNonnegativeInteger(row.viewOffset) ?? 0, plexDuration) : 0
  return { id, ...serverIdentity(row, plex), parentId: (plex ? row.parentRatingKey : row.SeasonId || row.ParentId)?.toString(), libraryType: root ? String(plex ? row.type : row.CollectionType || '') : undefined, people: (plex ? [...(row.Role || []), ...(row.Director || []), ...(row.Writer || [])] : row.People || []).filter((p: any) => plex ? p.id != null || p.key : p.Id).map((p: any) => ({ id: String(plex ? p.id ?? p.key : p.Id), name: String(plex ? p.tag : p.Name), role: plex ? p.role : p.Role || p.Type, imagePath: plex ? p.thumb : p.PrimaryImageTag ? `Items/${enc(p.Id)}/Images/Primary?maxWidth=180&tag=${enc(p.PrimaryImageTag)}` : undefined })), name: String(plex ? row.title : row.Name), kind, serverType: kind, size: Number(plex?row.Media?.[0]?.Part?.[0]?.size||0:row.MediaSources?.[0]?.Size||row.Size||0),
    isDirectory: root || ['show', 'series', 'season', 'folder', 'collectionfolder', 'userview', 'boxset', 'collection', 'playlist'].includes(kind),
    playable: ['movie', 'episode', 'video', 'clip', 'musicvideo'].includes(kind),
    overview: String((plex ? row.summary : row.Overview) || ''), year: String((plex ? row.year : row.ProductionYear) || '') || undefined,
    rating, watched: plex ? Number(row.viewCount || 0) > 0 : !!row.UserData?.Played,
    favorite: plex ? Number(row.userRating || 0) >= 9 : !!row.UserData?.IsFavorite,
    imagePath: plex ? row.thumb : primaryTag ? `Items/${enc(rawId)}/Images/Primary?maxWidth=${root ? 1200 : 400}&tag=${enc(primaryTag)}` : thumbTag ? `Items/${enc(rawId)}/Images/Thumb?maxWidth=1200&tag=${enc(thumbTag)}` : undefined,
    externalLinks:((row.ExternalUrls||[]).map((link:any)=>({title:link.Name||'外部链接',url:link.Url})).filter((link:any)=>{try{const url=new URL(link.url);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password}catch{return false}})),
    birthday:row.PremiereDate?.slice(0,10),birthPlace:row.ProductionLocations?.[0],deathDate:row.EndDate?.slice(0,10),
    versions:mediaVersions(row,plex),criticRating,
    backdropPath:plex?row.art:row.BackdropImageTags?.[0]?`Items/${enc(rawId)}/Images/Backdrop?maxWidth=1920&tag=${enc(row.BackdropImageTags[0])}`:undefined,
    logoPath:!plex&&row.ImageTags?.Logo?`Items/${enc(rawId)}/Images/Logo?tag=${enc(row.ImageTags.Logo)}`:undefined,
    duration:plex?plexDuration/1000:Number(row.RunTimeTicks||0)/10000000,
    resumePosition: plex ? plexOffset / 1000 : Number(row.UserData?.PlaybackPositionTicks || 0) / 10000000,
    progress:plex?(plexDuration?plexOffset/plexDuration*100:0):(row.RunTimeTicks?Number(row.UserData?.PlaybackPositionTicks||0)/row.RunTimeTicks*100:0),
    height:plex?row.Media?.[0]?.height:row.MediaSources?.[0]?.MediaStreams?.find((stream:any)=>stream.Type==='Video')?.Height,
    childCount:plex?row.leafCount:row.ChildCount,
    genres: plex ? (row.Genre || []).map((g: any) => g.tag) : row.Genres || [],
    studios: plex ? row.studio ? [row.studio] : [] : (row.Studios || []).map((s: any) => s.Name),
    season: plex ? row.parentIndex : row.ParentIndexNumber, episode: plex ? row.index : row.IndexNumber,
    sortValues: { title: plex ? row.title : row.Name, sortName: plex ? row.titleSort || row.title : row.SortName || row.Name,
      premiereDate: plex ? row.originallyAvailableAt : row.PremiereDate, createdAt: plex ? row.addedAt : row.DateCreated, addedAt: plex ? row.addedAt : row.DateCreated,
      rating, criticRating, runtimeMinutes: plex ? plexDuration || undefined : row.RunTimeTicks,
      year: plex ? row.year : row.ProductionYear, playCount: plex ? row.viewCount : row.UserData?.PlayCount, videoBitrate: plex ? row.Media?.[0]?.bitrate : row.MediaSources?.[0]?.Bitrate,
      airTime: plex ? undefined : row.AirTime, studio: plex ? row.studio : row.Studios?.[0]?.Name, artist: plex ? row.Artist?.[0]?.tag : row.Artists?.[0],
      officialRating: plex ? row.contentRating : row.OfficialRating, seriesTitle: plex ? row.grandparentTitle || row.parentTitle : row.SeriesName,
      seriesDatePlayed: plex ? plexNonnegativeInteger(row.lastViewedAt) || undefined : row.UserData?.LastPlayedDate,
      airOrder: plex ? row.parentIndex == null || row.index == null ? undefined : row.parentIndex * 100000 + row.index : row.ParentIndexNumber == null || row.IndexNumber == null ? undefined : row.ParentIndexNumber * 100000 + row.IndexNumber } }
}
export interface ServerPage { items: ServerItem[]; nextOffset?: number; total?: number }
type PageRequest = Pick<BrowseOptions, 'offset' | 'limit' | 'signal'>
type PlexCatalogSnapshot = { items?: ServerItem[] }

export function isPlexAggregate(account: Account, route: BrowseRoute) {
  return account.providerId === 'plex' && route.kind === 'category' && !route.id && !route.personId
    && !['playlists', 'resume', 'nextup', 'favorites'].includes(route.category || '')
}

function usesPlexRecentPrefix(route: BrowseRoute, options: BrowseOptions) {
  return route.category === 'latest' && (!options.sort || options.sort === 'addedAt') && options.descending !== false
}

/** A complete Plex merge belongs to one browsing session, with fixed connection, route and filters. */
export function createPlexCatalogPager(account: Account, route: BrowseRoute, options: Omit<BrowseOptions, keyof PageRequest> = {}) {
  if (!isPlexAggregate(account, route) || usesPlexRecentPrefix(route, options)) return
  const owner = { ...account }
  const target = { ...route }
  const filters = { ...options }
  const snapshot: PlexCatalogSnapshot = {}
  return ({ offset, limit, signal }: PageRequest = {}) =>
    readServerPage(owner, target, { ...filters, offset, limit, signal }, snapshot)
}

export function browseServer(account: Account, route: BrowseRoute, options: BrowseOptions = {}, plexLibraries?: readonly ServerItem[]): Promise<ServerPage> {
  return readServerPage(account, route, options, undefined, plexLibraries)
}

async function readServerPage(account: Account, route: BrowseRoute, options: BrowseOptions, snapshot?: PlexCatalogSnapshot, plexLibraries?: readonly ServerItem[]): Promise<ServerPage> {
  mediaServerAccount(account)
  const offset = options.offset ?? 0, limit = options.limit ?? 60
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('分页参数无效')
  options.signal?.throwIfAborted()
  options = { ...options, ...(route.value ? route.facet === 'genre' ? { genre: route.value } : ['studio', 'network'].includes(route.facet || '') ? { studio: route.value } : route.facet === 'year' ? { year: route.value } : route.facet === 'certification' ? { certification: route.value } : route.facet === 'rating' ? { minRating: route.value, maxRating: String(Number(route.value) + 0.999) } : {} : {}) }
  const plex = account.providerId === 'plex', root = route.kind === 'root', category = route.category
  // Plex has section-scoped catalogs. Merge video sections instead of guessing /library/all.
  if (isPlexAggregate(account, route)) {
    if (snapshot?.items) return slicePlexCatalog(snapshot.items, offset, limit)
    const libraries = plexLibraries ?? (await browseServer(account, { kind: 'root', title: '' }, { signal: options.signal })).items
    options.signal?.throwIfAborted()
    const types = category === 'movies' ? ['movie'] : category === 'shows' ? ['show'] : ['movie', 'show', 'video']
    const selected = libraries.filter(item => types.includes(item.libraryType || ''))
    if (usesPlexRecentPrefix(route, options)) {
      return browsePlexRecent(account, route, selected, options, offset, limit)
    }
    const merged = new Map<string, ServerItem>()
    for (const library of selected) {
      const items = await allServerItems(account, { ...route, id: library.id }, options)
      options.signal?.throwIfAborted()
      for (const item of items) merged.set(item.id, item)
    }
    const sort = options.sort || (category === 'latest' ? 'addedAt' : 'sortName')
    const descending = options.descending ?? category === 'latest'
    const ordered = [...merged.values()].sort((a, b) => compareItems(a, b, sort, descending))
    if (snapshot) snapshot.items = ordered
    return slicePlexCatalog(ordered, offset, limit)
  }
  const sort = sortFields[options.sort || (category === 'latest' ? 'addedAt' : 'sortName')]
  const descending = options.descending ?? category === 'latest'
  const q = new URLSearchParams(plex ? { 'X-Plex-Container-Start': String(offset), 'X-Plex-Container-Size': String(limit), sort: `${sort[2]}:${descending ? 'desc' : 'asc'}`, includeGuids: '1', includeMeta: '1' } : {
    StartIndex: String(offset), Limit: String(limit), EnableUserData: 'true', Fields: 'ProviderIds,Overview,Genres,Studios,Artists,DateCreated,SortName,CommunityRating,CriticRating,OfficialRating,ProductionYear,PremiereDate,MediaSources,SeriesName,AirTime,PrimaryImageAspectRatio', SortBy: sort[1] === 'SortName' ? 'SortName' : `${sort[1]},SortName`, SortOrder: descending ? 'Descending' : 'Ascending'
  })
  let path = ''
  if (plex) {
    if (category === 'favorites') throw new Error('Plex 不支持服务器收藏分类')
    if (root) path = 'library/sections'
    else if (route.personId) path = `library/people/${enc(route.personId)}/media`
    else if (route.kind === 'search') { path = 'hubs/search'; q.set('query', route.query || ''); q.set('limit', '100'); q.set('includeExternalMedia', '0') }
    else if (category === 'playlists') { path = 'playlists'; q.set('playlistType', 'video') }
    else if (category === 'resume') path = 'hubs/home/continueWatching'
    else if (category === 'nextup') path = 'library/onDeck'
    else if (route.id?.startsWith('playlist:')) path = `playlists/${enc(serverItemId(route.id))}/items`
    else if (route.id?.startsWith('section:')) path = `library/sections/${enc(route.id.slice(8))}/${category === 'collections' ? 'collections' : 'all'}`
    else if (route.id) path = `library/metadata/${enc(route.id)}/children`
    else throw new Error('Plex 浏览缺少媒体库范围')
    const type = options.type || (category === 'movies' ? 'Movie' : category === 'shows' ? 'Series' : category === 'collections' ? 'BoxSet' : '')
    const types: Record<string, string> = { Movie: '1', Series: '2', Season: '3', Episode: '4', BoxSet: '18', Video: '12' }
    if (types[type]) q.set('type', types[type])
    if (category === 'music') q.set('type', '10')
    if (route.id?.startsWith('section:')) {
      for (const key of ['genre', 'studio'] as const) if (options[key] && !/^\d+$/.test(options[key]!)) {
        const data = await json<Record<string,any>>(account,'GET',endpoint(account,`library/sections/${enc(route.id.slice(8))}/${key}`), undefined, JSON.parse, {}, options.signal)
        const found = data.MediaContainer?.Directory?.find((entry: any) => (entry.title || entry.tag) === options[key])
        if (!found) return { items: [], total: 0 }
        options = { ...options, [key]: String(found.key) }
      }
    }
    for (const [key, value] of Object.entries({ genre: options.genre, studio: options.studio, year: options.year, contentRating: options.certification, 'rating>': options.minRating, 'rating<': options.maxRating, unwatched: options.watched === 'yes' ? '0' : options.watched === 'no' ? '1' : undefined })) if (value) q.set(key, value)
  } else {
    path = `Users/${enc(account.userId!)}/Items`
    if (root) path = `Users/${enc(account.userId!)}/Views`
    else if (category === 'resume') path += '/Resume'
    else if (category === 'nextup') { path = 'Shows/NextUp'; q.set('UserId', account.userId!) }
    else if (route.id?.startsWith('playlist:')) { path = `Playlists/${enc(serverItemId(route.id))}/Items`; q.set('UserId', account.userId!) }
    else if (route.id) q.set('ParentId', route.id)
    if (route.kind === 'category' || route.kind === 'search') {
      if (category !== 'nextup') {
        q.set('Recursive', 'true')
        q.set('IncludeItemTypes', options.type || (category === 'movies' ? 'Movie' : category === 'shows' ? 'Series' : category === 'collections' ? 'BoxSet' : category === 'playlists' ? 'Playlist' : category === 'favorites' ? route.favoriteType || 'Movie,Series,Episode,Video,BoxSet,Playlist' : route.kind === 'search' ? 'Movie,Series,Season,Episode,Video,BoxSet,Playlist,Person' : 'Movie,Series,Video'))
        if (category === 'music') q.set('IncludeItemTypes', 'Audio')
      }
    }
    if (category === 'resume') q.set('IncludeItemTypes', 'Movie,Episode')
    if (category === 'favorites') { q.set('IsFavorite', 'true'); if (route.favoriteType === 'Person') { path = 'Persons'; q.delete('IncludeItemTypes'); q.set('UserId', account.userId!) } }
    if (route.kind === 'search') q.set('SearchTerm', route.query || '')
    if (route.personId) q.set('PersonIds', route.personId)
    for (const [key, value] of Object.entries({ Genres: options.genre, Studios: options.studio, Years: options.year, OfficialRatings: options.certification, MinCommunityRating: options.minRating, MaxCommunityRating: options.maxRating, IsPlayed: options.watched === 'yes' ? 'true' : options.watched === 'no' ? 'false' : undefined })) if (value) q.set(key, value)
  }
  let data: Record<string, any> | undefined
  if (!plex && route.kind === 'children' && route.seriesId && route.id) {
    const epQuery = new URLSearchParams(q)
    epQuery.delete('ParentId')
    epQuery.set('UserId', account.userId!)
    epQuery.set('SeasonId', serverItemId(route.id))
    try {
      const epData = await json<Record<string, any>>(account, 'GET', endpoint(account, `Shows/${enc(serverItemId(route.seriesId))}/Episodes?${epQuery}`), undefined, JSON.parse, {}, options.signal)
      if (Array.isArray(epData?.Items) && epData.Items.length > 0) data = epData
    } catch (cause) {
      if (options.signal?.aborted) throw cause
    }
  }
  if (!data) {
    data = await json<Record<string, any>>(account, 'GET', endpoint(account, root ? path : `${path}?${q}`), undefined, JSON.parse, {}, options.signal)
  }
  const container = plex ? data.MediaContainer : data
  if (!container || typeof container !== 'object') throw new Error('服务器列表响应无效')
  const rows = plex ? root ? container.Directory : container.Metadata ?? (container.Hub ? container.Hub.flatMap((hub: any) => hub.Metadata || []) : []) : container.Items
  if (!Array.isArray(rows)) throw new Error('服务器列表响应无效')
  const total = plex ? container.totalSize : container.TotalRecordCount
  const items = rows.filter((row: any) => {
    if (root) return true
    const kind = String(plex ? row.type : row.Type).toLowerCase()
    if (category === 'playlists') return kind === 'playlist'
    if (category === 'collections') return kind === 'boxset' || kind === 'collection'
    return category === 'music' ? kind === (plex ? 'track' : 'audio') : videoKinds.has(kind)
  }).map((row: any) => normalizeItem(row, plex, root))
  // Plex hubs/search has no offset protocol: never fabricate a next page.
  const next = !root && route.kind !== 'search' || !plex && route.kind === 'search'
  const collectionIndex = category === 'playlists' || category === 'collections'
  // Some servers ignore the type filter. Stop paging an unfiltered result rather
  // than walking the entire video library looking for matching groups.
  const nextPage = next && (!collectionIndex || items.length > 0)
  return { items, total: collectionIndex && items.length !== rows.length ? undefined : total, nextOffset: nextPage && rows.length && (typeof total === 'number' ? offset + rows.length < total : rows.length === limit) ? offset + rows.length : undefined }
}

function slicePlexCatalog(items: ServerItem[], offset: number, limit: number): ServerPage {
  const end = offset + limit
  return { items: items.slice(offset, end), total: items.length, nextOffset: end < items.length ? end : undefined }
}

function plexAddedAt(item: ServerItem) {
  const value = item.sortValues?.addedAt
  if (value == null || value === '') return Number.NEGATIVE_INFINITY
  return plexNonnegativeInteger(value)
}

async function readPlexRecentPrefix(account: Account, route: BrowseRoute, options: BrowseOptions, needed: number) {
  const pageSize = Math.min(needed + 1, 100)
  const seen = new Map<string, ServerItem>()
  let offset = 0, lastAddedAt = Number.POSITIVE_INFINITY
  let cutoff: number | undefined
  while (true) {
    options.signal?.throwIfAborted()
    const page = await browseServer(account, route, { ...options, sort: 'addedAt', descending: true, offset, limit: pageSize })
    const previousCount = seen.size
    for (const item of page.items) {
      const addedAt = plexAddedAt(item)
      if (addedAt === undefined || addedAt > lastAddedAt) {
        // Preserve the full local sort for servers that return unusable date ordering.
        return { items: await allServerItems(account, route, options), complete: true }
      }
      lastAddedAt = addedAt
      if (seen.has(item.id)) continue
      seen.set(item.id, item)
      if (seen.size === needed) cutoff = addedAt
    }
    if (page.nextOffset === undefined) return { items: [...seen.values()], complete: true }
    if (seen.size === previousCount || page.nextOffset <= offset) throw new Error('服务器未推进分页')
    // The server orders by timestamp. Read beyond equal timestamps so the
    // local name and ID tie-breakers still determine the selected cards.
    if (cutoff !== undefined && lastAddedAt < cutoff) return { items: [...seen.values()], complete: false }
    offset = page.nextOffset
  }
}

async function browsePlexRecent(account: Account, route: BrowseRoute, libraries: ServerItem[], options: BrowseOptions, offset: number, limit: number): Promise<ServerPage> {
  const end = offset + limit
  // One extra distinct item establishes whether there is a next page.
  const needed = end + 1
  if (!Number.isSafeInteger(needed)) throw new Error('分页参数无效')
  const merged = new Map<string, ServerItem>()
  let complete = true
  for (const library of libraries) {
    const result = await readPlexRecentPrefix(account, { ...route, id: library.id }, options, needed)
    complete &&= result.complete
    for (const item of result.items) merged.set(item.id, item)
  }
  const ordered = [...merged.values()].sort((a, b) => compareItems(a, b, 'addedAt', true))
  return { items: ordered.slice(offset, end), nextOffset: end < ordered.length ? end : undefined, total: complete ? ordered.length : undefined }
}

export class ServerItemNotFoundError extends Error {}

export async function serverDetail(account: Account, id: string, type?: 'person') {
  mediaServerAccount(account)
  const plex = account.providerId === 'plex'
  const fields = type === 'person' ? '?Fields=Overview,ProviderIds,ProductionLocations,ExternalUrls' : ''
  const data = await json<Record<string, any>>(account, 'GET', endpoint(account, plex ? `library/metadata/${enc(serverItemId(id))}?includeGuids=1&includeMeta=1` : `Users/${enc(account.userId!)}/Items/${enc(serverItemId(id))}${fields}`))
  if (plex) {
    const container = data?.MediaContainer
    const metadata = container?.Metadata
    if ((Array.isArray(metadata) && metadata.length === 0) || (metadata === undefined && container?.size === 0)) {
      throw new ServerItemNotFoundError('服务器条目不存在')
    }
    if (!Array.isArray(metadata) || metadata.length !== 1 || !metadata[0]?.ratingKey) {
      throw new Error('服务器详情响应无效')
    }
    return normalizeItem(metadata[0], true)
  }
  if (!data?.Id) throw new Error('服务器详情响应无效')
  return normalizeItem(data, false)
}
export async function setWatched(account: Account, id: string, watched: boolean) {
  mediaServerAccount(account); id = serverItemId(id)
  if (account.providerId === 'plex') await request(account, 'GET', endpoint(account, `:/${watched ? 'scrobble' : 'unscrobble'}?${new URLSearchParams({ key: id, identifier: 'com.plexapp.plugins.library' })}`))
  else await request(account, watched ? 'POST' : 'DELETE', endpoint(account, `Users/${enc(account.userId!)}/PlayedItems/${enc(id)}`))
}
export async function collectPlayable(account: Account, route: BrowseRoute, options: BrowseOptions = {}, seen = new Set<string>()): Promise<ServerItem[]> {
  if (seen.size > 1000) throw new Error('目录过多，请缩小播放范围')
  const items: ServerItem[] = [], ids = new Set<string>(); let offset = 0
  const aggregate = createPlexCatalogPager(account, route, options)
  for (let page = 0; page < 100; page++) {
    const result = await (aggregate
      ? aggregate({ offset, limit: options.limit, signal: options.signal })
      : browseServer(account, route, { ...options, offset }))
    let added = 0
    for (const item of result.items) {
      if (ids.has(item.id)) continue
      ids.add(item.id); added++
      if (item.playable) items.push(item)
      else if (item.isDirectory && !seen.has(item.id)) { seen.add(item.id); items.push(...await collectPlayable(account, { kind: 'children', id: item.id, title: item.name }, options, seen)) }
      if (items.length > 1000) throw new Error('播放队列超过1000项，请缩小范围')
    }
    if (result.nextOffset === undefined) return [...new Map(items.map(item => [item.id, item])).values()]
    if (!added || result.nextOffset <= offset) throw new Error('服务器未推进分页')
    offset = result.nextOffset
  }
  throw new Error('服务器分页过多，请缩小范围')
}

export async function collectEpisodeQueue(account: Account, episode: ServerItem, seasonId?: string): Promise<ServerItem[]> {
  const parentId = seasonId || episode.parentId || (await serverDetail(account, episode.id)).parentId
  if (!parentId) return [episode]
  const episodes = await collectPlayable(account, { kind: 'children', id: parentId, title: episode.name }, { sort: 'sortName' })
  const selected = episodes.findIndex(item => item.id === episode.id)
  if (selected === -1) return [episode]
  if (episode.resumePosition && episode.duration) {
    const item = episodes[selected]!
    episodes[selected] = { ...item, resumePosition: episode.resumePosition, duration: episode.duration }
  }
  return episodes
}

const compareServerText = new Intl.Collator(undefined, { numeric: true }).compare

export function needsLocalSort(account: Account, sort?: keyof typeof sortFields) { return sort === 'random' || account.providerId === 'plex' && ['videoBitrate', 'airTime', 'artist', 'seriesTitle', 'airOrder'].includes(sort || '') }
export function compareItems(a: ServerItem, b: ServerItem, sort: keyof typeof sortFields, descending = false, seed = 0): number {
 const value = (item: ServerItem) => sort === 'random' ? randomRank(item.id, seed) : item.sortValues?.[sort]
 const x = value(a), y = value(b), missingX = x == null || x === '', missingY = y == null || y === ''
 if (missingX !== missingY) return missingX ? 1 : -1
 const result = missingX ? 0 : typeof x === 'number' && typeof y === 'number' ? x - y : compareServerText(String(x), String(y))
 return result * (descending ? -1 : 1) || compareServerText(a.name, b.name) || a.id.localeCompare(b.id)
}
/** Exhaust all pages before local ordering: never sort only the current Plex page. */
export async function allServerItems(account: Account, route: BrowseRoute, options: BrowseOptions = {}): Promise<ServerItem[]> {
 const result = new Map<string, ServerItem>(); let offset = 0
 const sortOptions: BrowseOptions = { ...options, sort: 'sortName' }
 const aggregate = createPlexCatalogPager(account, route, sortOptions)
 for (let page = 0; page < 100; page++) {
  const pageOptions = { offset, limit: 100, signal: options.signal }
  const data = await (aggregate ? aggregate(pageOptions) : browseServer(account, route, { ...sortOptions, ...pageOptions })); let added = 0
  for (const item of data.items) if (!result.has(item.id)) { added++; result.set(item.id, item) }
  if (data.nextOffset === undefined) return [...result.values()]
  if (!added || data.nextOffset <= offset) throw new Error('服务器未推进分页')
  offset = data.nextOffset
 }
 throw new Error('服务器条目过多，无法完整排序，请缩小范围')
}

export const facetNames = { genre: '按类型', studio: '按制片公司', year: '按发行日期', certification: '按分级', rating: '按评分', network: '按电视网络' } as const
export function groupFacets(items: ServerItem[], facet: NonNullable<BrowseRoute['facet']>) {
 const counts = new Map<string, number>()
 for (const item of items) {
  const values = facet === 'genre' ? item.genres : ['studio', 'network'].includes(facet) ? item.studios : facet === 'year' ? item.year ? [item.year] : [] : facet === 'rating' ? item.rating == null ? [] : [String(Math.floor(item.rating))] : item.sortValues?.officialRating ? [String(item.sortValues.officialRating)] : []
  for (const value of new Set(values)) if (value) counts.set(value, (counts.get(value) || 0) + 1)
 }
 return [...counts].map(([value, count]) => ({ value, count })).sort((a,b) => a.value.localeCompare(b.value, undefined, { numeric: true }))
}

export interface FacetEntry { value: string; label: string; count?: number }
export async function serverFacets(account: Account, route: BrowseRoute): Promise<FacetEntry[]> {
 mediaServerAccount(account)
 const facet = route.facet
 if (!facet) return []
 if (facet === 'rating') return groupFacets(await allServerItems(account, { ...route, facet: undefined, value: undefined }), facet).map(row => ({ ...row, label: row.value + ' 分' }))
 const plex = account.providerId === 'plex'
 if (plex) {
  const roots = route.id?.startsWith('section:') ? [{ id: route.id, libraryType: '' }] : (await browseServer(account, { kind: 'root', title: '' })).items
  const result = new Map<string, FacetEntry>()
  for (const root of roots) {
   if (root.libraryType && (route.category === 'movies' && root.libraryType !== 'movie' || route.category === 'shows' && root.libraryType !== 'show')) continue
   const name = facet === 'certification' ? 'contentRating' : facet === 'network' ? 'studio' : facet
   const data = await json<Record<string, any>>(account,'GET',endpoint(account,`library/sections/${enc(root.id.slice(8))}/${name}`))
   if (!data.MediaContainer || !Array.isArray(data.MediaContainer.Directory)) throw new Error('服务器分类响应无效')
   for (const entry of data.MediaContainer.Directory) { const label = String(entry.title || entry.tag || entry.key || ''); if (label) result.set(label, { value: label, label, count: entry.count }) }
  }
  return [...result.values()]
 }
 const q = new URLSearchParams({ UserId: account.userId!, Recursive: 'true', IncludeItemTypes: route.category === 'movies' ? 'Movie' : route.category === 'shows' ? 'Series' : 'Movie,Series,Video' })
 if (route.id) q.set('ParentId', route.id)
 if (facet === 'genre' || facet === 'studio' || facet === 'network') {
  const result: FacetEntry[] = []; let offset = 0; const seen = new Set<string>()
  for (let page = 0; page < 100; page++) {
   q.set('StartIndex', String(offset)); q.set('Limit','100')
   const data = await json<Record<string, any>>(account,'GET',endpoint(account,`${facet === 'genre' ? 'Genres' : 'Studios'}?${q}`))
   if (!Array.isArray(data.Items)) throw new Error('服务器分类响应无效')
   let added = 0
   for (const item of data.Items) if (item.Name && !seen.has(item.Name)) { seen.add(item.Name); added++; result.push({value:item.Name,label:item.Name,count:item.ChildCount}) }
   offset += data.Items.length
   if (!data.Items.length || (typeof data.TotalRecordCount === 'number' ? offset >= data.TotalRecordCount : data.Items.length < 100)) return result
   if (!added) throw new Error('服务器分类分页未推进')
  }
  throw new Error('服务器分类过多，请缩小范围')
 }
 const data = await json<Record<string, any>>(account,'GET',endpoint(account,`Items/Filters?${q}`)), values = data[facet === 'year' ? 'Years' : 'OfficialRatings']
 if (!Array.isArray(values)) throw new Error('服务器分类响应无效')
 return values.map((value: any) => ({ value: String(value.Name ?? value), label: String(value.Name ?? value) }))
}
export async function similarServerItems(account: Account, id: string): Promise<ServerItem[]> {
 const plex = account.providerId === 'plex', data = await json<Record<string, any>>(account,'GET',endpoint(account,plex ? `library/metadata/${enc(id)}/similar` : `Items/${enc(id)}/Similar?${new URLSearchParams({UserId:account.userId || '',Limit:'12',Fields:'Overview,Genres,Studios'})}`))
 const rows = plex ? data.MediaContainer?.Metadata : data.Items
 if (!Array.isArray(rows)) return []
 return rows.filter((row: any) => videoKinds.has(String(plex ? row.type : row.Type).toLowerCase())).map((row: any) => normalizeItem(row,plex))
}

export async function serverExtras(account: Account, id: string, signal?: AbortSignal) {
  mediaServerAccount(account)
  const owner = enc(serverItemId(id))
  const plex = account.providerId === 'plex'
  const extras = new Map<string, { item: ServerItem; trailer: boolean }>()
  const add = (rows: unknown, trailers = false) => {
    if (!Array.isArray(rows)) return
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      const rawId = plex ? row.ratingKey : row.Id
      const title = plex ? row.title : row.Name
      const type = String(plex ? row.type : row.Type).toLowerCase()
      const subtype = plex ? String(row.subtype).toLowerCase() : ''
      const extra = String(plex ? row.extraType : row.ExtraType).toLowerCase()
      if (rawId == null || !String(rawId) || typeof title !== 'string' || !title.trim() || extra === 'themesong' || subtype === 'themesong') continue
      if (plex && (!['clip', 'video', 'trailer'].includes(type) || !Array.isArray(row.Media) ||
          !row.Media.some((media: { Part?: { key?: string }[] } | null) => media?.Part?.[0]?.key?.startsWith?.('/library/parts/')))) continue
      const playable = type === 'trailer' ? (plex ? { ...row, type: 'clip' } : { ...row, Type: 'Video' }) : row
      const item = normalizeItem(playable, plex)
      if (item.playable && item.id !== id) {
        const trailer = trailers || [extra, type, subtype].includes('trailer') || (plex && extra === '1')
        extras.set(item.id, { item, trailer })
      }
    }
  }
  if (plex) {
    const data = await json<{ MediaContainer?: { Metadata?: unknown } }>(account, 'GET', endpoint(account, `library/metadata/${owner}/extras`), undefined, JSON.parse, {}, signal)
    add(data?.MediaContainer?.Metadata)
  } else {
    const path = `Users/${enc(account.userId!)}/Items/${owner}`
    const shelves = await Promise.allSettled(['SpecialFeatures', 'LocalTrailers'].map(shelf =>
      json<unknown>(account, 'GET', endpoint(account, `${path}/${shelf}`), undefined, JSON.parse, {}, signal)))
    for (const [index, shelf] of shelves.entries()) {
      if (shelf.status === 'fulfilled') {
        const data = shelf.value
        add(Array.isArray(data) ? data : (data as { Items?: unknown } | null)?.Items, index === 1)
      }
    }
  }
  return [...extras.values()]
}

export async function serverHomeStatistics(account: Account, libraries: ServerItem[], signal?: AbortSignal) {
  if (account.providerId === 'plex') {
    return {
      libraryCount: libraries.length,
      movieCount: libraries.filter(item => item.libraryType === 'movie').reduce((total, item) => total + (item.childCount || 0), 0),
      seriesCount: libraries.filter(item => item.libraryType === 'show').reduce((total, item) => total + (item.childCount || 0), 0),
      episodeCount: 0,
    }
  }
  const counts = await json<{ MovieCount?: number; SeriesCount?: number; EpisodeCount?: number }>(
    account, 'GET', endpoint(account, 'Items/Counts'), undefined, JSON.parse, {}, signal,
  )
  return { libraryCount: libraries.length, movieCount: counts.MovieCount || 0, seriesCount: counts.SeriesCount || 0, episodeCount: counts.EpisodeCount || 0 }
}
