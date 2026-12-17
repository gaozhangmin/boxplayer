import {beforeEach,describe,expect,it,vi} from 'vitest'
import {nativeCall} from '@/platform/native'
import {fileView,openMediaFile} from '@/features/media/openMedia'
import {parsePodcast} from '@/features/media/podcasts'
import {convertMhtml} from '@/features/media/mhtml'
import http,{nativeFetch} from '@/features/media/nativeHttp'
import {matchingSubtitles} from '@/features/player/subtitleCandidates'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn()}))
beforeEach(()=>vi.mocked(nativeCall).mockReset())
describe('M7 native entry boundaries',()=>{
 it('routes original formats into independent windows and leaves videos on the player path',async()=>{
  for(const [name,view]of [['song.flac','music'],['book.epub','reader'],['a.docx','docx'],['a.xlsx','sheet'],['photo.png','image'],['code.rs','code'],['slide.pptx','office'],['archive.mht','mhtml']] as const)expect(fileView(name)).toBe(view)
  expect(fileView('Ghost.in.the.Shell.SAC2045.S01E06.DIS.ts')).toBeUndefined()
  expect(await openMediaFile({sourceId:'local',fileId:'sub/movie.mkv',name:'movie.mkv'})).toBe(false)
  expect(await openMediaFile({sourceId:'account',fileId:'video-ts',name:'Ghost.in.the.Shell.SAC2045.S01E06.DIS.ts'})).toBe(false)
  await openMediaFile({sourceId:'account',fileId:'private/id',name:'song.flac'})
  expect(nativeCall).toHaveBeenCalledTimes(1);expect(nativeCall).toHaveBeenCalledWith('media_window_open',expect.objectContaining({kind:'music',payload:expect.objectContaining({track:expect.objectContaining({user_id:'account',file_id:'private/id'})})}))
 })
 it('parses RSS and Atom but excludes credential and script enclosures',()=>{
  expect(parsePodcast('<rss><channel><item><title>One</title><enclosure url="/audio.mp3"/></item><item><enclosure url="javascript:alert(1)"/></item><item><enclosure url="https://user:secret@example.org/audio"/></item></channel></rss>','https://example.org/feed').map(x=>x.url)).toEqual(['https://example.org/audio.mp3'])
  expect(parsePodcast('<feed><entry><id>a</id><title>Atom</title><link rel="enclosure" href="https://example.org/a.ogg"/></entry></feed>','https://example.org').map(x=>x.id)).toEqual(['a'])
 })
 it('renders actual MHTML converter output without executable elements',()=>{
  const archive='MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="boxplayerMhtmlBoundary0123"\r\n\r\n--boxplayerMhtmlBoundary0123\r\nContent-Type: text/html\r\nContent-Transfer-Encoding: quoted-printable\r\nContent-Location: https://example.org/\r\n\r\n<html><body><p>Safe fixture</p><script>alert(1)</script><img onerror="alert(2)" src="file:///private/data"/><iframe srcdoc="bad"></iframe></body></html>\r\n--boxplayerMhtmlBoundary0123--\r\n'
  const html=convertMhtml(archive);expect(html).toContain('Safe fixture');expect(html).not.toMatch(/<script|<iframe|onerror|file:\/\//i)
 })
 it('preserves binary public responses and caller cancellation',async()=>{
  vi.mocked(nativeCall).mockResolvedValue({status:200,headers:{'content-type':'image/png'},body:btoa('binary')})
  const result=await http.get('https://example.org/cover',{responseType:'arraybuffer'});expect([...new Uint8Array(result.data)]).toEqual([...new TextEncoder().encode('binary')])
  const abort=new AbortController();abort.abort();await expect(nativeFetch('https://example.org/feed',{signal:abort.signal})).rejects.toMatchObject({name:'AbortError'})
 })
 it('discovers bounded language subtitles without confusing similarly named films',()=>{
  const rows=[{id:'1',name:'Film.zh.srt',isDirectory:false},{id:'2',name:'Film2.srt',isDirectory:false},{id:'3',name:'Film.ass',isDirectory:true}]
  expect(matchingSubtitles('Film.mkv',rows)).toEqual([{fileId:'1',title:'Film.zh.srt'}])
 })
})
it('adapts current/next desktop lyric messages and retains full original timelines',async()=>{
 const {normalizeLyricPayload}=await import('@/features/media/lyricPayload');expect(normalizeLyricPayload({text:'Current',next:'Next',playing:true,locked:false})).toMatchObject({lines:[{time:0,text:'Current'},{time:1,text:'Next'}],activeIndex:0,isPlaying:true,isLocked:false});const lines=[{time:2,text:'Original'}];expect(normalizeLyricPayload({lines,activeIndex:1,isPlaying:true}).lines).toBe(lines)
})
it('adapts original rich lyric appearance with bounded finite values',async()=>{
 const {lyricAppearance}=await import('@/features/media/lyricPayload')
 expect(lyricAppearance({fontSize:40,fontFamily:'serif',fontWeight:500,letterSpacing:2,lineHeight:1.6,lyricScale:1.2,y:.7,primaryColor:'#44ff77',secondaryColor:'#cccccc',backgroundOpacity:.4,highlightFollow:false})).toMatchObject({fontSize:40,fontFamily:'serif',fontWeight:500,letterSpacing:2,lineHeight:1.6,scale:1.2,y:.7,primaryColor:'#44ff77',secondaryColor:'#cccccc',backgroundOpacity:.4,highlightFollow:false})
 expect(lyricAppearance({fontSize:Infinity,opacity:-5,y:5,primaryColor:'url(https://invalid)'})).toMatchObject({fontSize:28,opacity:.15,y:1,primaryColor:'#ffffff'})
})
