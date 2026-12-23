import { validServerCover } from './cover'
import type { BrowseRoute } from './workspace'
export interface Favorite { key: string; title: string; route: BrowseRoute; hiddenOnHome?: boolean; cover?: string; content?: boolean; addedAt?:number; updatedAt?:number }
export interface ServerPreferences { version: 1; favorites: Favorite[]; home: string[]; homeCustomized?: boolean; layout: 'grid' | 'list'; portrait: boolean; libraryMode?:boolean }
export const DEFAULT_SERVER_HOME_KEYS = ['resume', 'nextup', 'latest'] as const
export const DEFAULT_HOME_VIDEO_LIBRARY_TYPES = new Set(['movies', 'tvshows', 'homevideos', 'musicvideos', 'movie', 'show'])
export const SERVER_FAVORITE_HOME_CATEGORIES = [
  { type: 'Series', id: 'server-favorites:Series', title: '收藏的剧集' },
  { type: 'Episode', id: 'server-favorites:Episode', title: '收藏的单集' },
  { type: 'Movie', id: 'server-favorites:Movie', title: '收藏的电影' },
  { type: 'Video', id: 'server-favorites:Video', title: '收藏的视频' },
  { type: 'BoxSet', id: 'server-favorites:BoxSet', title: '收藏的合集' },
  { type: 'Playlist', id: 'server-favorites:Playlist', title: '收藏的播放列表' },
  { type: 'Person', id: 'server-favorites:Person', title: '收藏的演职人员' },
] as const
const CATEGORY_LIBRARY_TYPES: Record<string, ReadonlySet<string>> = {
  movies: new Set(['movies', 'movie']),
  shows: new Set(['tvshows', 'show']),
  collections: new Set(['boxsets', 'boxset']),
  playlists: new Set(['playlists', 'playlist']),
}
/** Hide generic built-in category entries when a discovered server library already covers them (prevents duplicate 电影/电视剧 rows). */
export function isCategoryCoveredByLibraries(
  category: { id: string; title: string },
  libraries: readonly { name?: string; libraryType?: string }[],
): boolean {
  const types = CATEGORY_LIBRARY_TYPES[category.id]
  if (!types) return false
  return libraries.some(lib => {
    const type = lib.libraryType?.trim().toLowerCase()
    return (!!type && types.has(type)) || lib.name?.trim() === category.title
  })
}
export function isDefaultHomeLibraryType(libraryType?: string) {
  return !!libraryType && DEFAULT_HOME_VIDEO_LIBRARY_TYPES.has(libraryType.trim().toLowerCase())
}
export function defaultDiscoveredHomeKeys(providerId: string, libraries: readonly { id: string; libraryType?: string }[]): string[] {
  const videoLibraries = libraries.filter(lib => isDefaultHomeLibraryType(lib.libraryType)).map(lib => 'library:' + lib.id)
  const favorites = providerId === 'plex' ? [] : SERVER_FAVORITE_HOME_CATEGORIES.map(entry => entry.id)
  return [...videoLibraries, ...favorites]
}
function isUntouchedDefaultHome(keys: readonly string[]) {
  return keys.length === DEFAULT_SERVER_HOME_KEYS.length && DEFAULT_SERVER_HOME_KEYS.every((key, i) => keys[i] === key)
}
export function effectiveServerHomeKeys(providerId: string, preferences: ServerPreferences, libraries: readonly { id: string; libraryType?: string }[]): string[] {
  if (preferences.homeCustomized) return preferences.home
  return [...new Set([...preferences.home, ...defaultDiscoveredHomeKeys(providerId, libraries)])]
}
export const preferenceKey = (accountId: string) => `boxplayer:server-workspace:v1:${encodeURIComponent(accountId)}`
export const routeKey = (route: BrowseRoute) => JSON.stringify([route.kind, route.id || '', route.category || '', route.favoriteType || '', route.facet || '', route.value || ''])
export function readPreferences(accountId: string, storage: Pick<Storage, 'getItem'> = localStorage): ServerPreferences {
  const defaults: ServerPreferences = { version: 1, favorites: [], home: [...DEFAULT_SERVER_HOME_KEYS], layout: 'grid', portrait: true }
  try {
    const value = JSON.parse(storage.getItem(preferenceKey(accountId)) || 'null')
    if (value?.version !== 1) return defaults
    const home = Array.isArray(value.home) ? value.home.filter((key: unknown) => typeof key === 'string') : defaults.home
    const hasExplicitHome = Array.isArray(value.home)
    const homeCustomized = typeof value.homeCustomized === 'boolean'
      ? value.homeCustomized
      : (hasExplicitHome && !isUntouchedDefaultHome(home) ? true : undefined)
    return { version: 1, libraryMode:value.libraryMode!==false, favorites: Array.isArray(value.favorites) ? value.favorites.filter((f: any) => typeof f.key === 'string' && typeof f.title === 'string' && ['category', 'children'].includes(f.route?.kind)).map((f: Favorite) => ({ ...f, cover: typeof f.cover === 'string' && validServerCover(f.cover) ? f.cover : undefined })) : [], home, ...(homeCustomized !== undefined ? { homeCustomized } : {}), layout: value.layout === 'list' ? 'list' : 'grid', portrait: value.portrait !== false }
  } catch { return defaults }
}
export function writePreferences(accountId: string, preferences: ServerPreferences, storage: Pick<Storage, 'setItem'> = localStorage) { if (preferences.favorites.some(f => f.cover !== undefined && (typeof f.cover !== 'string' || !validServerCover(f.cover)))) throw new Error('封面必须是本地 PNG/JPEG/WebP 图片或无凭据的服务器相对路径'); storage.setItem(preferenceKey(accountId), JSON.stringify(preferences)) }
export function putFavorite(preferences: ServerPreferences, route: BrowseRoute, title: string, content = false): ServerPreferences {
  title = title.trim(); if (!title) throw new Error('请输入收藏夹名称')
  const key = routeKey(route), existing = preferences.favorites.find(f => f.key === key)
  return { ...preferences, favorites: [...preferences.favorites.filter(f => f.key !== key), { ...existing,addedAt:existing?existing.addedAt:Date.now(),updatedAt:existing?.title===title?existing.updatedAt:Date.now(), key, title, route: { ...route }, content }] }
}
