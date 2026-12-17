<script setup lang="ts">
import {useErrorNotice} from '@/lib/useErrorNotice'
import {AppWindow,PanelsTopLeft} from 'lucide-vue-next'
import {reloadMediaLibraries} from './libraryReload'
import {shouldReloadMediaLibrary} from '@/features/media/electron/utils/db'
import {ref,onMounted,onUnmounted,computed,watch,nextTick} from 'vue'
import {getCurrentWindow} from '@tauri-apps/api/window'
import {listen} from '@tauri-apps/api/event'
import {nativeCall} from '@/platform/native'
import {useI18n} from '@/lib/i18n'
import WebPreviewForm from '@/features/media/WebPreviewForm.vue'
import {convertMhtml} from '@/features/media/mhtml'
import {readMediaText} from '@/features/media/mediaPorts'
import PodcastEpisodes from '@/features/media/PodcastEpisodes.vue'
import AppFrame from '@/components/AppFrame.vue'
import WindowBar from '@/components/WindowBar.vue'
import PageMusicLibrary from '@/features/media/electron/layout/PageMusicLibrary.vue'
import PageMusic from '@/features/media/electron/layout/PageMusic.vue'
import PageBookLibrary from '@/features/media/electron/layout/PageBookLibrary.vue'
import PageBookReader from '@/features/media/electron/layout/PageBookReader.vue'
import PageDocx from '@/features/media/electron/layout/PageDocx.vue'
import PageSheet from '@/features/media/electron/layout/PageSheet.vue'
import PageImage from '@/features/media/electron/layout/PageImage.vue'
import PageCode from '@/features/media/electron/layout/PageCode.vue'
import PageLyric from '@/features/media/electron/lyric/PageLyric.vue'
import useBookLibrary from '@/features/media/electron/store/booklibrary'
import useMusicLibrary from '@/features/media/electron/store/musiclibrary'
import {useAppStore} from '@/features/media/electron/store'
import useMusicPlayer from '@/features/media/electron/store/musicplayerstore'
import {useFileSourcesStore} from '@/stores/fileSources'
import {installMediaWindowBridge} from '@/features/media/windowBridge'
import {mediaSessionCommand} from './mediaSessionCommands'
import {resolveMediaURL} from '@/features/media/mediaPorts'
const {t,language}=useI18n()
const props=withDefaults(defineProps<{embedded?:boolean;kind?:string;payload?:any;active?:boolean}>(),{active:true})
const webpage=ref(false),mhtml=ref(''),previewFile=ref<any>(),podcast=ref<{url:string;title:string}>(),view=ref(''),hydrated=ref(false),ready=ref(false),error=ref(''),epoch=ref(0),app=useAppStore(),music=useMusicPlayer(),sources=useFileSourcesStore();let reloadTimer:ReturnType<typeof setTimeout>|undefined;let dataOff:(()=>void)|undefined;let disposed=false,off:(()=>void)|undefined
const kind=props.kind||getCurrentWindow().label
const embedded=!!props.embedded
const dockedPlayer=ref(false)
let failedRequest:{payload:any}|undefined, initializing=false
let retainedMusicErrorSeq=-1
const ownsMusic=ref(true),musicDetached=ref(false),movingMusic=ref(false),musicPlayer=ref<any>();let returnOff:(()=>void)|undefined
if(kind==='lyrics')document.documentElement.classList.add('lyrics-window')
async function accept(payload:any){if(embedded&&payload?.view&&!((kind==='music'&&['music','musicLibrary'].includes(payload.view))||(kind==='reader'&&payload.view==='bookLibrary')))return;if(embedded&&kind==='music'&&payload?.view==='musicLibrary'&&payload?.musicDetached===false&&app.pageMusic&&ownsMusic.value&&!musicDetached.value)return;const current=++epoch.value;failedRequest=undefined;error.value='';ready.value=false;try{let next=payload?.view||(kind==='music'?'musicLibrary':kind==='reader'?'bookLibrary':kind==='lyrics'?'lyrics':'code');if(kind==='music'&&(payload?.track||payload?.musicDetached===false)){ownsMusic.value=true;musicDetached.value=false}
 if(kind==='music'&&embedded){
  if(next==='musicLibrary')dockedPlayer.value=false
  else if(payload?.windowMode==='embedded')dockedPlayer.value=true
 }
 if(payload?.track){app.pageMusic=Object.assign({...payload.track,playlist:payload.playlist||[payload.track]},{resume:payload.resume});music.loadMusic(app.pageMusic!)}if(payload?.book)app.pageEpub=payload.book
 if(payload?.file)previewFile.value=payload.file
 if(next==='office'&&payload?.file){const file=payload.file;const url=await nativeCall<string>('office_convert',{sourceId:file.sourceId,fileId:file.fileId,name:file.name});if(current!==epoch.value||disposed)return;app.pageEpub={id:JSON.stringify([file.sourceId,file.fileId,'pdf']),user_id:file.sourceId,drive_id:file.sourceId,file_id:file.fileId,file_name:file.name+'.pdf',ext:'pdf',title:file.name,sourceUrlOverride:url};next='reader'}
 if(next==='mhtml'&&payload?.file){const file=payload.file;const text=await readMediaText(file.sourceId,file.fileId,16*1024*1024);if(current!==epoch.value||disposed)return;mhtml.value=convertMhtml(text)}
 
 if(['docx','sheet','image','code'].includes(next)&&payload?.file){const file=payload.file,url=await resolveMediaURL(file.sourceId,file.fileId);if(current!==epoch.value||disposed)return;const common={user_id:file.sourceId,drive_id:file.sourceId,file_id:file.fileId,file_name:file.name,preview_url:url,file_size:file.size||0,encType:'',password:''};if(next==='docx')app.pageDocx=common;if(next==='sheet')app.pageSheet=common;if(next==='code')app.pageCode={...common,code_ext:file.name.split('.').pop()||'plain'};if(next==='image')app.pageImage={...common,mode:'fill',imageList:[{drive_id:file.sourceId,file_id:file.fileId,name:file.name,size:file.size||0}]} as any}
 if(kind==='music'&&!embedded)next='music'
 if(kind==='music'){if(next==='music')music.showPanel();else music.hidePanel()}
 view.value=next;hydrated.value=true;ready.value=true;error.value=''}catch(e){if(current===epoch.value&&!disposed){failedRequest={payload};error.value=String((e as any).message||e)}}}
async function toggleMusicWindow(){
 if(movingMusic.value)return
 if(embedded&&musicDetached.value){try{await nativeCall('media_window_open',{kind:'music',payload:{windowMode:'recall'}})}catch(e){error.value=String(e)}return}
 const checkpoint=musicPlayer.value?.snapshotPlayback?.()
 if(!checkpoint){error.value=t('musicWaitForLoad');return}
 movingMusic.value=true
 try{
  await musicPlayer.value.suspendPlayback()
  ownsMusic.value=false
  await nextTick()
  await nativeCall('media_window_open',{kind:'music',payload:{view:'music',...checkpoint,windowMode:embedded?'detached':'embedded',musicDetached:false}})
  app.pageMusic=null;music.pendingLoad=null
  musicDetached.value=embedded
  dockedPlayer.value=false;music.hidePanel();view.value='musicLibrary'
  music.updateState({...music.state,isPlaying:false,hasTrack:false})
 }catch(e){
  app.pageMusic=Object.assign({...checkpoint.track,playlist:checkpoint.playlist},{resume:checkpoint.resume})
  music.loadMusic(app.pageMusic!);retainedMusicErrorSeq=music.loadSeq;ownsMusic.value=true;view.value='music';music.showPanel()
  error.value=String((e as any).message||e)
 }finally{movingMusic.value=false}
}
async function convertOffice(){if(previewFile.value)await accept({view:'office',file:previewFile.value})}
function podcastOpen(event:Event){if(kind!=='music')return;podcast.value=(event as CustomEvent).detail}
function openPlayer(){view.value='music';music.showPanel()}
function mediaKey(event:Event){if(kind!=='music')return;const command=mediaSessionCommand((event as CustomEvent).detail,music.state.isPlaying);if(command)music.sendCommand(command)}
watch(()=>props.payload,value=>{if(value)void accept(value)})
watch(()=>music.panelVisible,visible=>{if(kind==='music'&&embedded&&visible)view.value='music'})
watch(()=>music.loadSeq,()=>{if(kind!=='music')return;if(embedded&&musicDetached.value){const track=music.pendingLoad;if(track)void nativeCall('media_window_open',{kind:'music',payload:{view:'music',track,playlist:track.playlist}}).catch(e=>{error.value=String(e)});return}if(music.pendingLoad){app.pageMusic=music.pendingLoad;if(music.loadSeq!==retainedMusicErrorSeq)error.value=''}openPlayer()})
async function initializeWorkspace() {
 if(initializing||disposed)return
 initializing=true
 const initialEpoch=epoch.value
 error.value=''
 try {
  await sources.refresh()
  await installMediaWindowBridge()
  if(disposed)return
  if(kind==='music')await nativeCall('media_hotkeys_configure',{bindings:[]}).catch(()=>{})
  if(kind==='music'&&!embedded&&!returnOff){
   const stop=await listen('media:music-return',()=>{void toggleMusicWindow()})
   if(disposed){stop();return}returnOff=stop
  }
  if(!dataOff){
   const stop=await listen('media-library:changed',event=>{
    if(!shouldReloadMediaLibrary(event.payload))return
    clearTimeout(reloadTimer)
    reloadTimer=setTimeout(()=>{if(!disposed)void reloadMediaLibraries().catch(e=>{error.value=String(e)})},250)
   })
   if(disposed){stop();return}dataOff=stop
  }
  if(!off){
   const stop=await listen('media:view',event=>void accept(event.payload))
   if(disposed){stop();return}off=stop
  }
  window.addEventListener('boxplayer:media-key',mediaKey);window.addEventListener('boxplayer:podcast',podcastOpen)
  const payload=props.payload||(embedded?{view:kind==='music'?'musicLibrary':'bookLibrary'}:await nativeCall('media_window_state'))
  if(!disposed&&initialEpoch===epoch.value)await accept(payload)
 } catch(e) {if(!disposed&&initialEpoch===epoch.value)error.value=String((e as Error)?.message||e)}
 finally{initializing=false}
}
function onMediaKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (webpage.value) {
      webpage.value = false
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (podcast.value) {
      podcast.value = undefined
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (kind === 'reader' && view.value === 'reader') {
      view.value = 'bookLibrary'
      event.preventDefault()
      event.stopPropagation()
      return
    }
  }
}
function retryWorkspace(){return failedRequest?accept(failedRequest.payload):initializeWorkspace()}
onMounted(() => {
  window.addEventListener('keydown', onMediaKeydown)
  initializeWorkspace()
})
onUnmounted(()=>{disposed=true;window.removeEventListener('keydown', onMediaKeydown);clearTimeout(reloadTimer);off?.();dataOff?.();returnOff?.();window.removeEventListener('boxplayer:media-key',mediaKey);window.removeEventListener('boxplayer:podcast',podcastOpen)})
useErrorNotice(()=>ready.value?error.value:'',{title:'媒体操作未完成'})
</script>
<template><component :is="embedded?'div':AppFrame" class="media-workspace-frame" :class="{embedded}"><div class="media-host" :class="{lyrics:kind==='lyrics',embedded}"><WindowBar v-if="kind!=='lyrics'&&kind!=='music'"><button v-if="kind==='reader'&&view==='reader'" @click="view='bookLibrary'">返回书架</button><button @click="webpage=true">网页预览</button><button v-if="kind==='preview'&&['docx','sheet'].includes(view)" @click="convertOffice">转为 PDF</button><span>{{kind==='reader'?'图书':'预览'}}</span></WindowBar><WebPreviewForm v-if="webpage" @close="webpage=false"/><a-spin v-if="!ready&&!error" role="status" :aria-label="language==='en'?'Loading media':'正在读取媒体'"/>
<section v-else-if="!ready&&error" class="media-load-failure"><p role="alert">{{error}}</p><button type="button" @click="retryWorkspace">{{t('retry')}}</button></section><section v-if="hydrated" v-show="ready" class="media-host-content"><PodcastEpisodes v-if="podcast" :url="podcast.url" :title="podcast.title" @close="podcast=undefined"/><button v-if="embedded&&musicDetached" class="detached-recall" @click="toggleMusicWindow">{{t('musicReturnMain')}}</button><PageMusicLibrary v-show="view==='musicLibrary'&&!dockedPlayer" v-if="kind==='music'&&embedded"/><PageMusic ref="musicPlayer" v-if="kind==='music'&&ownsMusic" v-show="view==='music'||dockedPlayer" :full-page="true" :embedded="embedded" native-window @state-change="music.updateState" :active="props.active!==false&&(view==='music'||dockedPlayer)"><template #window-control><button class="ctrl-btn music-window-button" :disabled="movingMusic||!music.state.hasTrack||music.state.isLoading" :title="t(embedded?'musicSeparateWindow':'musicReturnMain')" :aria-label="t(embedded?'musicSeparateWindow':'musicReturnMain')" @click="toggleMusicWindow"><AppWindow v-if="embedded" :size="21" :stroke-width="1.8"/><PanelsTopLeft v-else :size="21" :stroke-width="1.8"/></button></template></PageMusic><PageBookLibrary v-if="view==='bookLibrary'"/><PageBookReader v-if="view==='reader'"/><PageDocx v-if="view==='docx'" :key="epoch"/><PageSheet v-if="view==='sheet'" :key="epoch"/><PageImage v-if="view==='image'" :key="epoch"/><iframe v-if="view==='mhtml'" title="MHTML 预览" sandbox="" :srcdoc="mhtml" class="mhtml-preview"/><PageCode v-if="view==='code'" :key="epoch"/><PageLyric v-if="view==='lyrics'"/></section></div></component></template>
<style scoped>.media-host{height:100vh;display:flex;flex-direction:column;background:var(--background);color:var(--foreground)}.media-host-content{flex:1;min-height:0;overflow:auto;position:relative}.media-host>:deep(.window-bar){border-bottom:1px solid var(--bp-border-subtle);background:var(--bp-surface-canvas)}.media-host:not(.embedded)>:deep(.window-bar.mac-bar){padding-left:78px}.media-host .window-bar button{font:inherit;font-size:12.5px;font-weight:500;padding:4px 10px;border-radius:var(--bp-radius-xs);background:transparent;border:0;color:var(--foreground);cursor:pointer}.media-host .window-bar button:hover{background:var(--bp-surface-hover)}.media-host .window-bar span{font-size:13px;font-weight:600;color:var(--bp-text-secondary)}.media-host.lyrics{background:transparent}.media-host-content :deep(.page-music-library),.media-host-content :deep(.book-library){height:100%}</style>

<style scoped>.mhtml-preview{border:0;width:100%;height:100%;background:white}</style>

<style scoped>.media-workspace-frame.embedded,.media-host.embedded{height:100%;min-height:0}.media-host.embedded>.window-bar{padding-left:16px}.media-workspace-frame{height:100%}</style>

<style>:root.lyrics-window,.lyrics-window body,.lyrics-window #app,.lyrics-window .app-frame{background:transparent!important}</style>

<style scoped>.media-host .window-bar .music-window-button{margin-left:auto;display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border:1px solid var(--border);border-radius:8px}.music-window-button:disabled{opacity:.5}</style>

<style scoped>.media-host :deep(.window-bar-content){display:flex;align-items:center;gap:8px}</style>

<style scoped>.music-window-button{position:relative;flex:0 0 auto;width:36px;height:36px;padding:0;border:0;border-radius:11px;color:var(--music-stage-text,white);background:transparent;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:background .18s,transform .18s}.music-window-button:hover{background:var(--music-console-hover,rgba(255,255,255,.12));transform:translateY(-1px)}.music-window-button:focus-visible{outline:2px solid var(--primary);outline-offset:2px}.music-window-button:disabled{opacity:.5}.detached-recall{position:absolute;right:24px;top:12px;z-index:10}</style>

<style scoped>
.media-load-failure { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 20px; text-align: center; }
.media-load-failure p { max-width: 42rem; margin: 0; overflow-wrap: anywhere; }
.media-load-failure button { padding: 7px 18px; border: 1px solid var(--border); border-radius: 7px; background: var(--secondary); color: var(--foreground); font: inherit; cursor: pointer; }
</style>
