import {isNative} from '@/platform/native'
/** Public images go through native bounded disk cache. Account-bearing images
 * continue using their existing native account-bound Blob adapter. */
const KUGOU_ARTWORK_HOSTS=new Set(['imge.kugou.com','imgessl.kugou.com','singerimg.kugou.com'])
const QQ_ARTWORK_HOSTS=new Set(['y.qq.com','y.gtimg.cn'])
const LEGACY_TMDB_ARTWORK_HOST='boxplayer-api-673444103572.europe-west1.run.app'
const TMDB_ARTWORK_HOSTS=new Set(['api.boxplayer.cc','api.xbyvideohub.com'])
const ITUNES_ARTWORK_HOST=/^is\d+-ssl\.mzstatic\.com$/

export function normalizePublicArtworkUrl(url:string):string{
 try{
  const parsed=new URL(url)
  if(parsed.port||parsed.search||parsed.hash||parsed.username||parsed.password||parsed.pathname.includes('..'))return url
  if(parsed.protocol==='https:'&&parsed.hostname===LEGACY_TMDB_ARTWORK_HOST&&parsed.pathname.startsWith('/api/tmdb/image/')){
   return 'https://api.boxplayer.cc'+parsed.pathname
  }
  if(parsed.protocol==='https:'&&parsed.hostname==='image.tmdb.org'){
   const match=parsed.pathname.match(/^\/t\/p\/(original|w\d+)\/([^?#]+)$/)
   if(match)return `https://api.boxplayer.cc/api/tmdb/image/${match[1]}/${match[2]}`
  }
 }catch{}
 return url
}

export function isPublicCacheableArtwork(parsed:URL):boolean{
 if(parsed.port||parsed.search||parsed.hash||parsed.username||parsed.password||parsed.pathname.includes('..'))return false
 const host=parsed.hostname,path=parsed.pathname
 if(parsed.protocol==='https:'){
  if(TMDB_ARTWORK_HOSTS.has(host))return path.startsWith('/api/tmdb/image/')
  if(QQ_ARTWORK_HOSTS.has(host))return path.startsWith('/music/photo_new/')
  if(KUGOU_ARTWORK_HOSTS.has(host)||host==='coverartarchive.org'||ITUNES_ARTWORK_HOST.test(host))return path.startsWith('/')&&path.length>1
  return false
 }
 if(parsed.protocol==='http:')return KUGOU_ARTWORK_HOSTS.has(host)&&path.startsWith('/')&&path.length>1
 return false
}

export function cachedArtwork(url:string|undefined):string|undefined{
 if(!url||!isNative()||url.includes('..'))return url
 const normalized=normalizePublicArtworkUrl(url)
 try{const parsed=new URL(normalized);if(!isPublicCacheableArtwork(parsed))return normalized
 const scheme=/Windows|Android/.test(navigator.userAgent)?'http://mscache.localhost':'mscache://localhost'
 return scheme+'/image?url='+encodeURIComponent(normalized)
 }catch{return normalized}
}

export function cachedLocalArtworkUrl(key:string):string{
 const scheme=/Windows|Android/.test(navigator.userAgent)?'http://mscache.localhost':'mscache://localhost'
 return scheme+'/local-artwork?key='+encodeURIComponent(key)
}

export function originalArtwork(url:string|undefined):string|undefined{
 if(!url)return url
 try{const parsed=new URL(url);if(parsed.protocol==='mscache:'||parsed.hostname==='mscache.localhost'){if(parsed.pathname==='/local-artwork')return url;return parsed.searchParams.get('url')||undefined}}catch{}
 return url
}
