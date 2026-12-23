import { beforeEach, expect, it, vi } from 'vitest'
import { allServerItems, browseServer, collectPlayable, compareItems, createPlexCatalogPager, normalizeItem, randomRank, serverFacets, similarServerItems, serverDetail, serverExtras, setWatched, sortFields } from '@/features/servers/workspace'
import type { Account } from '@/features/sources/contracts'
import { json, request } from '@/features/sources/transport'
vi.mock('@/features/sources/transport', async original => ({ ...await original<typeof import('@/features/sources/transport')>(), json: vi.fn(), request: vi.fn() }))
const account = (providerId: Account['providerId'] = 'jellyfin'): Account => ({ id: providerId + '-account', providerId, name: 'Synthetic', baseUrl: 'https://synthetic.test/prefix', authOrigins: ['https://synthetic.test'], userId: 'u/a' })
beforeEach(() => vi.clearAllMocks())
it.each([
 [60000, '15000', 60, 25],
 [60000, 65000, 60, 100],
 [60000, -5, 60, 0],
 [0, 5000, 0, 0],
 ['invalid', 5000, 0, 0],
 [60000, Number.MAX_SAFE_INTEGER + 1, 60, 0],
] as const)('keeps Plex duration and progress finite for %s ms and %s ms', (duration, viewOffset, seconds, progress) => {
 const item = normalizeItem({ratingKey:'synthetic-movie',type:'movie',duration,viewOffset},true)
 expect(item).toMatchObject({duration:seconds,progress})
})
it('separates playable extras and trailers using the owning media server', async () => {
  const plex = account('plex')
  const media = [{ id: 1, Part: [{ key: '/library/parts/7/file.mp4' }] }]
  vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { Metadata: [
    { ratingKey: '11', type: 'clip', subtype: 'trailer', title: 'Trailer', Media: media },
    { ratingKey: '12', type: 'clip', title: 'Behind the scenes', Media: media },
    { ratingKey: '13', type: 'clip', extraType: 'themeSong', title: 'Theme', Media: media },
    { ratingKey: '14', type: 'clip', title: 'Unavailable online extra' },
    { ratingKey: '15', type: 'clip', extraType: 1, title: 'Trailer 2', Media: media },
  ] } })
  expect((await serverExtras(plex, '42')).map(row => [row.item.id, row.trailer])).toEqual([['11', true], ['12', false], ['15', true]])
  expect(vi.mocked(json).mock.calls[0]?.slice(0, 3)).toEqual([plex, 'GET', 'https://synthetic.test/prefix/library/metadata/42/extras'])
  const emby = account('emby')
  vi.mocked(json).mockRejectedValueOnce(Error('Extras unavailable'))
    .mockResolvedValueOnce([{ Id: 'trailer', Type: 'Trailer', Name: 'Trailer' }])
  expect((await serverExtras(emby, 'series')).map(row => [row.item.id, row.trailer])).toEqual([['trailer', true]])
})
it('exports exactly the Electron 19 sorting keys', () => {
 expect(Object.keys(sortFields)).toEqual(['premiereDate','title','createdAt','rating','criticRating','runtimeMinutes','year','playCount','sortName','addedAt','random','videoBitrate','airTime','studio','artist','officialRating','seriesTitle','seriesDatePlayed','airOrder'])
})
it.each(['jellyfin', 'emby'] as const)('%s applies account-bound category, type, sort and all filters before pagination', async provider => {
 const owner = account(provider); vi.mocked(json).mockResolvedValue({ Items: [{ Id: 'm', Type: 'Movie', Name: 'Film', UserData: { Played: true } }], TotalRecordCount: 2 })
 const result = await browseServer(owner, { kind: 'category', category: 'movies', title: 'Movies' }, { offset: 1, sort: 'runtimeMinutes', descending: true, genre: '科幻', year: '2026', watched: 'yes' })
 const [actual, method, path] = vi.mocked(json).mock.calls[0]!; expect(actual).toBe(owner); expect(method).toBe('GET'); const url = new URL(path)
 expect(url.pathname).toBe('/prefix/Users/u%2Fa/Items'); expect(Object.fromEntries(url.searchParams)).toMatchObject({ IncludeItemTypes: 'Movie', Recursive: 'true', StartIndex: '1', Genres: '科幻', Years: '2026', IsPlayed: 'true', SortBy: 'Runtime,SortName', SortOrder: 'Descending' }); expect(result.items[0]?.watched).toBe(true); expect(result.nextOffset).toBeUndefined()
})
it('library roots preserve returned libraries and Plex section IDs', async () => {
 vi.mocked(json).mockResolvedValueOnce({ Items: [{ Id: 'films', Name: 'Films', Type: 'CollectionFolder', CollectionType: 'movies' }, { Id: 'music', CollectionType: 'music' }, { Id: 'books', CollectionType: 'books' }] })
 expect((await browseServer(account(), { kind: 'root', title: '' })).items.map(i => i.id)).toEqual(['films', 'music', 'books'])
 vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { Directory: [{ key: '1', title: 'Films', type: 'movie' }, { key: '2', title: 'Music', type: 'artist' }] } })
 expect((await browseServer(account('plex'), { kind: 'root', title: '' })).items).toMatchObject([
  { id: 'section:1', kind: 'folder', isDirectory: true }, { id: 'section:2', libraryType: 'artist' }
 ])
})
it('reuses a complete Plex merge within one reader and leaves new accounts and filters independent', async () => {
 const owner = account('plex')
 const route = { kind: 'category', category: 'movies', title: 'Films' } as const
 const options = { year: '2026', sort: 'title', descending: true } as const
 const read = vi.mocked(json)
 read.mockImplementation(async (source, _method, href) => {
  const url = new URL(href)
  if (url.pathname.endsWith('/sections')) {
   return { MediaContainer: { Directory: [
    { key: '1', title: 'Films A', type: 'movie' },
    { key: '2', title: 'Films B', type: 'movie' },
    { key: '3', title: 'Shows', type: 'show' },
   ] } }
  }
  const section = Number(url.pathname.split('/').at(-2))
  const suffix = url.searchParams.get('year') + ' ' + source.userId
  return { MediaContainer: { Metadata: [
   { ratingKey: 'shared', title: 'Film 2 ' + suffix, type: 'movie', summary: 'Section ' + section },
   { ratingKey: String(section), title: 'Film ' + (section === 1 ? 1 : 10) + ' ' + suffix, type: 'movie' },
  ], totalSize: 2 } }
 })
 try {
  const page = createPlexCatalogPager(owner, route, options)!
  const first = await page({ limit: 1 })
  expect(first).toMatchObject({ items: [{ id: '2' }], nextOffset: 1, total: 3 })
  const next = await page({ offset: first.nextOffset, limit: 2 })
  expect(next).toMatchObject({ items: [{ id: 'shared', overview: 'Section 2' }, { id: '1' }], total: 3 })
  expect(next.nextOffset).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(3)
  const controller = new AbortController()
  controller.abort(new Error('Left category'))
  await expect(page({ offset: 1, signal: controller.signal })).rejects.toThrow('Left category')
  expect(read).toHaveBeenCalledTimes(3)

  const other = createPlexCatalogPager({ ...owner, userId: 'other' }, route, { ...options, year: '2025' })!
  expect((await other({ limit: 1 })).items[0]?.name).toBe('Film 10 2025 other')
  expect((await page({ limit: 1 })).items[0]?.name).toBe('Film 10 2026 u/a')
  expect(read).toHaveBeenCalledTimes(6)
  expect(createPlexCatalogPager(owner, { ...route, category: 'latest' })).toBeUndefined()
  expect(createPlexCatalogPager(owner, { ...route, id: 'section:1' })).toBeUndefined()
 } finally { read.mockReset() }
})

it.each(['failure', 'cancellation'])('does not reuse a partial Plex merge after %s', async reason => {
 const read = vi.mocked(json)
 const controller = new AbortController()
 const roots = { MediaContainer: { Directory: [
  { key: '1', type: 'movie', title: 'Films A' }, { key: '2', type: 'movie', title: 'Films B' },
 ] } }
 const section = (id: string) => ({ MediaContainer: { Metadata: [{ ratingKey: id, type: 'movie', title: id }], totalSize: 1 } })
 const pager = createPlexCatalogPager(account('plex'), { kind: 'category', category: 'movies', title: 'Films' })!
 read.mockResolvedValueOnce(roots).mockResolvedValueOnce(section('partial'))
  .mockImplementationOnce(async () => {
   if (reason === 'failure') throw new Error(reason)
   controller.abort(new Error(reason))
   return section('cancelled')
  })
 await expect(pager({ signal: controller.signal })).rejects.toThrow(reason)
 read.mockResolvedValueOnce(roots).mockResolvedValueOnce(section('fresh')).mockResolvedValueOnce(section('second'))
 expect((await pager()).items.map(item => item.id)).toEqual(['fresh', 'second'])
 expect(read).toHaveBeenCalledTimes(6)
})

it('reads each source page once when collecting an entire Plex aggregate', async () => {
 const read = vi.mocked(json)
 read.mockImplementation(async (_owner, _method, href) => {
  const url = new URL(href)
  if (url.pathname.endsWith('/sections')) {
   return { MediaContainer: { Directory: [{ key: '1', type: 'movie', title: 'Films' }] } }
  }
  const offset = Number(url.searchParams.get('X-Plex-Container-Start'))
  const rows = Array.from({ length: Math.min(100, 205 - offset) }, (_, i) => {
   const id = String(offset + i + 1)
   return { ratingKey: id, type: 'movie', title: 'Film ' + id }
  })
  return { MediaContainer: { Metadata: rows, totalSize: 205 } }
 })
 try {
  const owner = account('plex')
  const route = { kind: 'category', category: 'movies', title: 'Films' } as const
  const expected = Array.from({ length: 205 }, (_, i) => String(i + 1))
  const items = await allServerItems(owner, route)
  expect(items.map(item => item.id)).toEqual(expected)
  expect(read).toHaveBeenCalledTimes(4)
  read.mockClear()
  const queue = await collectPlayable(owner, route)
  expect(queue.map(item => item.id)).toEqual(expected)
  expect(read).toHaveBeenCalledTimes(4)
 } finally { read.mockReset() }
})

it('reads only the newest prefixes of large Plex libraries for Recent', async () => {
 const read=vi.mocked(json)
 const size=6000
 const sections=[{key:'1',title:'Films',type:'movie'},{key:'2',title:'Shows',type:'show'},{key:'3',title:'Music',type:'artist'}]
 read.mockImplementation(async (_owner,_method,href)=>{
  const url=new URL(href)
  if(url.pathname.endsWith('/sections'))return {MediaContainer:{Directory:sections}}
  const section=sections[Number(url.pathname.split('/').at(-2))-1]!
  const offset=Number(url.searchParams.get('X-Plex-Container-Start')),limit=Number(url.searchParams.get('X-Plex-Container-Size'))
  const newest=url.searchParams.get('sort')==='addedAt:desc'
  const rows=Array.from({length:Math.min(limit,size-offset)},(_,index)=>{
   const rank=newest?offset+index:size-1-offset-index
   return {ratingKey:`${section.key}:${rank}`,title:`${section.title} ${rank}`,type:section.type,addedAt:100000-2*rank-Number(section.key)}
  })
  return {MediaContainer:{Metadata:rows,totalSize:size}}
 })
 try{
  const route={kind:'category',category:'latest',title:'Recent'} as const
  const preview=await browseServer(account('plex'),route,{limit:24})
  expect(preview.items.map(item=>item.id)).toEqual(Array.from({length:12},(_,index)=>[`1:${index}`,`2:${index}`]).flat())
  expect(preview.nextOffset).toBe(24)
  expect(preview.total).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(3)
  expect(read.mock.calls.slice(1).map(call=>new URL(call[2]).searchParams.get('X-Plex-Container-Size'))).toEqual(['26','26'])
  const next=await browseServer(account('plex'),route,{offset:24,limit:2,sort:'addedAt',descending:true})
  expect(next.items.map(item=>item.id)).toEqual(['1:12','2:12'])
  expect(next.nextOffset).toBe(26)
 }finally{read.mockReset()}
})
it('keeps exact Plex recent ordering across a timestamp tie that spans pages', async () => {
 const read=vi.mocked(json)
 const item=(ratingKey:string,title:string,addedAt:number)=>({ratingKey,type:'movie',title,addedAt})
 read.mockResolvedValueOnce({MediaContainer:{Directory:[{key:'1',title:'Films',type:'movie'},{key:'2',title:'Other films',type:'movie'}]}})
  .mockResolvedValueOnce({MediaContainer:{Metadata:[item('z','Zulu',100),item('y','Yankee',100),item('x','X-Ray',100)],totalSize:5}})
  .mockResolvedValueOnce({MediaContainer:{Metadata:[item('a','Alpha',100),item('older','Old',99)],totalSize:5}})
  .mockResolvedValueOnce({MediaContainer:{Metadata:[item('a','Alpha',100)],totalSize:1}})
 const result=await browseServer(account('plex'),{kind:'category',category:'latest',title:'Recent'},{limit:1})
 expect(result.items.map(row=>row.id)).toEqual(['a'])
 expect(result).toMatchObject({nextOffset:1,total:5})
 expect(new URL(read.mock.calls[2]![2]).searchParams.get('X-Plex-Container-Start')).toBe('3')
})
it('retains the exhaustive ordering fallback when a Plex response ignores date sorting', async () => {
 const read=vi.mocked(json)
 const reply={MediaContainer:{Metadata:[{ratingKey:'old',title:'A',type:'movie',addedAt:99},{ratingKey:'new',title:'Z',type:'movie',addedAt:100}],totalSize:2}}
 read.mockResolvedValueOnce({MediaContainer:{Directory:[{key:'1',title:'Films',type:'movie'}]}})
  .mockResolvedValueOnce(reply).mockResolvedValueOnce(reply)
 const result=await browseServer(account('plex'),{kind:'category',category:'latest',title:'Recent'},{limit:1})
 expect(result.items.map(row=>row.id)).toEqual(['new'])
 expect(result).toMatchObject({nextOffset:1,total:2})
 expect(read.mock.calls.slice(1).map(call=>new URL(call[2]).searchParams.get('sort'))).toEqual(['addedAt:desc','titleSort:desc'])
})
it('does not request later Plex libraries when their route is cancelled', async () => {
 const read=vi.mocked(json)
 const controller=new AbortController()
 read.mockResolvedValueOnce({MediaContainer:{Directory:[{key:'1',title:'Films',type:'movie'},{key:'2',title:'Shows',type:'show'}]}})
  .mockImplementationOnce(async ()=>{
   controller.abort(new Error('Left Recent'))
   return {MediaContainer:{Metadata:[{ratingKey:'1',title:'Film',type:'movie',addedAt:100}],totalSize:1}}
  })
 await expect(browseServer(account('plex'),{kind:'category',category:'latest',title:'Recent'},{limit:24,signal:controller.signal})).rejects.toThrow('Left Recent')
 expect(read).toHaveBeenCalledTimes(2)
 expect(read.mock.calls.every(call=>call[6]===controller.signal)).toBe(true)
})
it('requests only audio tracks inside the selected Emby music library', async () => {
 vi.mocked(json).mockResolvedValue({ Items: [{ Id: 'track', Name: 'Track', Type: 'Audio' }], TotalRecordCount: 1 })
 const result = await browseServer(account('emby'), { kind: 'category', category: 'music', id: 'music-lib', title: 'Music' })
 const url = new URL(vi.mocked(json).mock.lastCall![2])
 expect(Object.fromEntries(url.searchParams)).toMatchObject({ ParentId: 'music-lib', IncludeItemTypes: 'Audio', Recursive: 'true' })
 expect(result.items).toMatchObject([{ id: 'track', kind: 'audio' }])
})
it('Plex playlist and section browsing use separate paths, with stable pagination', async () => {
 vi.mocked(json).mockResolvedValue({ MediaContainer: { Metadata: [{ ratingKey: 'm', title: 'Film', type: 'movie' }], totalSize: 3 } })
 const owner = account('plex'); expect((await browseServer(owner, { kind: 'children', id: 'playlist:a/b', title: '' }, { offset: 1, sort: 'year', descending: true })).nextOffset).toBe(2)
 let url = new URL(vi.mocked(json).mock.calls[0]![2]); expect(url.pathname).toBe('/prefix/playlists/a%2Fb/items'); expect(url.searchParams.get('sort')).toBe('year:desc')
 await browseServer(owner, { kind: 'children', id: 'section:1', title: '' }); expect(new URL(vi.mocked(json).mock.calls[1]![2]).pathname).toBe('/prefix/library/sections/1/all')
 await expect(browseServer(owner, { kind: 'category', category: 'favorites', title: '' })).rejects.toThrow('Plex')
})
it('favorite Person category uses Persons, not IncludeItemTypes=Person', async () => {
 vi.mocked(json).mockResolvedValue({ Items: [], TotalRecordCount: 0 }); await browseServer(account(), { kind: 'category', category: 'favorites', favoriteType: 'Person', title: '' })
 const url = new URL(vi.mocked(json).mock.calls[0]![2]); expect(url.pathname).toBe('/prefix/Persons'); expect(url.searchParams.get('IsFavorite')).toBe('true'); expect(url.searchParams.has('IncludeItemTypes')).toBe(false)
})
it('walks series → season → episodes and continues all category pages without duplicate queue entries', async () => {
 vi.mocked(json).mockResolvedValueOnce({ Items: [{ Id: 'show', Type: 'Series', Name: 'Show' }], TotalRecordCount: 2 })
 .mockResolvedValueOnce({ Items: [{ Id: 'season', Type: 'Season', Name: 'Season' }], TotalRecordCount: 1 })
 .mockResolvedValueOnce({ Items: [{ Id: 'ep', Type: 'Episode', Name: 'Ep' }], TotalRecordCount: 1 })
 .mockResolvedValueOnce({ Items: [{ Id: 'ep', Type: 'Episode', Name: 'Ep' }], TotalRecordCount: 2 })
 expect((await collectPlayable(account(), { kind: 'category', category: 'shows', title: '' })).map(i => i.id)).toEqual(['ep'])
 expect(new URL(vi.mocked(json).mock.calls[3]![2]).searchParams.get('StartIndex')).toBe('1')
})
it('fails closed for repeated pages, invalid pagination, malformed responses and unsupported accounts', async () => {
 vi.mocked(json).mockResolvedValue({ Items: [{ Id: 'film', Type: 'Movie', Name: 'Film' }], TotalRecordCount: 20 })
 await expect(allServerItems(account(), { kind: 'category', title: '' })).rejects.toThrow('未推进分页')
 await expect(browseServer(account(), { kind: 'root', title: '' }, { offset: -1 })).rejects.toThrow('分页')
 await expect(browseServer(account('webdav'), { kind: 'root', title: '' })).rejects.toThrow('媒体服务器')
 vi.mocked(json).mockResolvedValue({ Items: 'invalid' }); await expect(browseServer(account(), { kind: 'root', title: '' })).rejects.toThrow('响应无效')
})
it('requests details and watched changes with owning account and escaped IDs', async () => {
 const owner = account('emby'); vi.mocked(json).mockResolvedValue({ Id: 'a/b', Name: 'Episode', Type: 'Episode', ParentIndexNumber: 2, IndexNumber: 3, ImageTags: { Primary: 'tag' } })
 expect(await serverDetail(owner, 'a/b')).toMatchObject({ season: 2, episode: 3, imagePath: 'Items/a%2Fb/Images/Primary?maxWidth=400&tag=tag' })
 await setWatched(owner, 'a/b', true); await setWatched(owner, 'a/b', false)
 expect(vi.mocked(request).mock.calls.map(call => [call[0], call[1], new URL(call[2]).pathname])).toEqual([[owner, 'POST', '/prefix/Users/u%2Fa/PlayedItems/a%2Fb'], [owner, 'DELETE', '/prefix/Users/u%2Fa/PlayedItems/a%2Fb']])
 await setWatched(account('plex'), 'a/b', false); const url = new URL(vi.mocked(request).mock.calls[2]![2]); expect(url.pathname).toBe('/prefix/:/unscrobble'); expect(url.searchParams.get('key')).toBe('a/b')
})
it('orders complete Plex fallback data, keeps missing fields last and random order stable', async () => {
 vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { Metadata: [{ ratingKey: 'a', title: 'A', type: 'movie', Media: [{ bitrate: 100 }] }], totalSize: 2 } }).mockResolvedValueOnce({ MediaContainer: { Metadata: [{ ratingKey: 'b', title: 'B', type: 'movie', Media: [{ bitrate: 200 }] }], totalSize: 2 } })
 const items = await allServerItems(account('plex'), { kind: 'category', id: 'section:1', title: '' }); expect(items.sort((a,b) => compareItems(a,b,'videoBitrate',true)).map(i=>i.id)).toEqual(['b','a'])
 const missing = normalizeItem({ Id: 'm', Name: 'Missing', Type: 'Movie' }, false); expect(compareItems(missing, items[0]!, 'videoBitrate', true)).toBeGreaterThan(0)
 expect(randomRank('same', 123)).toBe(randomRank('same', 123)); expect(randomRank('same', 123)).not.toBe(randomRank('same', 124))
})

it('uses natural server ordering for strings and stable ties with missing values last', () => {
 const make = (id: string, name: string, artist?: string) => ({
  ...normalizeItem({ Id: id, Name: name, Type: 'Movie' }, false),
  sortValues: { artist },
 })
 const items = [
  make('missing', 'Film 1'), make('a', 'Film 10', 'Artist 2'),
  make('c', 'Film 2', 'Artist 2'), make('b', 'Film 2', 'Artist 2'),
  make('last-artist', 'Film 3', 'Artist 12'),
 ]
 const order = (descending: boolean) => [...items]
  .sort((a, b) => compareItems(a, b, 'artist', descending)).map(item => item.id)
 expect(order(false)).toEqual(['b', 'c', 'a', 'last-artist', 'missing'])
 expect(order(true)).toEqual(['last-artist', 'b', 'c', 'a', 'missing'])
})

it('server facet indexes preserve library scope and video type; child routes filter that same scope', async () => {
 const owner = account(); vi.mocked(json).mockResolvedValueOnce({ Items: [{ Name: '科幻', ChildCount: 3 }], TotalRecordCount: 1 })
 expect(await serverFacets(owner, { kind: 'category', category: 'movies', id: 'library/a', title: '类型', facet: 'genre' })).toEqual([{ value: '科幻', label: '科幻', count: 3 }])
 let url = new URL(vi.mocked(json).mock.calls[0]![2]); expect(url.pathname).toBe('/prefix/Genres'); expect(url.searchParams.get('ParentId')).toBe('library/a'); expect(url.searchParams.get('IncludeItemTypes')).toBe('Movie')
 vi.mocked(json).mockResolvedValueOnce({ Items: [], TotalRecordCount: 0 }); await browseServer(owner, { kind: 'category', category: 'movies', id: 'library/a', facet: 'genre', value: '科幻', title: '科幻' }); url = new URL(vi.mocked(json).mock.calls[1]![2]); expect(url.searchParams.get('ParentId')).toBe('library/a'); expect(url.searchParams.get('Genres')).toBe('科幻')
 vi.mocked(json).mockResolvedValueOnce({ Years: [2026, 2025] }); expect((await serverFacets(owner, { kind: 'category', id: 'library/a', title: '', facet: 'year' })).map(f=>f.value)).toEqual(['2026','2025'])
})
it('Plex global movies merge only movie sections; named genres resolve to the owning section filter key', async () => {
 const owner = account('plex'); vi.mocked(json).mockResolvedValueOnce({ MediaContainer: { Directory: [{ key:'1',title:'Films',type:'movie' },{key:'2',title:'TV',type:'show'},{key:'3',title:'Music',type:'artist'}] } })
 .mockResolvedValueOnce({MediaContainer:{Directory:[{key:'42',title:'科幻'}]}})
 .mockResolvedValueOnce({MediaContainer:{Metadata:[{ratingKey:'film',title:'Film',type:'movie'}],totalSize:1}})
 expect((await browseServer(owner,{kind:'category',category:'movies',title:'Films',facet:'genre',value:'科幻'})).items.map(i=>i.id)).toEqual(['film'])
 const paths=vi.mocked(json).mock.calls.map(c=>new URL(c[2]));expect(paths.map(url=>url.pathname)).toEqual(['/prefix/library/sections','/prefix/library/sections/1/genre','/prefix/library/sections/1/all']);expect(paths[2]!.searchParams.get('genre')).toBe('42')
})
it('person bibliography uses the provider person endpoint and preserves a Jellyfin parent library', async () => {
 vi.mocked(json).mockResolvedValueOnce({Items:[],TotalRecordCount:0}); await browseServer(account(),{kind:'category',category:'all',id:'library/a',personId:'actor/a',title:'Actor'})
 let url=new URL(vi.mocked(json).mock.calls[0]![2]);expect(url.searchParams.get('PersonIds')).toBe('actor/a');expect(url.searchParams.get('ParentId')).toBe('library/a')
 vi.mocked(json).mockResolvedValueOnce({MediaContainer:{Metadata:[],totalSize:0}}); await browseServer(account('plex'),{kind:'category',personId:'actor/a',title:'Actor'});url=new URL(vi.mocked(json).mock.calls[1]![2]);expect(url.pathname).toBe('/prefix/library/people/actor%2Fa/media')
})
it('normalizes server cast and never requests TMDB for metadata, people or similar media', async () => {
 vi.mocked(json).mockResolvedValueOnce({Id:'series',Type:'Series',Name:'Show',Overview:'Server synopsis',People:[{Id:'actor',Name:'Actor',Role:'Lead',PrimaryImageTag:'tag'}]})
 expect(await serverDetail(account(),'series')).toMatchObject({overview:'Server synopsis',people:[{id:'actor',name:'Actor',role:'Lead',imagePath:'Items/actor/Images/Primary?maxWidth=180&tag=tag'}]})
 vi.mocked(json).mockResolvedValueOnce({Items:[{Id:'similar',Name:'Similar',Type:'Movie'},{Id:'audio',Name:'Audio',Type:'Audio'}]});expect((await similarServerItems(account(),'series')).map(i=>i.id)).toEqual(['similar'])
 expect(vi.mocked(json).mock.calls.every(c=>c[0].id===account().id&&new URL(c[2]).origin==='https://synthetic.test')).toBe(true)
})

it.each([
 ['playlists','Playlist','playlist:group'],
 ['collections','BoxSet','group']
] as const)('shows only actual %s even when the server ignores the type filter', async (category, type, id) => {
 const route = { kind:'category' as const, category, title:category }
 const movie = {Id:'film',Type:'Movie',Name:'Plain film'}
 vi.mocked(json).mockResolvedValueOnce({Items:[movie],TotalRecordCount:1000})
 expect(await browseServer(account('emby'),route,{limit:1})).toEqual({items:[],total:undefined,nextOffset:undefined})
 expect(new URL(vi.mocked(json).mock.lastCall![2]).searchParams.get('IncludeItemTypes')).toBe(type)
 vi.mocked(json).mockResolvedValueOnce({Items:[movie,{Id:'group',Type:type,Name:'Group'}],TotalRecordCount:2})
 expect((await browseServer(account('emby'),route)).items.map(item=>item.id)).toEqual([id])
})

it('requests movies and episodes for Emby continue watching', async () => {
 vi.mocked(json).mockResolvedValueOnce({Items:[],TotalRecordCount:0})
 await browseServer(account('emby'),{kind:'category',category:'resume',title:'继续观看'})
 const url=new URL(vi.mocked(json).mock.lastCall![2])
 expect(url.pathname).toBe('/prefix/Users/u%2Fa/Items/Resume')
 expect(url.searchParams.get('IncludeItemTypes')).toBe('Movie,Episode')
})

it('queries Shows/NextUp without Recursive or Movie,Series,Video type filtering', async () => {
 vi.mocked(json).mockResolvedValueOnce({Items:[],TotalRecordCount:0})
 await browseServer(account('jellyfin'),{kind:'category',category:'nextup',title:'接下来观看'})
 const url=new URL(vi.mocked(json).mock.lastCall![2])
 expect(url.pathname).toBe('/prefix/Shows/NextUp')
 expect(url.searchParams.get('UserId')).toBe('u/a')
 expect(url.searchParams.has('Recursive')).toBe(false)
 expect(url.searchParams.has('IncludeItemTypes')).toBe(false)
})

it('uses Plex audience and critic ratings in their original categories', () => {
 const base = {ratingKey: 'movie', type: 'movie', title: 'Movie', rating: 7.2, audienceRating: 9.1}
 expect(normalizeItem(base, true)).toMatchObject({rating: 9.1, criticRating: 72,
   sortValues: {rating: 9.1, criticRating: 72}})
 expect(normalizeItem({...base, Rating: [{type: 'critic', value: 0.7}, {type: 'audience', value: 999}]}, true))
   .toMatchObject({rating: 9.1, criticRating: 7})
 expect(normalizeItem({Id: 'movie', Type: 'Movie', Name: 'Movie', CriticRating: 7}, false))
   .toMatchObject({criticRating: 7})
})
