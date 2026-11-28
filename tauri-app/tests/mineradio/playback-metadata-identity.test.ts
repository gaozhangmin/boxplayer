import {afterEach,expect,it,vi} from 'vitest'
const post=vi.hoisted(()=>vi.fn())
vi.mock('@/features/media/nativeHttp',()=>({default:{post}}))
import {clearMusicMetaCache,fetchMusicMetadata} from '@/features/media/electron/utils/musicMetadata'
afterEach(()=>{clearMusicMetaCache();post.mockReset()})

it('does not reuse a replacement metadata result for a request that preserves the selected identity',async()=>{
  post.mockResolvedValue({data:{matches:[{id:'playback',title:'想你就写信 (30秒Live片段)',artist:'其他歌手',artworkURL:'https://catalog.example/clip-cover.jpg',confidence:.99,provider:'catalog'}]}})
  const q={filename:'想你就写信 (Live) - 甲&乙.flac',titleHint:'想你就写信 (Live)',artistHint:'甲&乙',durationSec:238,includeLyrics:false}
  expect((await fetchMusicMetadata(q)).title).toContain('30秒')
  expect(await fetchMusicMetadata({...q,preserveHints:true})).toMatchObject({title:q.titleHint,artist:q.artistHint,cover:'',metadataSources:['filename']})
  expect(post).toHaveBeenCalledTimes(2)
})

it('queries lyrics with the selected title, artists and actual duration after rejecting a clip match',async()=>{
  post.mockResolvedValueOnce({data:{matches:[{id:'playback',title:'现场歌曲 (30秒片段)',artist:'甲',confidence:.99,provider:'catalog'}]}})
    .mockResolvedValueOnce({data:{lyrics:'[00:01]本地歌曲的歌词',provider:'lyrics'}})
  const result=await fetchMusicMetadata({filename:'现场歌曲 (Live) - 甲&乙.flac',titleHint:'现场歌曲 (Live)',artistHint:'甲&乙',durationSec:238,preserveHints:true})
  expect(post.mock.calls[1][1]).toEqual({title:'现场歌曲 (Live)',artist:'甲&乙',album:'',durationSec:238})
  expect(result.lines).toEqual([{time:1,text:'本地歌曲的歌词'}])
  expect(result.metadataSources).toEqual(['filename','lyrics:lyrics'])
})
