import {isNative} from '@/platform/native'
/** Public images go through native bounded disk cache. Account-bearing images
 * continue using their existing native account-bound Blob adapter. */
const KUGOU_ARTWORK_HOSTS=new Set(['imge.kugou.com','imgessl.kugou.com','singerimg.kugou.com'])
const QQ_ARTWORK_HOSTS=new Set(['y.qq.com','y.gtimg.cn'])
const TMDB_ARTWORK_HOSTS=new Set(['api.boxplayer.cc','api.xbyvideohub.com'])
const ITUNES_ARTWORK_HOST=/^is\d+-ssl\.mzstatic\.com$/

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
 try{const parsed=new URL(url);if(!isPublicCacheableArtwork(parsed))return url
 const scheme=/Windows|Android/.test(navigator.userAgent)?'http://mscache.localhost':'mscache://localhost'
 return scheme+'/image?url='+encodeURIComponent(url)
 }catch{return url}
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
