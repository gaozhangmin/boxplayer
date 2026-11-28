<script setup lang="ts">
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import {computed,getCurrentInstance,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {Play,Library,Shuffle,History,Music,FolderPlus,Server,Heart,ChevronRight,Pin} from 'lucide-vue-next'
import type {IPageMusicTrack} from '@/features/media/electron/store/appstore'
import useMusicPlayerStore from '@/features/media/electron/store/musicplayerstore'
import {loadMusicTrackList,musicTrackKey,MUSIC_TRACK_LIST_CHANGED} from '@/features/media/electron/utils/musicPlayerStorage'
import {musicPlaybackSource} from '../playbackSource'
import {LISTENING_CHANGED,listeningSummary} from './listening'
import {cachedArtwork} from '@/features/library/artworkCache'
import {t} from '@/features/media/electron/i18n'
import './home-upstream.css'

const props=withDefaults(defineProps<{tracks:IPageMusicTrack[];picks:IPageMusicTrack[];total:number;loading?:boolean;collections?:IPageMusicTrack[][];pins?:{key:string;title:string;subtitle:string;cover:string}[]}>(),{collections:()=>[],pins:()=>[]})
const emit=defineEmits<{play:[tracks:IPageMusicTrack[],target:IPageMusicTrack];browse:[];import:[];sources:[];servers:[];favorites:[];reroll:[];refresh:[];search:[query:string];pin:[key:string]}>()
const player=useMusicPlayerStore(),headingId='music-listen-'+getCurrentInstance()!.uid
const recent=ref<IPageMusicTrack[]>([]),failedCovers=ref(new Set<string>())
const coverOf=(url?:string)=>cachedArtwork(url)||''
const storage={getItem:(key:string)=>localStorage.getItem(key),setItem:(key:string,value:string)=>localStorage.setItem(key,value)}
const listening=ref(listeningSummary(storage))
const tracks=computed(()=>props.tracks.filter(track=>!!musicPlaybackSource(track)))
const metadata=computed(()=>new Map(tracks.value.map(track=>[musicTrackKey(track),track])))
function refreshRecent(){recent.value=loadMusicTrackList('pm.recs').filter(track=>!!musicPlaybackSource(track)).map(track=>({...track,...metadata.value.get(musicTrackKey(track))}))}
function refresh(){refreshRecent();listening.value=listeningSummary(storage)}
let listeningTimer=0
onMounted(()=>{refresh();listeningTimer=window.setInterval(()=>{listening.value=listeningSummary(storage)},60000);window.addEventListener(MUSIC_TRACK_LIST_CHANGED,refresh);window.addEventListener(LISTENING_CHANGED,refresh);window.addEventListener('storage',refresh);window.addEventListener('focus',refresh)})
onBeforeUnmount(()=>{window.clearInterval(listeningTimer);window.removeEventListener(MUSIC_TRACK_LIST_CHANGED,refresh);window.removeEventListener(LISTENING_CHANGED,refresh);window.removeEventListener('storage',refresh);window.removeEventListener('focus',refresh)})
watch([()=>player.state.trackKey,metadata],refreshRecent)
const picks=computed(()=>{
  const seen=new Set<string>(),all:IPageMusicTrack[]=[]
  for(const list of [props.picks,...props.collections,tracks.value])for(const track of list)if(musicPlaybackSource(track)&&!seen.has(musicTrackKey(track))){seen.add(musicTrackKey(track));all.push({...track,...metadata.value.get(musicTrackKey(track))});if(all.length===3)return all}
  return all.slice(0,3)
})
const title=(track:IPageMusicTrack)=>track.title||track.file_name.replace(/\.[^.]+$/,'')
function play(list:IPageMusicTrack[]){if(list.length)emit('play',list,list[0])}
function resume(){if(player.state.hasTrack){if(!player.state.isPlaying)player.sendCommand('toggle');player.showPanel()}else play(recent.value.length?recent.value:tracks.value)}
const quick=computed(()=>[
 {id:'continue',label:'CONTINUE',title:player.state.hasTrack?player.state.title:recent.value[0]?title(recent.value[0]):t('music.continueListening'),sub:player.state.hasTrack?player.state.artist:t('music.continueOwnLibrary'),icon:Play,cover:coverOf(player.state.coverUrl||recent.value[0]?.thumbnail),action:resume},
 {id:'library',label:'LIBRARY',title:t('music.library'),sub:t('music.ownTracksCount',{count:props.total}),icon:Library,cover:coverOf(tracks.value[0]?.thumbnail),action:()=>emit('browse')},
 {id:'daily',label:'DAILY MIX',title:t('music.recommended'),sub:picks.value[0]?title(picks.value[0]):t('music.fromOwnLibrary'),icon:Shuffle,cover:coverOf(picks.value[0]?.thumbnail),action:()=>play(picks.value)},
 {id:'recent',label:'RECENT',title:t('music.recent'),sub:recent.value[0]?title(recent.value[0]):t('music.noRecentPlays'),icon:History,cover:coverOf(recent.value[0]?.thumbnail),action:()=>play(recent.value)}
])
const next=computed(()=>player.state.nextQueued)
const nextFallback=computed(()=>picks.value[0]||tracks.value[0])
const nextTitle=computed(()=>next.value?.title||(nextFallback.value?title(nextFallback.value):t('music.home.emptyQueue')))
const nextCover=computed(()=>coverOf(next.value?.coverUrl||nextFallback.value?.thumbnail))
function playNext(){if(next.value){player.playQueuedTrack(next.value.index,next.value.key);player.showPanel()}else if(nextFallback.value)play(picks.value.length?picks.value:tracks.value);else emit('browse')}
const duration=computed(()=>{const minutes=Math.floor(listening.value.listenMs/60000);return minutes<60?t('music.home.minutes',{count:minutes}):t('music.home.hoursMinutes',{hours:Math.floor(minutes/60),minutes:minutes%60})})
</script>

<template>
 <section class="mineradio-music-home" :aria-label="t('music.myMusic')">
  <div class="empty-home-shell">
   <div class="home-grid home-quick-grid" :aria-label="t('music.music')">
    <button v-for="(card,index) in quick" :key="card.id" class="home-card" :class="index===0?'home-card-featured':'home-card-quick'" type="button" :disabled="(card.id==='continue'&&!player.state.hasTrack&&!tracks.length&&!recent.length)||(card.id==='daily'&&!picks.length)||(card.id==='recent'&&!recent.length)" @click="card.action">
     <div class="home-card-label">{{card.label}}</div><div class="home-card-title">{{card.title}}</div><div class="home-card-sub">{{card.sub}}</div><div class="home-card-art" :class="{'has-cover':!!card.cover&&!failedCovers.has(card.cover)}"><img v-if="card.cover&&!failedCovers.has(card.cover)" :src="card.cover" alt="" @error="failedCovers.add(card.cover)"/><component v-else :is="card.icon" :size="28" :stroke-width="1.75" aria-hidden="true"/></div>
    </button>
   </div>
   <section v-if="!tracks.length&&!loading&&total===0" class="music-import-state">
    <Music :size="40" :stroke-width="1.25"/><h3>{{t('music.addOwnMusic')}}</h3><p>{{t('music.ownMusicHint')}}</p>
    <div><button type="button" @click="emit('import')"><FolderPlus :size="18"/>{{t('music.importLocalSongs')}}</button><button type="button" @click="emit('sources')">{{t('music.scanCloudMusic')}}</button><button type="button" @click="emit('servers')"><Server :size="18"/>{{t('music.serverMusic')}}</button></div>
   </section>
   <ContentLoading v-else-if="!tracks.length && loading" class="home-load-state" />
   <div v-else-if="!tracks.length" class="home-load-state" role="status">{{t('music.home.notLoaded')}}<button @click="emit('refresh')">{{t('music.home.loadLibrary')}}</button></div>
   <div class="home-rail home-insight-rail">
    <div class="home-insight-dock" :aria-label="t('music.home.listeningAndDiscovery')">
     <section class="home-insight-card home-listen-card" :aria-labelledby="headingId">
      <div class="home-insight-head"><div :id="headingId" class="home-insight-kicker">LISTENING TODAY · {{t('music.home.listeningToday')}}</div><button class="home-insight-link" :disabled="!listening.topArtist" @click="emit('search',listening.topArtist)">{{t('music.home.viewTaste')}}</button></div>
      <div v-if="listening.available" class="home-listen-metrics">
       <div class="home-listen-metric"><strong class="home-listen-value">{{duration}}</strong><span class="home-listen-label">{{t('music.home.listenTime')}}</span></div>
       <div class="home-listen-metric"><strong class="home-listen-value">{{t('music.home.songCount',{count:listening.songCount})}}</strong><span class="home-listen-label">{{t('music.home.todaySongs')}}</span></div>
       <div class="home-listen-metric"><strong class="home-listen-value">{{listening.topArtist||t('music.home.waiting')}}</strong><span class="home-listen-label">{{listening.streak?t('music.home.streak',{count:listening.streak}):t('music.home.afterPlaying')}}</span></div>
      </div>
      <p v-if="listening.error" class="home-status" role="status">{{t(listening.error==='save'?'music.home.statsSaveFailed':'music.home.statsReadFailed')}}</p>
     </section>
     <button class="home-insight-card home-next-card" type="button" :disabled="!!player.state.isLoading" :aria-label="t('music.home.nextUp')+': '+nextTitle" @click="playNext">
      <span class="home-next-cover" aria-hidden="true"><img v-if="nextCover&&!failedCovers.has(nextCover)" :src="nextCover" alt="" @error="failedCovers.add(nextCover)"/><Music v-else :size="30"/></span>
      <span class="home-next-copy"><span class="home-insight-kicker">NEXT UP · {{t('music.home.nextUp')}}</span><span class="home-next-title">{{nextTitle}}</span><span class="home-next-sub">{{next?.artist||nextFallback?.artist||t('music.home.openLibrary')}}</span></span><ChevronRight class="home-next-arrow" :size="19"/>
     </button>
     <section class="home-discovery-strip" :aria-label="t('music.home.forYou')">
      <div class="home-discovery-copy"><span class="home-insight-kicker">FOR YOU · {{t('music.home.forYou')}}</span><span class="home-discovery-title">{{t('music.home.pickFromLibrary')}}</span><button class="home-insight-link" :disabled="!picks.length" @click="emit('reroll')">{{t('music.anotherSelection')}}</button></div>
      <div v-if="picks.length" class="home-discovery-list"><button v-for="track in picks" :key="musicTrackKey(track)" class="home-discovery-song" @click="emit('play',picks,track)"><span class="home-discovery-cover"><img v-if="coverOf(track.thumbnail)&&!failedCovers.has(coverOf(track.thumbnail))" :src="coverOf(track.thumbnail)" alt="" @error="failedCovers.add(coverOf(track.thumbnail))"/><Music v-else :size="24"/></span><span class="home-discovery-song-copy"><span class="home-discovery-song-name">{{title(track)}}</span><span class="home-discovery-song-artist">{{track.artist||t('music.unknownArtist')}}</span></span></button></div>
      <p v-else class="home-status">{{t('music.home.noPicks')}}</p>
     </section>
     <button class="home-insight-card home-ranking-entry" @click="emit('favorites')"><span class="home-ranking-entry-copy"><span class="home-insight-kicker">FAVORITES</span><span class="home-ranking-entry-title">{{t('music.favorites')}}</span><span class="home-ranking-entry-sub">{{t('music.home.ownFavorites')}}</span></span><Heart :size="34"/><ChevronRight class="home-next-arrow" :size="19"/></button>
     <button class="home-insight-card home-ranking-entry" @click="emit('sources')"><span class="home-ranking-entry-copy"><span class="home-insight-kicker">MY SOURCES</span><span class="home-ranking-entry-title">{{t('music.home.musicSources')}}</span><span class="home-ranking-entry-sub">{{t('music.home.ownedSources')}}</span></span><Server :size="34"/><ChevronRight class="home-next-arrow" :size="19"/></button>
    </div>
   </div>
   <section v-if="pins.length" class="home-discovery-strip home-pinned" :aria-label="t('music.home.pinned')"><div class="home-discovery-copy"><span class="home-insight-kicker">PINNED</span><span class="home-discovery-title">{{t('music.home.pinned')}}</span></div><div class="home-discovery-list"><button v-for="pin in pins" :key="pin.key" class="home-discovery-song" @click="emit('pin',pin.key)"><span class="home-discovery-cover"><img v-if="coverOf(pin.cover)&&!failedCovers.has(coverOf(pin.cover))" :src="coverOf(pin.cover)" alt="" @error="failedCovers.add(coverOf(pin.cover))"/><Pin v-else :size="24"/></span><span class="home-discovery-song-copy"><span class="home-discovery-song-name">{{pin.title}}</span><span class="home-discovery-song-artist">{{pin.subtitle}}</span></span></button></div></section>
  </div>
 </section>
</template>

<style scoped>
.mineradio-music-home{width:100%;color:var(--foreground);--fc-accent-rgb:110,162,144}
.mineradio-music-home .empty-home-shell{display:grid;width:100%;height:auto;min-height:0;grid-template-columns:minmax(0,1fr);grid-template-rows:none;grid-auto-rows:auto;gap:18px;align-content:start;overflow:visible;contain:none;transform:none}
.mineradio-music-home .empty-home-shell>*{grid-column:1;grid-row:auto;min-width:0}
.mineradio-music-home .home-quick-grid{display:grid;grid-template-columns:1.35fr repeat(3,minmax(0,1fr));gap:13px;grid-auto-rows:auto}
.mineradio-music-home .home-card{min-width:0;min-height:160px;height:auto;display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;padding:22px;text-align:left}
.mineradio-music-home .home-card-title{max-width:calc(100% - 54px);font-size:19px;white-space:normal;line-height:1.3;word-break:normal;margin:10px 0 7px}
.mineradio-music-home .home-card-sub{max-width:calc(100% - 54px);font-size:11px;white-space:normal;word-break:normal;line-height:1.5}
.mineradio-music-home .home-card-art{display:grid;place-items:center;position:absolute;right:18px;bottom:22px;width:52px;height:52px;border-radius:16px;overflow:hidden;background:var(--secondary);color:var(--primary);transform:none;box-shadow:none;border:1px solid var(--border)}
.mineradio-music-home .home-card-art::before,.mineradio-music-home .home-card-art::after{content:none}
.mineradio-music-home .home-card-art img,.home-next-cover img,.home-discovery-cover img{width:100%;height:100%;object-fit:cover}
.mineradio-music-home .home-insight-rail{margin:0;min-width:0;min-height:0;overflow:visible;padding:0;max-height:none}
.mineradio-music-home .home-card-featured .home-card-art{width:52px;height:52px}
.mineradio-music-home .home-card-featured .home-card-title,.mineradio-music-home .home-card-featured .home-card-sub{max-width:calc(100% - 78px)}
.mineradio-music-home .home-insight-dock{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(0,.88fr);gap:13px;min-width:0}
.mineradio-music-home .home-card,.mineradio-music-home .home-insight-card,.mineradio-music-home .home-discovery-strip{border:1px solid var(--border);background:linear-gradient(145deg,color-mix(in srgb,var(--primary) 5%,var(--secondary)),var(--background));color:var(--foreground);box-shadow:inset 0 1px 0 var(--control-surface),0 8px 25px #00000009}
.mineradio-music-home .home-card::before,.mineradio-music-home .home-card::after,.mineradio-music-home .home-insight-card::before{content:none}
.mineradio-music-home .home-card-label,.mineradio-music-home .home-card-sub,.mineradio-music-home .home-insight-link,.mineradio-music-home .home-insight-kicker,.mineradio-music-home .home-listen-label,.mineradio-music-home .home-next-sub,.mineradio-music-home .home-ranking-entry-sub,.mineradio-music-home .home-discovery-sub,.mineradio-music-home .home-discovery-song-artist{color:var(--muted-text)}
.mineradio-music-home .home-card-title,.mineradio-music-home .home-listen-value,.mineradio-music-home .home-next-title,.mineradio-music-home .home-ranking-entry-title,.mineradio-music-home .home-discovery-title,.mineradio-music-home .home-discovery-song-name{color:var(--foreground)}
.mineradio-music-home .home-listen-value{font-size:18px;line-height:1.3}.mineradio-music-home .home-listen-metric{background:color-mix(in srgb,var(--secondary) 70%,transparent);border:1px solid var(--border);border-radius:14px;padding:12px;min-width:0}
.mineradio-music-home .home-next-cover,.mineradio-music-home .home-discovery-cover{display:grid;place-items:center;flex-shrink:0;overflow:hidden;background:var(--secondary);color:var(--primary)}
.mineradio-music-home .home-next-arrow{color:var(--muted-text)}
.mineradio-music-home .home-discovery-strip{grid-template-columns:minmax(150px,.48fr) minmax(0,1.52fr);grid-column:1 / -1}
.mineradio-music-home .home-discovery-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;min-width:0}
.mineradio-music-home .home-discovery-song{display:flex;align-items:center;gap:10px;min-width:0;text-align:left;background:var(--secondary);border:1px solid var(--border);border-radius:14px;color:var(--foreground);padding:10px;cursor:pointer}
.mineradio-music-home .home-discovery-cover{width:42px;height:42px;flex:0 0 42px;border-radius:10px}
.home-discovery-song-copy{min-width:0;flex:1}.home-discovery-song-name,.home-discovery-song-artist{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.home-discovery-song-artist{font-size:10.5px;margin-top:4px}
.mineradio-music-home .home-ranking-entry{display:flex;align-items:center;gap:18px;min-width:0;padding:20px;text-align:left;cursor:pointer}.home-ranking-entry-copy{min-width:0;flex:1}.home-ranking-entry>svg{flex-shrink:0;color:var(--primary)}
.mineradio-music-home button:disabled{opacity:.45;cursor:default}.mineradio-music-home button:focus-visible{outline:2px solid var(--primary);outline-offset:3px}
.mineradio-music-home button.home-card:hover:not(:disabled),.mineradio-music-home button.home-insight-card:hover:not(:disabled),.mineradio-music-home .home-discovery-song:hover{background:color-mix(in srgb,var(--primary) 9%,var(--secondary));border-color:color-mix(in srgb,var(--primary) 40%,var(--border))}
.home-status,.home-load-state{font-size:12px;line-height:1.6;color:var(--muted-text)}
.music-import-state{border:1px dashed var(--border);border-radius:22px;padding:30px;text-align:center}.music-import-state>svg{color:var(--primary)}.music-import-state p{font-size:13px;color:var(--muted-text)}.music-import-state>div{display:flex;justify-content:center;flex-wrap:wrap;gap:10px}.music-import-state button,.home-load-state button{display:inline-flex;align-items:center;gap:8px;padding:8px 12px;border:1px solid var(--border);border-radius:20px;background:var(--secondary);color:var(--foreground);cursor:pointer}
@container music-library (max-width:760px){.mineradio-music-home .home-quick-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.mineradio-music-home .home-insight-dock{grid-template-columns:minmax(0,1fr)}.mineradio-music-home .home-discovery-strip{grid-template-columns:minmax(0,1fr)}}
@container music-library (max-width:600px){.mineradio-music-home .home-discovery-list{grid-template-columns:minmax(0,1fr)}.mineradio-music-home .home-listen-metrics{gap:6px}.mineradio-music-home .home-listen-metric{padding:10px 7px}.mineradio-music-home .home-listen-value{font-size:15px}}
@container music-library (max-width:440px){.mineradio-music-home .home-quick-grid{grid-template-columns:minmax(0,1fr)}}
</style>
