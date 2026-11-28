import {afterEach,expect,it,vi} from 'vitest'
import {analyzeAudioSourceBeat} from '@/features/media/electron/utils/radio/BeatAnalyzer'
import {nativeFetch} from '@/features/media/nativeHttp'
import {getCachedBeatMap,setCachedBeatMap} from '@/features/media/electron/utils/radio/BeatMapCache'
vi.mock('@/features/media/nativeHttp',()=>({nativeFetch:vi.fn()}))
vi.mock('@/features/media/electron/utils/radio/BeatMapCache',()=>({getCachedBeatMap:vi.fn(async()=>null),setCachedBeatMap:vi.fn(async()=>{})}))
vi.mock('@/features/media/electron/utils/radio/beatAnalysisWorker',async()=>{const {analyzeChannel}=await import('@/features/media/electron/utils/radio/beatAnalysisCore');return {analyzeBeatInWorker:vi.fn(async(audio:AudioBuffer,mode:'mr'|'dj')=>analyzeChannel(audio.getChannelData(0),audio.sampleRate,mode))}})
const track={user_id:'local',drive_id:'local',file_id:'sample',file_name:'sample.wav',local_url:'mediafile://localhost/sample.wav'} as any
it.each(['bytes 0-2/10','bytes 2-4/5','bytes 0-2/*','bytes 0-9/10','invalid',''])('does not decode or cache an incomplete 206 audio response: %s',range=>{
 const decode=vi.fn(async()=>({duration:1})),close=vi.fn(async()=>{})
 vi.stubGlobal('AudioContext',class{decodeAudioData=decode;close=close})
 vi.mocked(nativeFetch).mockResolvedValue(new Response(new Uint8Array([1,2,3]),{status:206,headers:range?{'Content-Range':range}:{}}))
 return expect(analyzeAudioSourceBeat({url:track.local_url},track,'mr',10)).rejects.toThrow().then(()=>{
  expect(decode).not.toHaveBeenCalled();expect(setCachedBeatMap).not.toHaveBeenCalled()
 })
})
it('accepts a 206 response only when its range and body both cover the full audio',async()=>{
 const data=new Float32Array(8000),close=vi.fn(async()=>{})
 const decode=vi.fn(async()=>({sampleRate:8000,duration:1,numberOfChannels:1,getChannelData:()=>data}))
 vi.stubGlobal('AudioContext',class{decodeAudioData=decode;close=close})
 vi.mocked(nativeFetch).mockResolvedValue(new Response(new Uint8Array([1,2,3]),{status:206,headers:{'Content-Range':'bytes 0-2/3'}}))
 expect(await analyzeAudioSourceBeat({url:track.local_url},track,'dj',1)).toMatchObject({duration:1,mode:'dj',cacheHit:false})
 expect(decode).toHaveBeenCalledOnce();expect(setCachedBeatMap).toHaveBeenCalledOnce();expect(close).toHaveBeenCalledOnce()
})
it('stops before decoding if cancellation arrives while reading the response body',async()=>{
 const controller=new AbortController(),decode=vi.fn()
 vi.stubGlobal('AudioContext',class{decodeAudioData=decode;close=vi.fn()})
 const response=new Response(new Uint8Array([1,2,3]))
 vi.spyOn(response,'arrayBuffer').mockImplementation(async()=>{controller.abort();return new Uint8Array([1,2,3]).buffer})
 vi.mocked(nativeFetch).mockResolvedValue(response)
 await expect(analyzeAudioSourceBeat({url:track.local_url},track,'mr',1,controller.signal)).rejects.toMatchObject({name:'AbortError'})
 expect(decode).not.toHaveBeenCalled();expect(setCachedBeatMap).not.toHaveBeenCalled()
})
afterEach(()=>{vi.clearAllMocks();vi.unstubAllGlobals()})
it('analyzes the resolved native source and keeps its authorization headers',async()=>{
 const data=new Float32Array(8000)
 for(let i=0;i<data.length;i++)data[i]=Math.sin(i*.07)*.4
 const close=vi.fn(async()=>{})
 vi.stubGlobal('AudioContext',class{decodeAudioData=vi.fn(async()=>({sampleRate:8000,duration:1,numberOfChannels:1,getChannelData:()=>data}));close=close})
 vi.mocked(nativeFetch).mockResolvedValue(new Response(new Uint8Array([1,2,3])))
 const signal=new AbortController().signal,headers={Authorization:'fixture-only'}
 const result=await analyzeAudioSourceBeat({url:track.local_url,headers},track,'mr',1,signal)
 expect(nativeFetch).toHaveBeenCalledWith(track.local_url,{headers,signal})
 expect(result).toMatchObject({duration:1,mode:'mr',cacheHit:false})
 expect(setCachedBeatMap).toHaveBeenCalledWith(track,'mr',1,expect.any(Object));expect(close).toHaveBeenCalledOnce()
})
it('rejects HTTP failures before decoding and excludes third-party metadata before requesting',async()=>{
 vi.mocked(nativeFetch).mockResolvedValue(new Response('unavailable',{status:403}))
 await expect(analyzeAudioSourceBeat({url:track.local_url},track,'mr')).rejects.toThrow('(403)')
 expect(setCachedBeatMap).not.toHaveBeenCalled()
 vi.mocked(nativeFetch).mockClear()
 await expect(analyzeAudioSourceBeat({url:'https://example.test/audio'},{...track,user_id:'qq'},'mr')).rejects.toThrow()
 expect(nativeFetch).not.toHaveBeenCalled()
})
it('honors cancellation while loading cached analysis',async()=>{
 const controller=new AbortController()
 vi.mocked(getCachedBeatMap).mockImplementationOnce(async()=>{controller.abort();return null})
 await expect(analyzeAudioSourceBeat({url:track.local_url},track,'mr',1,controller.signal)).rejects.toMatchObject({name:'AbortError'})
 expect(nativeFetch).not.toHaveBeenCalled()
})
