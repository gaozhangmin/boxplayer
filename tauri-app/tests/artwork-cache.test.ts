import {expect,it,vi} from 'vitest'
vi.mock('@/platform/native',()=>({isNative:()=>true}))
import {cachedArtwork} from '@/features/library/artworkCache'
import {categoryBannerArtwork,detailBackdropUrl} from '@/features/library/electron/mediaArtwork'
it('uses the native cache and a banner-size image for legacy TMDB proxy covers',()=>{
 const legacy='https://boxplayer-api-673444103572.europe-west1.run.app/api/tmdb/image/original/wide.jpg'
 const sized='https://api.boxplayer.cc/api/tmdb/image/w780/wide.jpg'
 expect(categoryBannerArtwork(legacy)).toBe(cachedArtwork(sized))
 expect(categoryBannerArtwork(cachedArtwork(sized))).toBe(cachedArtwork(sized))
 expect(categoryBannerArtwork(legacy+'?token=private')).toBe(legacy+'?token=private')
 expect(categoryBannerArtwork('https://example.org/api/tmdb/image/original/wide.jpg')).toBe('https://example.org/api/tmdb/image/original/wide.jpg')
 expect(detailBackdropUrl(sized)).toBe('https://api.boxplayer.cc/api/tmdb/image/original/wide.jpg')
})
it('rewrites public TMDB and music artwork but keeps account-bearing or disallowed URLs out of the public cache',()=>{const allowed=['https://api.boxplayer.cc/api/tmdb/image/w500/a.jpg','https://y.qq.com/music/photo_new/T002R600x600M000001abc.jpg','https://y.gtimg.cn/music/photo_new/T002R600x600M000001abc.jpg','http://imge.kugou.com/stdmusic/600/2020/cover.jpg','https://imgessl.kugou.com/stdmusic/600/2020/cover.jpg','https://singerimg.kugou.com/uploadpic/softhead/400/singer.jpg','https://is1-ssl.mzstatic.com/image/thumb/Music/cover.jpg','https://coverartarchive.org/release/abc/front.jpg'];for(const url of allowed)expect(cachedArtwork(url)).toBe('mscache://localhost/image?url='+encodeURIComponent(url));for(const source of ['blob:abc','data:image/png;base64,abc','https://server.invalid/Items/1/Images/Primary?api_key=secret','https://api.boxplayer.cc/api/tmdb/image/w500/a.jpg?token=secret','https://y.qq.com/portal/profile.html','http://y.qq.com/music/photo_new/a.jpg','https://imge.kugou.com/a.jpg?token=1','https://isabc-ssl.mzstatic.com/a.jpg','https://coverartarchive.org/release/../evil.jpg'])expect(cachedArtwork(source)).toBe(source)})
it('keeps portable metadata URLs when saving native cached artwork',async()=>{const {originalArtwork}=await import('@/features/library/artworkCache');for(const url of ['https://api.boxplayer.cc/api/tmdb/image/w500/a.jpg','https://y.qq.com/music/photo_new/T002R600x600M000001abc.jpg'])expect(originalArtwork(cachedArtwork(url))).toBe(url)})
it('rewrites legacy Cloud Run and raw image.tmdb.org URLs onto the active cached TMDB proxy', () => {
 const legacyPoster = 'https://boxplayer-api-673444103572.europe-west1.run.app/api/tmdb/image/original/38mXOIoDceMzlcbuNClVnVYvSiY.jpg'
 const tmdbDirect = 'https://image.tmdb.org/t/p/w500/38mXOIoDceMzlcbuNClVnVYvSiY.jpg'
 expect(cachedArtwork(legacyPoster)).toBe('mscache://localhost/image?url=' + encodeURIComponent('https://api.boxplayer.cc/api/tmdb/image/original/38mXOIoDceMzlcbuNClVnVYvSiY.jpg'))
 expect(cachedArtwork(tmdbDirect)).toBe('mscache://localhost/image?url=' + encodeURIComponent('https://api.boxplayer.cc/api/tmdb/image/w500/38mXOIoDceMzlcbuNClVnVYvSiY.jpg'))
 expect(detailBackdropUrl(cachedArtwork('https://api.boxplayer.cc/api/tmdb/image/w500/wide.jpg'))).toBe('mscache://localhost/image?url=' + encodeURIComponent('https://api.boxplayer.cc/api/tmdb/image/original/wide.jpg'))
})
