import { cachedArtwork, normalizePublicArtworkUrl, originalArtwork } from '../artworkCache'

const legacyArtworkOrigin = 'https://boxplayer-api-673444103572.europe-west1.run.app'
const categoryArtworkOrigins = new Set([
  'https://api.boxplayer.cc',
  'https://api.xbyvideohub.com',
  legacyArtworkOrigin,
])

export function categoryBannerArtwork(value?: string): string | undefined {
  const source = originalArtwork(value)
  if (!source) return
  try {
    const url = new URL(source)
    if (url.username || url.password || url.search || url.hash || source.includes('..')) return value
    if (categoryArtworkOrigins.has(url.origin)) {
      const match = url.pathname.match(/^\/api\/tmdb\/image\/(?:original|w\d+)\/([\w-]+\.[a-z]+)$/i)
      const origin = url.origin === legacyArtworkOrigin ? 'https://api.boxplayer.cc' : url.origin
      if (match) return cachedArtwork(origin + '/api/tmdb/image/w780/' + match[1])
    }
  } catch { return value }
  return value
}

/** Detail heroes must not stretch a thumbnail across a desktop/Retina window. */
export function detailBackdropUrl(value?: string): string {
  if (!value) return ''
  const unwrapped = originalArtwork(value) || value
  const wasCached = unwrapped !== value
  try {
    const url = new URL(normalizePublicArtworkUrl(unwrapped))
    if (url.hostname === 'image.tmdb.org') url.pathname = url.pathname.replace(/^\/t\/p\/w\d+\//, '/t/p/original/')
    else url.pathname = url.pathname.replace(/^(.*\/api\/tmdb\/image\/)w\d+\//, '$1original/')
    return wasCached ? (cachedArtwork(url.href) || url.href) : url.href
  } catch { return value }
}
