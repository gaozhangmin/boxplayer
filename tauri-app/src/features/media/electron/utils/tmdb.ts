import Config from '../config'
export const TMDB_BASE_URL=Config.BOXPLAYER_API_URL+'/api/tmdb'
export const TMDB_BASE_URL_PROXY=TMDB_BASE_URL
export function tmdbImageUrl(path?:string|null,size='w500'){return path?`${TMDB_BASE_URL}/image/${size}/${String(path).replace(/^\/+/, '')}`:''}
