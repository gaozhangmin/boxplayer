import {getCurrentWindow,LogicalPosition} from '@tauri-apps/api/window'
import {listen} from '@tauri-apps/api/event'
import {nativeCall,asAppError} from '@/platform/native'
import {bindAudio,ensureInit,getAudioAnalyser} from './electron/module/audioplayer'
import {normalizeLyricPayload} from './lyricPayload'
import {releaseMedia} from './mediaPorts'
import {PlaybackEnvelope} from '@/features/music/playbackEnvelope'
import {prepareWebAudio,releaseWebAudio} from './webAudioSource'
import {NativeMusicDecks} from './nativeMusicDecks'
let activeSession='',webAudio:HTMLAudioElement|undefined,usingWeb=false
let pendingWebLoad:AbortController|undefined
const ok=(extra={})=>({ok:true,...extra})
let installation:Promise<void>|undefined
export function installMediaWindowBridge(){return installation??=(installBridge().catch(error=>{installation=undefined;throw error}))}
async function installBridge(){
 let nativeCapable=false,usingNativeDecks=false
 let legacyLoadRevision=0
 const prepareUrl=async(url:string)=>{
  if(/^(?:mediafile:\/\/localhost\/|https?:\/\/mediafile\.localhost\/)/.test(url))await nativeCall('media_restore_audio',{url})
  await nativeCall('music_audio_validate_source',{url})
  return url
 }
 const nativeDecks=new NativeMusicDecks(nativeCall,prepareUrl)
 const envelope=new PlaybackEnvelope(()=>activeSession,async(sessionId,action,value)=>{
  if(sessionId!==activeSession)return
  if(usingWeb&&webAudio){const audio=webAudio;switch(action){case'play':await audio.play();break;case'pause':audio.pause();break;case'stop':audio.pause();audio.currentTime=0;break;case'seek':audio.currentTime=Math.max(0,Number(value));break;case'setVolume':audio.volume=Math.max(0,Math.min(1,Number(value)/100));break;case'setSpeed':audio.playbackRate=Math.max(.25,Math.min(4,Number(value)));break;default:throw Error('音乐控制未支持')}}
  else await nativeCall('music_audio_control',{input:{sessionId,action,value:value??null,property:null,propertyValue:null}})
 })
 const win=getCurrentWindow();const label=win.label;const stops:Array<()=>void>=[]
 window.WebToWindow=(data,callback)=>{void (async()=>{if(data.cmd==='enterfullscreen'||data.cmd==='exitfullscreen'){await win.setFullscreen(data.cmd==='enterfullscreen');callback?.('success')}else if(data.cmd==='close')await win.close();else if(data.cmd==='minsize')await win.minimize();else if(data.cmd==='maxsize')await win.toggleMaximize();else if(data.cmd==='move'){const p=await win.outerPosition(),scale=await win.scaleFactor();await win.setPosition(new LogicalPosition(p.x/scale+Number(data.dx||0),p.y/scale+Number(data.dy||0)))}})().catch(()=>{})}
 window.WebOpenWindow=data=>void nativeCall('media_window_open',{kind:'reader',payload:{view:'reader',book:data.data}})
 window.WebOpenLyric=()=>void nativeCall('media_window_open',{kind:'lyrics',payload:{}})
 window.WebCloseLyric=()=>void nativeCall('media_lyrics_close')
 window.WebSendLyric=data=>void nativeCall('media_lyric_send',{data}).catch(()=>{})
 window.WebMusicAudioCapability=async()=>{try{nativeCapable=await nativeCall<boolean>('music_audio_capability')===true}catch{nativeCapable=false}return {available:nativeCapable}}
 window.WebMusicAudioSpectrum=async()=>{
  if(usingNativeDecks)return nativeDecks.spectrum()
  if(usingWeb||!activeSession)return null
  const owner=activeSession
  const frame=await nativeCall<import('@/features/music/mineradio/NativeSpectrum').NativeSpectrumFrame|null>('music_audio_spectrum')
  return !usingWeb&&owner===activeSession&&frame?.sessionId===owner?frame:null
 }
 const loadLegacy=async(data:any)=>{
  const revision=++legacyLoadRevision
  data={...data,url:await prepareUrl(data.url)}
  if(revision!==legacyLoadRevision)return{ok:false,error:'音乐会话已变化'}
  const previous=activeSession,previousNative=!usingWeb,session=data.sessionId;activeSession=session;envelope.reset(session);pendingWebLoad?.abort();releaseWebAudio(webAudio);webAudio=undefined;usingWeb=false
  if(previous&&previousNative)await nativeCall('music_audio_control',{input:{sessionId:previous,action:'stop',value:null,property:null,propertyValue:null}}).catch(()=>{})
  if(activeSession!==session)return{ok:false,error:'音乐会话已变化'}
  const audio=new Audio();
  const pending=new AbortController();pendingWebLoad=pending
  try{
   webAudio=audio
   await prepareWebAudio(audio,data.url,pending.signal)
   if(activeSession!==data.sessionId){releaseWebAudio(audio);return{ok:false,error:'音乐会话已变化'}}bindAudio(audio);ensureInit();getAudioAnalyser();usingWeb=true;return ok()
  }catch{
   if(webAudio===audio){releaseWebAudio(audio);webAudio=undefined}
   if(activeSession!==session)return{ok:false,error:'音乐会话已变化'}
   try{await nativeCall('music_audio_load',{sessionId:data.sessionId,url:data.url});return ok()}catch(e){return{ok:false,error:asAppError(e).message}}
  }finally{
   if(pendingWebLoad===pending)pendingWebLoad=undefined
  }
 }
 window.WebMpvEmbeddedLoad=async data=>{if(usingNativeDecks){await nativeDecks.stop();usingNativeDecks=false}return loadLegacy(data)}
 window.WebMusicAudioLoad=async data=>{
  if(!nativeCapable){if(data.prepare)return{ok:false,error:'预载音乐暂不可用'};return window.WebMpvEmbeddedLoad!(data)}
  if(!data.prepare){legacyLoadRevision++;pendingWebLoad?.abort();releaseWebAudio(webAudio);webAudio=undefined;usingWeb=false;activeSession='';envelope.reset('');usingNativeDecks=true}
  return nativeDecks.load(data)
 }
 window.WebMusicAudioControl=window.WebMpvEmbeddedControl=async data=>{
  if(usingNativeDecks)return nativeDecks.control(data)
  if(data.sessionId!==activeSession)return{ok:false,error:'音乐会话已变化'}
  try{
   if(data.action==='fadePlay'||data.action==='fadePause')await envelope.fade(data.sessionId,data.action==='fadePlay',Number(data.value))
   else if(data.action==='setVideoProperty'){if(!usingWeb)await nativeCall('music_audio_control',{input:{sessionId:data.sessionId,action:data.action,value:null,property:data.property??null,propertyValue:data.propertyValue??null}})}
   else await envelope.control(data.sessionId,data.action,data.value)
   return ok()
  }catch(e){return{ok:false,error:asAppError(e).message}}
 }
 window.WebMusicAudioStatus=window.WebMpvEmbeddedStatus=async()=>{if(usingNativeDecks)return nativeDecks.status();if(usingWeb&&webAudio){const a=webAudio;return ok({sessionId:activeSession,status:{position:a.currentTime,duration:Number.isFinite(a.duration)?a.duration:0,paused:a.paused,playing:!a.paused,ended:a.ended,buffering:a.readyState<3,loading:a.readyState===0,volume:a.volume*100}})}const status=await nativeCall<any>('music_audio_status');return ok({sessionId:status.sessionId,status})}
 window.WebReadMusicLocal=async input=>{
  if(!/^(?:mediafile:\/\/localhost\/|https?:\/\/mediafile\.localhost\/)/.test(input.url))throw Error('Local file locator required')
  const offset=input.offset,length=input.length||0
  if(offset!==undefined&&(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||length>65536))throw Error('Invalid local audio range')
  await nativeCall('media_restore_audio',{url:input.url})
  const response=await fetch(input.url,{method:offset===undefined?'HEAD':'GET',headers:{Range:offset===undefined?'bytes=0-0':`bytes=${offset}-${offset+length-1}`},signal:AbortSignal.timeout(8000)})
  const range=response.headers.get('Content-Range'),version=response.headers.get('ETag')||''
  const size=Number(range?.split('/')[1])
  if(response.status!==206||!Number.isSafeInteger(size)||size<0||!version){await response.body?.cancel();throw Error('Local audio range unavailable')}
  if(input.version&&input.version!==version){await response.body?.cancel();throw Error('Local audio changed during parsing')}
  if(offset===undefined){await response.body?.cancel();return {size,version}}
  if(!range?.startsWith(`bytes ${offset}-`)){await response.body?.cancel();throw Error('Incorrect local audio range')}
  const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length!==length)throw Error('Incomplete local audio range')
  let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte)
  return {size,version,base64:btoa(binary)}
 }
 window.WebReadMusicHead=async()=>{throw Error('Network audio metadata reads are disabled')}
 window.WebConfigureGlobalHotkeys=bindings=>nativeCall('media_hotkeys_configure',{bindings})
 window.WebOnGlobalHotkey = callback => {
  let off: (() => void) | undefined
  let disposed = false
  void listen('music:hotkey', event => {
   if (!disposed) callback(event.payload)
  }, {target: {kind: 'WebviewWindow', label}}).then(stop => {
   if (disposed) stop()
   else off = stop
  })
  return () => {
   disposed = true
   off?.()
  }
 }
 const listeners=new Map<string,Array<(event:any,data:any)=>void>>()
 window.Electron={ipcRenderer:{on(name,callback){listeners.set(name,[...(listeners.get(name)||[]),callback]);if(label==='lyrics'&&['lyricData','lyricConfig'].includes(name))void nativeCall('media_window_state').then(data=>callback(null,normalizeLyricPayload(data)))},send(name,data){if(name==='WebToWindow')window.WebToWindow?.(data)},removeAllListeners(name){listeners.delete(name)}}}
 stops.push(await listen('media:lyric',event=>{for(const name of ['lyricData','lyricConfig'])for(const cb of listeners.get(name)||[])cb(null,normalizeLyricPayload(event.payload))}))
 if(label==='lyrics'){const data=await nativeCall('media_window_state');queueMicrotask(()=>{for(const cb of listeners.get('lyricData')||[])cb(null,normalizeLyricPayload(data))})}
 window.addEventListener('unload',()=>{pendingWebLoad?.abort();releaseWebAudio(webAudio);void nativeDecks.stop();for(const stop of stops)stop();void releaseMedia()},{once:true})
 if('mediaSession'in navigator){for(const [action,command]of [['play','play'],['pause','pause'],['nexttrack','next'],['previoustrack','prev']] as const){navigator.mediaSession.setActionHandler(action,()=>{window.dispatchEvent(new CustomEvent('boxplayer:media-key',{detail:command}))})}}
}
