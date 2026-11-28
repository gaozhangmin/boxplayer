<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue'
import {Upload,Download,Plus} from 'lucide-vue-next'
import MineradioPlaylistCatalog from '@/features/music/mineradio/MineradioPlaylistCatalog.vue'
import {musicPlaybackSource} from '@/features/music/playbackSource'
import type {IPageMusicTrack} from '../../store/appstore'
import {musicTrackKey} from '../../utils/musicPlayerStorage'
import {LOCAL_PLAYLISTS_CHANGED,readPlaylistState,mutatePlaylists,createPlaylist,addTracksToList,parseM3U,exportM3U,type LocalPlaylist} from '../../utils/radio/LocalPlaylistManager'
const props=defineProps<{currentTracks:IPageMusicTrack[]}>()
const emit=defineEmits<{play:[playlist:LocalPlaylist,target?:IPageMusicTrack];'add-to-queue':[tracks:IPageMusicTrack[]]}>()
const initial=readPlaylistState(),playlists=ref(initial.playlists),error=ref(initial.error),selected=ref('')
const collections=computed(()=>playlists.value.map(p=>({...p,mutable:true})))
const selectedList=computed(()=>playlists.value.find(p=>p.id===selected.value))
function refresh(){const state=readPlaylistState();error.value=state.error;if(!state.error)playlists.value=state.playlists}
function update(change:(current:LocalPlaylist[])=>LocalPlaylist[]){try{playlists.value=mutatePlaylists(change);error.value='';return true}catch{error.value='歌单暂时无法保存，原数据已保留。请重试。';return false}}
function create(name:string){const list=createPlaylist(name);if(update(current=>[list,...current]))selected.value=list.id}
function edit(id:string,change:(list:LocalPlaylist)=>LocalPlaylist){return update(current=>{if(!current.some(p=>p.id===id))throw Error('歌单已移除');return current.map(p=>p.id===id?change(p):p)})}
function rename(id:string,name:string){if(name.trim())edit(id,p=>({...p,name:name.trim(),updatedAt:Date.now()}))}
function remove(id:string,track:IPageMusicTrack){edit(id,p=>({...p,tracks:p.tracks.filter(t=>musicTrackKey(t)!==musicTrackKey(track)),updatedAt:Date.now()}))}
function play(tracks:IPageMusicTrack[],target:IPageMusicTrack){const list=selectedList.value;if(list)emit('play',{...list,tracks},target)}
function addCurrent(){const list=selectedList.value;if(list)edit(list.id,p=>addTracksToList(p,props.currentTracks.filter(t=>!!musicPlaybackSource(t))))}
function importM3U(){const input=document.createElement('input');input.type='file';input.accept='.m3u,.m3u8';input.onchange=async()=>{try{const file=input.files?.[0];if(!file)return;const paths=parseM3U(await file.text());const matched=props.currentTracks.filter(t=>!!musicPlaybackSource(t)&&paths.some(p=>p.endsWith(t.file_name)));const list=createPlaylist(file.name.replace(/\.(m3u|m3u8)$/i,''),matched);if(update(current=>[list,...current]))selected.value=list.id}catch{error.value='歌单文件无法读取，请重试。'}};input.click()}
function exportSelected(){const list=selectedList.value;if(!list)return;const url=URL.createObjectURL(new Blob([exportM3U(list)],{type:'audio/x-mpegurl'}));const a=document.createElement('a');a.href=url;a.download=list.name+'.m3u';a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000)}
onMounted(()=>{window.addEventListener(LOCAL_PLAYLISTS_CHANGED,refresh);window.addEventListener('storage',refresh)})
onUnmounted(()=>{window.removeEventListener(LOCAL_PLAYLISTS_CHANGED,refresh);window.removeEventListener('storage',refresh)})
</script>
<template>
 <div class="plm-panel">
  <MineradioPlaylistCatalog v-model="selected" :collections="collections" :error="error" @create="create" @refresh="refresh" @rename="rename" @delete="id=>update(current=>current.filter(p=>p.id!==id))" @remove="remove" @play="play">
   <template #tools><button type="button" aria-label="导入 M3U" @click="importM3U"><Upload :size="13"/></button><button type="button" aria-label="导出 M3U" :disabled="!selectedList" @click="exportSelected"><Download :size="13"/></button></template>
  </MineradioPlaylistCatalog>
  <div v-if="selectedList" class="plm-extra"><button type="button" :disabled="!currentTracks.length" @click="addCurrent"><Plus :size="13"/>添加当前曲目</button><button type="button" :disabled="!selectedList.tracks.some(t=>!!musicPlaybackSource(t))" @click="emit('add-to-queue',selectedList.tracks.filter(t=>!!musicPlaybackSource(t)))">加入队列</button></div>
 </div>
</template>
<style scoped>
.plm-panel{padding:10px;border:1px solid var(--border);border-radius:14px;background:var(--secondary);color:var(--foreground)}.plm-extra{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap}.plm-panel button{display:inline-flex;align-items:center;gap:4px;padding:6px 8px;border:1px solid var(--border);border-radius:7px;background:var(--background);color:var(--foreground);font:inherit;font-size:11px;cursor:pointer}.plm-panel button:disabled{opacity:.4;cursor:default}
</style>
