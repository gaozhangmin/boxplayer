import { beforeEach, expect, it, vi } from 'vitest'
import { putFavorite, readPreferences, writePreferences, routeKey } from '@/features/servers/preferences'
beforeEach(() => { const entries = new Map<string,string>(); vi.stubGlobal('localStorage', { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => entries.set(key,value) }) })
it('persists independently per account; adding/removing category favorites never changes Home shelves', () => {
 const base = readPreferences('a'), route = { kind: 'category', category: 'movies', title: 'Movies' } as const
 const next = putFavorite(base, route, ' My films '); expect(next.home).toEqual(base.home); expect(next.favorites[0]?.title).toBe('My films')
 writePreferences('a', next); expect(readPreferences('b').favorites).toEqual([]); expect(readPreferences('a').favorites).toHaveLength(1)
 const renamed = putFavorite({ ...next, home: [] }, route, 'Renamed'); expect(renamed.favorites).toHaveLength(1); expect(renamed.home).toEqual([]); expect(renamed.favorites[0]?.route.title).toBe('Movies')
 expect(routeKey(route)).not.toBe(routeKey({ ...route, favoriteType: 'Movie' }))
})
it('retains hidden-on-Home cards for external Files consumers, handles corrupt storage and rejects blank names', () => {
 const base = readPreferences('a'); const next = putFavorite(base, { kind: 'children', id: 'show', title: 'Show' }, 'Show', true); next.favorites[0]!.hiddenOnHome = true; writePreferences('a', next)
 expect(readPreferences('a').favorites[0]).toMatchObject({ hiddenOnHome: true, content: true }); expect(readPreferences('x', { getItem: () => '{broken' })).toEqual(base)
 expect(() => putFavorite(base, { kind: 'category', title: '' }, ' ')).toThrow('名称')
})

it('persists bounded native raster covers and rejects oversized, SVG and external HTTP covers', async () => {
 const {isLocalCoverData,maxCoverBytes}=await import('@/features/servers/cover'),data='data:image/png;base64,iVBORw0KGgo='
 const preferences=putFavorite(readPreferences('a'),{kind:'category',category:'movies',title:'Movies'},'Movies');preferences.favorites[0]!.cover=data;writePreferences('a',preferences);expect(readPreferences('a').favorites[0]?.cover).toBe(data)
 for(const invalid of ['data:image/svg+xml;base64,PHN2Zz4=','data:image/png;base64,broken','https://example.test/image.png','Items/1/Images/Primary?api_key=secret','data:image/webp;base64,'+'A'.repeat(Math.ceil(maxCoverBytes/3)*4+4)]){expect(isLocalCoverData(invalid)).toBe(false);preferences.favorites[0]!.cover=invalid;expect(()=>writePreferences('a',preferences)).toThrow('封面')}
})

it('aligns default server Home libraries and favorites with Apple unless explicitly customized', async () => {
 const { effectiveServerHomeKeys, isDefaultHomeLibraryType, SERVER_FAVORITE_HOME_CATEGORIES, preferenceKey } = await import('@/features/servers/preferences')
 expect(['movies','tvshows','homevideos','musicvideos','movie','show'].every(isDefaultHomeLibraryType)).toBe(true)
 expect(['music','books','boxsets','playlists','livetv','artist','photo',''].some(isDefaultHomeLibraryType)).toBe(false)
 const libraries = [
  { id: 'm', libraryType: 'movies' },
  { id: 't', libraryType: 'tvshows' },
  { id: 'h', libraryType: 'homevideos' },
  { id: 'mv', libraryType: 'musicvideos' },
  { id: 'mu', libraryType: 'music' },
  { id: 'b', libraryType: 'books' },
  { id: 'c', libraryType: 'boxsets' },
 ]
 const fresh = readPreferences('jellyfin-fresh')
 expect(effectiveServerHomeKeys('jellyfin', fresh, libraries)).toEqual([
  'resume','nextup','latest','library:m','library:t','library:h','library:mv',
  ...SERVER_FAVORITE_HOME_CATEGORIES.map(entry => entry.id),
 ])
 expect(effectiveServerHomeKeys('plex', readPreferences('plex-fresh'), [
  { id: 'pm', libraryType: 'movie' }, { id: 'ps', libraryType: 'show' }, { id: 'pa', libraryType: 'artist' },
 ])).toEqual(['resume','nextup','latest','library:pm','library:ps'])
 localStorage.setItem(preferenceKey('legacy'), JSON.stringify({ version: 1, home: ['resume','nextup','latest'], favorites: [] }))
 expect(readPreferences('legacy').homeCustomized).toBeUndefined()
 expect(effectiveServerHomeKeys('jellyfin', readPreferences('legacy'), libraries)).toContain('library:t')
 localStorage.setItem(preferenceKey('custom'), JSON.stringify({ version: 1, home: ['latest'], favorites: [] }))
 expect(readPreferences('custom').homeCustomized).toBe(true)
 expect(effectiveServerHomeKeys('jellyfin', readPreferences('custom'), libraries)).toEqual(['latest'])
})

it('hides redundant built-in movies/shows categories when matching server libraries exist', async () => {
 const { isCategoryCoveredByLibraries } = await import('@/features/servers/preferences')
 const libs = [
  { name: '电影', libraryType: 'movies' },
  { name: '美剧', libraryType: 'tvshows' },
  { name: '合集' },
 ]
 expect(isCategoryCoveredByLibraries({ id: 'movies', title: '电影' }, libs)).toBe(true)
 expect(isCategoryCoveredByLibraries({ id: 'shows', title: '电视剧' }, libs)).toBe(true)
 expect(isCategoryCoveredByLibraries({ id: 'collections', title: '合集' }, libs)).toBe(true)
 expect(isCategoryCoveredByLibraries({ id: 'playlists', title: '播放列表' }, libs)).toBe(false)
 expect(isCategoryCoveredByLibraries({ id: 'movies', title: '电影' }, [{ name: 'Library' }])).toBe(false)
})
