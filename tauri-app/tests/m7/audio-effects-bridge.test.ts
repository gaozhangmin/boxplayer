import {expect,it,vi} from 'vitest'
import {flushPromises} from '@vue/test-utils'
const transport=vi.hoisted(()=>({call:vi.fn(async()=>null)}))
vi.mock('@/platform/native',()=>({nativeCall:transport.call,asAppError:(e:any)=>({message:e.message||String(e)})}))
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({label:'main'}),LogicalPosition:class{}}))
vi.mock('@tauri-apps/api/event',()=>({listen:vi.fn(async()=>()=>{})}))
vi.mock('@/features/media/mediaPorts',()=>({releaseMedia:vi.fn(async()=>{})}))
vi.mock('@/features/media/nativeHttp',()=>({nativeFetch:vi.fn()}))
import {installMediaWindowBridge} from '@/features/media/windowBridge'
import {listen} from '@tauri-apps/api/event'
import {setEqBand,resetEq,getPlayingAudioAnalyser} from '@/features/media/electron/module/audioplayer'
class Param {value=0;setTargetAtTime(v:number){this.value=v}}
class Node {connections:Node[]=[];frequency=new Param();gain=new Param();Q=new Param();connect(n:Node){this.connections.push(n)}disconnect(){this.connections=[]}}
const contexts:Context[]=[]
class Context {
 filters:Node[]=[];source=new Node();destination=new Node();state='running';currentTime=0;close=vi.fn(async()=>{});resume=vi.fn(async()=>{});bound?:HTMLAudioElement
 constructor(){contexts.push(this)}
 createAnalyser(){return new Node()}
 createBiquadFilter(){const n=new Node();this.filters.push(n);return n}
 createPanner(){return new Node()}
 createGain(){return new Node()}
 createMediaElementSource(audio:HTMLAudioElement){this.bound=audio;return this.source}
}
const audios:FakeAudio[]=[]
it('subscribes to music shortcuts for the current music webview', async () => {
 await installMediaWindowBridge()
 const dispose = window.WebOnGlobalHotkey!(vi.fn())
 expect(listen).toHaveBeenCalledWith('music:hotkey', expect.any(Function), {
  target: {kind: 'WebviewWindow', label: 'main'},
 })
 dispose()
 await flushPromises()
})
class FakeAudio {
 preload='';crossOrigin='';currentTime=0;duration=20;volume=1;playbackRate=1;paused=true;ended=false;readyState=4;onloadedmetadata?:()=>void;onerror?:()=>void
 constructor(){audios.push(this)}
 private address=''
 load=vi.fn()
 removeAttribute(name:string){if(name==='src')this.address=''}
 get src(){return this.address}
 autoMetadata=true
 set src(value:string){this.address=value;if(this.autoMetadata)queueMicrotask(()=>this.onloadedmetadata?.())}
 addEventListener(){} pause(){this.paused=true}async play(){this.paused=false}
}
it('connects decoded playback through the actual EQ graph, applies controls and rebuilds it for the next track',async()=>{
 vi.stubGlobal('Audio',FakeAudio);vi.stubGlobal('AudioContext',Context)
 try{
  expect(getPlayingAudioAnalyser()).toBeNull();expect(contexts).toHaveLength(0)
  await installMediaWindowBridge()
  expect(await window.WebMusicAudioLoad!({sessionId:'one',url:'http://127.0.0.1:12345/test-one.wav'} as any)).toMatchObject({ok:true})
  expect(contexts).toHaveLength(1);const first=contexts[0]!;expect(first.bound).toBe(audios[0]);expect(first.filters).toHaveLength(10)
  expect(first.source.connections[0]!.connections[0]).toBe(first.filters[0])
  expect(first.filters.at(-1)!.connections[0]!.connections[0]!.connections).toContain(first.destination)
  setEqBand(1000,6);expect(first.filters[5]!.gain.value).toBe(6)
  await window.WebMusicAudioControl!({sessionId:'one',action:'play'} as any);expect(audios[0]!.paused).toBe(false)
  const analyser=getPlayingAudioAnalyser();expect(analyser).toBe(first.source.connections[0])
  expect(await window.WebMusicAudioLoad!({sessionId:'two',url:'http://127.0.0.1:12345/test-two.wav'} as any)).toMatchObject({ok:true})
  expect(audios[0]!.paused).toBe(true);expect(first.close).toHaveBeenCalledOnce();expect(contexts).toHaveLength(2)
  expect(audios[0]!.src).toBe('');expect(audios[0]!.load).toHaveBeenCalledOnce()
  expect(contexts[1]!.bound).toBe(audios[1]);expect(contexts[1]!.filters[5]!.gain.value).toBe(6)
  expect(getPlayingAudioAnalyser()).toBeNull()
  await window.WebMusicAudioControl!({sessionId:'two',action:'play'} as any)
  expect(getPlayingAudioAnalyser()).not.toBe(analyser)
  expect(getPlayingAudioAnalyser()).toBe(contexts[1]!.source.connections[0])
  contexts[1]!.state='closed';expect(getPlayingAudioAnalyser()).toBeNull();contexts[1]!.state='running'
  expect(await window.WebMusicAudioControl!({sessionId:'one',action:'play'} as any)).toMatchObject({ok:false});expect(audios[0]!.paused).toBe(true)
  resetEq();expect(contexts[1]!.filters.every(f=>f.gain.value===0)).toBe(true)
  expect(transport.call).not.toHaveBeenCalledWith('music_audio_load',expect.anything())
 }finally{resetEq();vi.unstubAllGlobals()}
})
it('falls back to the native engine when the WebAudio graph cannot be created',async()=>{
 vi.stubGlobal('Audio',FakeAudio);vi.stubGlobal('AudioContext',class{constructor(){throw Error('AudioContext unavailable')}})
 try{transport.call.mockClear();expect(await window.WebMusicAudioLoad!({sessionId:'fallback',url:'http://127.0.0.1:12345/test-fallback.wav'} as any)).toMatchObject({ok:true});expect(transport.call).toHaveBeenCalledWith('music_audio_load',{sessionId:'fallback',url:'http://127.0.0.1:12345/test-fallback.wav'});expect(audios.at(-1)!.paused).toBe(true);expect(audios.at(-1)!.src).toBe('');expect(audios.at(-1)!.load).toHaveBeenCalledOnce();expect(audios.at(-1)!.onloadedmetadata).toBeNull();expect(audios.at(-1)!.onerror).toBeNull();expect(getPlayingAudioAnalyser()).toBeNull()}finally{vi.unstubAllGlobals()}
})
it('restores a selected local grant before decoding and stops if restoration fails',async()=>{
 vi.stubGlobal('Audio',FakeAudio);vi.stubGlobal('AudioContext',Context)
 const url='mediafile://localhost/'+'a'.repeat(32)
 try{
  transport.call.mockClear()
  expect(await window.WebMusicAudioLoad!({sessionId:'restored-local',url} as any)).toMatchObject({ok:true})
  expect(transport.call).toHaveBeenCalledWith('media_restore_audio',{url})
  expect(audios.at(-1)!.src).toBe(url)
  const count=audios.length
  transport.call.mockImplementation(async(command?:string)=>{if(command==='media_restore_audio')throw Error('selected file unavailable');return null})
  await expect(window.WebMusicAudioLoad!({sessionId:'missing-local',url} as any)).rejects.toThrow('selected file unavailable')
  expect(audios).toHaveLength(count)
 }finally{transport.call.mockImplementation(async()=>null);vi.unstubAllGlobals()}
})
it('cancels superseded metadata reads immediately and only falls back the current session',async()=>{
 let created=0
 class FirstHangs extends FakeAudio {constructor(){super();this.autoMetadata=++created!==1}}
 vi.stubGlobal('Audio',FirstHangs);vi.stubGlobal('AudioContext',Context)
 try{
  transport.call.mockClear()
  const old=window.WebMusicAudioLoad!({sessionId:'superseded',url:'http://127.0.0.1:12345/old.wma'} as any)
  await flushPromises();const abandoned=audios.at(-1)!
  expect(abandoned.src).toContain('/old.wma')
  expect(await window.WebMusicAudioLoad!({sessionId:'replacement',url:'http://127.0.0.1:12345/new.wav'} as any)).toMatchObject({ok:true})
  expect(await old).toMatchObject({ok:false})
  expect(abandoned.src).toBe('');expect(abandoned.load).toHaveBeenCalledOnce();expect(abandoned.onloadedmetadata).toBeNull();expect(abandoned.onerror).toBeNull()
  expect(transport.call.mock.calls.some(([cmd,input]:any[])=>cmd==='music_audio_load'&&input?.sessionId==='superseded')).toBe(false)
 }finally{vi.unstubAllGlobals()}
})
it('unloads a timed-out WebKit request before native decoding begins',async()=>{
 class Hangs extends FakeAudio {constructor(){super();this.autoMetadata=false}}
 vi.stubGlobal('Audio',Hangs);vi.stubGlobal('AudioContext',Context);vi.useFakeTimers()
 try{
  transport.call.mockClear()
  const loading=window.WebMusicAudioLoad!({sessionId:'timeout-native',url:'http://127.0.0.1:12345/timeout.wma'} as any)
  await flushPromises();const abandoned=audios.at(-1)!
  transport.call.mockImplementation(async(command?:string)=>{if(command==='music_audio_load'){expect(abandoned.src).toBe('');expect(abandoned.onerror).toBeNull()}return null})
  await vi.advanceTimersByTimeAsync(2001)
  expect(await loading).toMatchObject({ok:true})
  expect(abandoned.load).toHaveBeenCalledOnce()
  expect(transport.call).toHaveBeenCalledWith('music_audio_load',{sessionId:'timeout-native',url:'http://127.0.0.1:12345/timeout.wma'})
 }finally{transport.call.mockImplementation(async()=>null);vi.useRealTimers();vi.unstubAllGlobals()}
})
it('checks an existing native audio grant before either transport and never turns a bare URL into public audio',async()=>{
 vi.stubGlobal('Audio',FakeAudio);vi.stubGlobal('AudioContext',Context)
 let capable=false
 transport.call.mockImplementation(async(command?:string):Promise<any>=>{
  if(command==='music_audio_capability')return capable
  if(command==='music_audio_validate_source')throw Error('not an owned audio grant')
  if(command==='media_public_prepare')return 'http://127.0.0.1:12345/forged-audio'
  return null
 })
 try{
  for(const mode of [false,true]){
   capable=mode;await window.WebMusicAudioCapability!()
   for(const url of ['https://catalog.example/song.flac','https://mediafile.localhost.evil.invalid/song.flac','http://127.0.0.1:12345/unowned','file:///unselected.flac','blob:unselected']){
    transport.call.mockClear();const count=audios.length
    expect(await window.WebMusicAudioLoad!({sessionId:'unowned',url}).catch(()=>({ok:false}))).toMatchObject({ok:false})
    expect(audios).toHaveLength(count)
    expect(transport.call).not.toHaveBeenCalledWith('media_public_prepare',expect.anything())
    expect(transport.call).not.toHaveBeenCalledWith('music_audio_load',expect.anything())
   }
  }
 }finally{transport.call.mockImplementation(async()=>null);await window.WebMusicAudioCapability!();vi.unstubAllGlobals()}
})

it('does not let delayed legacy authorization replace a newer selected song',async()=>{
 vi.stubGlobal('Audio',FakeAudio);vi.stubGlobal('AudioContext',Context)
 let release!:()=>void
 transport.call.mockImplementation(async(command?:string,args?:any):Promise<any>=>{
  if(command==='music_audio_capability')return false
  if(command==='music_audio_validate_source'&&args.url.endsWith('/old'))await new Promise<void>(resolve=>{release=resolve})
  return null
 })
 try{
  await window.WebMusicAudioCapability!()
  const old=window.WebMusicAudioLoad!({sessionId:'old-validation',url:'http://127.0.0.1:12345/old'})
  await flushPromises()
  expect(await window.WebMusicAudioLoad!({sessionId:'new-validation',url:'http://127.0.0.1:12345/new'})).toMatchObject({ok:true})
  release();expect(await old).toMatchObject({ok:false})
  expect(await window.WebMusicAudioStatus!()).toMatchObject({sessionId:'new-validation'})
 }finally{release?.();transport.call.mockImplementation(async()=>null);vi.unstubAllGlobals()}
})

it('uses native dual-deck capability and exposes prepared status without creating a second WebAudio transport',async()=>{
 vi.stubGlobal('Audio',FakeAudio);vi.stubGlobal('AudioContext',Context)
 const before=audios.length;let active='native-one',prepared=''
 transport.call.mockImplementation(async(command?:string,args?:any):Promise<any>=>{
  if(command==='music_audio_capability')return true
  if(command==='music_audio_load'){if(args.prepare)prepared=args.sessionId;else active=args.sessionId;return null}
  if(command==='music_audio_control'&&args.input.action==='activatePrepared'){active=args.input.nextSessionId;prepared=''}
  if(command==='music_audio_status')return {sessionId:active,preparedSessionId:prepared,preparedReady:!!prepared,transitioning:false,paused:false}
  if(command==='music_audio_spectrum')return {sessionId:active,sampleRate:48000,bins:Array(128).fill(1)}
  return null
 })
 try{
  expect(await window.WebMusicAudioCapability!()).toEqual({available:true})
  expect(await window.WebMusicAudioLoad!({sessionId:'native-one',url:'mediafile://localhost/native-one'})).toMatchObject({ok:true})
  expect(transport.call).toHaveBeenCalledWith('media_restore_audio',{url:'mediafile://localhost/native-one'})
  expect(await window.WebMusicAudioLoad!({sessionId:'native-two',url:'mediafile://localhost/native-two',prepare:true,ownerSessionId:'native-one'})).toMatchObject({ok:true})
  expect(await window.WebMusicAudioStatus!()).toMatchObject({sessionId:'native-one',preparedSessionId:'native-two',preparedReady:true})
  expect(await window.WebMusicAudioControl!({sessionId:'native-one',action:'activatePrepared',nextSessionId:'native-two'})).toMatchObject({ok:true,sessionId:'native-two'})
  expect(await window.WebMusicAudioSpectrum!()).toMatchObject({sessionId:'native-two',sampleRate:48000})
  expect(audios).toHaveLength(before)
  await window.WebMusicAudioControl!({sessionId:'native-two',action:'stop'})
 }finally{transport.call.mockImplementation(async()=>null);await window.WebMusicAudioCapability!();vi.unstubAllGlobals()}
})
