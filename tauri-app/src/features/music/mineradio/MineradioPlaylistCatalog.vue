<script setup lang="ts">
import {computed,getCurrentInstance,ref,watch} from 'vue'
import {ListMusic,Music,Play,Plus,RefreshCw,X,MoreHorizontal} from 'lucide-vue-next'
import type {IPageMusicTrack} from '@/features/media/electron/store/appstore'
import {musicTrackKey} from '@/features/media/electron/utils/musicPlayerStorage'
import {musicPlaybackSource} from '../playbackSource'
import {cachedArtwork} from '@/features/library/artworkCache'
import './playlist-upstream.css'
interface MusicCollection {id:string;name:string;tracks:IPageMusicTrack[];mutable?:boolean}
const props=withDefaults(defineProps<{collections:MusicCollection[];modelValue:string;query?:string;currentKey?:string;error?:string;theme?:'app'|'stage';allowAdd?:boolean;allowArtist?:boolean;allowOptions?:boolean}>(),{query:'',currentKey:'',error:'',theme:'app',allowAdd:false,allowArtist:false,allowOptions:false})
const emit=defineEmits<{
 'update:modelValue':[id:string];create:[name:string];refresh:[];rename:[id:string,name:string];delete:[id:string];add:[id:string];remove:[id:string,track:IPageMusicTrack];play:[tracks:IPageMusicTrack[],target:IPageMusicTrack];artist:[name:string];options:[track:IPageMusicTrack,event:MouseEvent]
}>()
const catalogId=`music-playlists-${getCurrentInstance()?.uid}`
const creating=ref(false),newName=ref(''),editing=ref(''),editName=ref(''),deleting=ref(''),scrollTop=ref(0),viewport=ref(360)
const failedCovers=ref(new Set<string>())
const title=(t:IPageMusicTrack)=>t.title||t.file_name?.replace(/\.[^.]+$/,'')||'未命名歌曲'
const cover=(t:IPageMusicTrack|undefined)=>cachedArtwork(t?.thumbnail)||''
const collections=computed(()=>props.collections.map(item=>({...item,owned:item.tracks.filter(t=>!!musicPlaybackSource(t))})).filter(item=>!props.query.trim()||item.name.toLocaleLowerCase().includes(props.query.toLocaleLowerCase())||item.owned.some(t=>`${title(t)} ${t.artist||''} ${t.album||''}`.toLocaleLowerCase().includes(props.query.toLocaleLowerCase()))))
const selected=computed(()=>collections.value.find(p=>p.id===props.modelValue))
const tracks=computed(()=>{
 const owned=selected.value?.owned||[],q=props.query.trim().toLocaleLowerCase()
 if(!q||selected.value?.name.toLocaleLowerCase().includes(q))return owned
 return owned.filter(t=>`${title(t)} ${t.artist||''} ${t.album||''}`.toLocaleLowerCase().includes(q))
})
// The original detail virtualizes fixed 52px song rows; keep large playlists bounded.
const windowRows=computed(()=>{
 const count=tracks.value.length,step=52,overscan=5,limit=Math.ceil(viewport.value/step)+overscan*2
 const start=Math.min(Math.max(0,count-limit),Math.max(0,Math.floor(scrollTop.value/step)-overscan)),end=Math.min(count,start+limit)
 return {top:start*step,bottom:Math.max(0,count-end)*step,rows:tracks.value.slice(start,end)}
})
watch(()=>[props.modelValue,props.query],()=>{scrollTop.value=0})
watch(()=>props.collections,items=>{
 if(editing.value&&items.find(p=>p.id===editing.value)?.name===editName.value.trim())editing.value=''
 if(deleting.value&&!items.some(p=>p.id===deleting.value))deleting.value=''
 if(creating.value&&items.some(p=>p.name===newName.value.trim())){creating.value=false;newName.value=''}
})
function toggle(id:string){emit('update:modelValue',props.modelValue===id?'':id)}
function play(track=tracks.value[0]){if(track)emit('play',tracks.value,track)}
function scroll(event:Event){const target=event.target as HTMLElement;scrollTop.value=target.scrollTop;viewport.value=Math.max(280,target.clientHeight)}
function beginRename(item:MusicCollection){editing.value=item.id;editName.value=item.name;deleting.value=''}
function create(){if(newName.value.trim())emit('create',newName.value.trim())}
</script>
<template>
 <section class="mineradio-playlist-catalog" :class="`catalog-${theme}`" aria-label="我的歌单">
  <header class="catalog-toolbar"><span>我的歌单</span><button type="button" @click="creating=!creating"><Plus :size="13"/>新建歌单</button><button type="button" aria-label="刷新歌单" @click="emit('refresh')"><RefreshCw :size="13"/>刷新</button><slot name="tools"/></header>
  <p v-if="error" class="catalog-error" role="status">{{error}}</p>
  <form v-if="creating" class="catalog-editor" @submit.prevent="create"><label>歌单名称<input v-model="newName" aria-label="新歌单名称" maxlength="100" required/></label><button type="submit" :disabled="!newName.trim()">创建</button><button type="button" @click="creating=false">取消</button></form>
  <article v-for="item in collections" :key="item.id" class="catalog-entry">
   <button type="button" class="pl-card" :class="{expanded:modelValue===item.id}" :aria-expanded="modelValue===item.id" :aria-controls="`${catalogId}-${item.id}`" @click="toggle(item.id)">
    <img v-if="cover(item.owned[0])&&!failedCovers.has(cover(item.owned[0]))" :src="cover(item.owned[0])" alt="" loading="lazy" @error="failedCovers.add(cover(item.owned[0]))"/><span v-else class="pl-built-in-placeholder"><ListMusic :size="23"/></span>
    <span class="catalog-copy"><span class="pl-name">{{item.name}}</span><span class="pl-sub">{{item.owned.length}} 首 · {{item.mutable?'我的歌单':'音乐库'}}</span></span><span class="catalog-chevron" aria-hidden="true">{{modelValue===item.id?'⌄':'›'}}</span>
   </button>
   <section v-if="modelValue===item.id" :id="`${catalogId}-${item.id}`" class="pl-inline-detail" :aria-label="`${item.name}详情`">
    <div class="pl-detail-sticky">
     <div class="pl-detail-head"><span class="pl-detail-cover"><img v-if="cover(item.owned[0])&&!failedCovers.has(cover(item.owned[0]))" :src="cover(item.owned[0])" alt="" @error="failedCovers.add(cover(item.owned[0]))"/><ListMusic v-else :size="25"/></span><span class="catalog-copy"><span class="pl-detail-title">{{item.name}}</span><span class="pl-detail-sub">{{item.owned.length}} 首 · {{item.mutable?'我的歌单':'音乐库'}}</span></span><span class="pl-detail-count">{{tracks.length}}</span></div>
     <div class="pl-detail-actions"><button class="pl-detail-play" type="button" :disabled="!tracks.length" @click="play()"><Play :size="13" fill="currentColor"/>播放歌单</button><button v-if="allowAdd&&item.mutable" type="button" class="pl-detail-top-btn" @click="emit('add',item.id)">添加歌曲</button><button v-if="item.mutable" type="button" class="pl-detail-top-btn" @click="beginRename(item)">重命名</button><button v-if="item.mutable" type="button" class="pl-detail-top-btn danger" @click="deleting=item.id;editing=''">删除</button></div>
     <form v-if="editing===item.id" class="catalog-editor" @submit.prevent="emit('rename',item.id,editName.trim())"><label>歌单名称<input v-model="editName" aria-label="编辑歌单名称" maxlength="100" required/></label><button type="submit" :disabled="!editName.trim()">保存</button><button type="button" @click="editing=''">取消</button></form>
     <div v-if="deleting===item.id" class="catalog-delete"><p>删除“{{item.name}}”？歌曲文件会保留。</p><button type="button" class="danger" @click="emit('delete',item.id)">确认删除歌单</button><button type="button" @click="deleting=''">取消</button></div>
    </div>
    <div :key="`${item.id}:${query}`" class="pl-detail-list" role="list" :aria-label="`${item.name}歌曲`" @scroll="scroll">
     <div class="pl-detail-virtual-spacer" aria-hidden="true" :style="{height:`${windowRows.top}px`}"/>
     <div v-for="track in windowRows.rows" :key="musicTrackKey(track)" class="pl-detail-row" :class="{current:currentKey===musicTrackKey(track)}" role="listitem">
      <button type="button" class="catalog-song" :aria-label="`播放 ${title(track)}`" @click="play(track)"><span class="catalog-track-cover"><img v-if="cover(track)&&!failedCovers.has(cover(track))" :src="cover(track)" alt="" loading="lazy" @error="failedCovers.add(cover(track))"/><Music v-else :size="16"/></span><span class="pl-detail-row-title">{{title(track)}}</span></button>
      <button v-if="allowArtist&&track.artist" type="button" class="pl-detail-row-artist" @click="emit('artist',track.artist)">{{track.artist}}</button><span v-else class="pl-detail-row-artist">{{track.artist||'未知歌手'}}</span>
      <button v-if="item.mutable" type="button" class="pl-detail-remove" :aria-label="`从歌单移除 ${title(track)}`" @click="emit('remove',item.id,track)"><X :size="13"/></button><button v-else-if="allowOptions" type="button" class="catalog-options" :aria-label="`${title(track)}的选项`" @click="emit('options',track,$event)"><MoreHorizontal :size="15"/></button>
     </div>
     <div class="pl-detail-virtual-spacer" aria-hidden="true" :style="{height:`${windowRows.bottom}px`}"/>
     <p v-if="!tracks.length" class="catalog-empty">{{query?'没有找到匹配的歌曲':'歌单暂无可播放歌曲'}}</p>
    </div>
   </section>
  </article>
  <p v-if="!collections.length" class="catalog-empty">{{query?'没有找到匹配的歌单':'暂无歌单，创建一个开始收藏音乐'}}</p>
 </section>
</template>
<style scoped>
.mineradio-playlist-catalog{--catalog-text:var(--foreground);--catalog-muted:var(--muted-text);--catalog-bg:var(--background);--catalog-surface:var(--secondary);--catalog-border:var(--border);--catalog-hover:color-mix(in srgb,var(--primary) 7%,var(--secondary));--catalog-accent:var(--primary);width:100%;max-width:720px;min-width:0;color:var(--catalog-text)}
.catalog-stage{--catalog-text:#edf1f7;--catalog-muted:#a3adbc;--catalog-bg:#11151e;--catalog-surface:#ffffff08;--catalog-border:#ffffff10;--catalog-hover:#ffffff12;--catalog-accent:#bdcfe5}
.catalog-toolbar{display:flex;align-items:center;gap:6px;margin-bottom:12px;font-size:11px;color:var(--catalog-muted)}.catalog-toolbar>span{flex:1}.catalog-toolbar button,.pl-detail-top-btn,.catalog-editor button,.catalog-delete button{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:30px;border:1px solid var(--catalog-border);border-radius:8px;padding:0 9px;background:var(--catalog-surface);color:var(--catalog-text);font:inherit;cursor:pointer}
.mineradio-playlist-catalog .pl-card{width:100%;box-sizing:border-box;text-align:left;color:var(--catalog-text);background:var(--catalog-surface);border-color:var(--catalog-border);font:inherit}.mineradio-playlist-catalog .pl-card:hover,.mineradio-playlist-catalog .pl-detail-row:hover{background:var(--catalog-hover)}.mineradio-playlist-catalog .pl-card.expanded{border-color:var(--catalog-accent)}.catalog-copy{display:grid;flex:1;gap:3px;min-width:0}.mineradio-playlist-catalog .pl-name,.mineradio-playlist-catalog .pl-detail-title{color:var(--catalog-text)}.mineradio-playlist-catalog .pl-sub,.mineradio-playlist-catalog .pl-detail-sub,.mineradio-playlist-catalog .pl-detail-count{color:var(--catalog-muted)}.pl-built-in-placeholder,.pl-detail-cover{display:grid;place-items:center;color:var(--catalog-accent);background:var(--catalog-surface)}.pl-built-in-placeholder{width:44px;height:44px;flex:none;border-radius:8px}.pl-detail-cover img{width:100%;height:100%;object-fit:cover;border-radius:inherit}.catalog-chevron{font-size:17px;color:var(--catalog-muted)}
.mineradio-playlist-catalog .pl-inline-detail{height:min(55vh,520px);min-height:330px;margin:0 0 12px;padding:10px;box-sizing:border-box;border:1px solid var(--catalog-border);border-radius:14px;display:flex;flex-direction:column;overflow:hidden;background:var(--catalog-surface)}.mineradio-playlist-catalog .pl-detail-sticky{position:relative;top:auto;background:var(--catalog-bg);flex:none;backdrop-filter:none;border-radius:10px}.mineradio-playlist-catalog .pl-detail-head{border-color:var(--catalog-border)}.mineradio-playlist-catalog .pl-detail-actions{flex-wrap:wrap;gap:6px}.mineradio-playlist-catalog .pl-detail-play{color:var(--catalog-text);border-color:var(--catalog-accent);background:var(--catalog-hover)}.pl-detail-play:disabled{opacity:.4;cursor:default}.mineradio-playlist-catalog .pl-detail-list{gap:0;scroll-behavior:auto;overflow-anchor:none}.mineradio-playlist-catalog .pl-detail-row{position:relative;height:52px;min-height:52px;box-sizing:border-box;border-color:transparent;background:var(--catalog-surface);margin:0;border-radius:9px;padding:5px 7px;display:grid;grid-template-columns:minmax(0,1fr) 24px;grid-template-rows:22px 16px;gap:0 8px}.catalog-song{grid-column:1;grid-row:1/3;display:flex;align-items:flex-start;gap:9px;min-width:0;padding:0;background:transparent;border:0;color:var(--catalog-text);text-align:left;font:inherit;cursor:pointer}.catalog-track-cover{width:34px;height:34px;flex:none;border-radius:7px;display:grid;place-items:center;overflow:hidden;background:var(--catalog-hover);color:var(--catalog-muted)}.catalog-track-cover img{width:100%;height:100%;object-fit:cover}.mineradio-playlist-catalog .pl-detail-row-title{padding-top:1px;font-size:12px;line-height:18px;color:var(--catalog-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mineradio-playlist-catalog .pl-detail-row-artist{position:relative;grid-column:1;grid-row:2;align-self:center;justify-self:start;max-width:calc(100% - 43px);margin-left:43px;padding:0;background:transparent;border:0;font:inherit;font-size:10.5px;color:var(--catalog-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mineradio-playlist-catalog button.pl-detail-row-artist{cursor:pointer;z-index:1}.pl-detail-remove,.catalog-options{grid-column:2;grid-row:1/3;align-self:center;width:24px;height:26px;padding:0;border:0;background:transparent;color:var(--catalog-muted);display:grid;place-items:center;cursor:pointer}.pl-detail-row.current{box-shadow:inset 2px 0 var(--catalog-accent)}.catalog-editor{display:flex;align-items:flex-end;gap:6px;flex-wrap:wrap;margin:8px 0}.catalog-editor label{display:grid;flex:1;gap:5px;min-width:130px;font-size:11px}.catalog-editor input{height:30px;min-width:0;box-sizing:border-box;border:1px solid var(--catalog-border);border-radius:7px;padding:0 8px;background:var(--catalog-bg);color:var(--catalog-text);font:inherit}.catalog-empty{padding:18px 8px;text-align:center;color:var(--catalog-muted);font-size:12px}.catalog-error{font-size:12px;line-height:1.5;padding:10px;border:1px solid var(--catalog-border);border-radius:9px;color:var(--catalog-text);background:var(--catalog-surface)}.catalog-delete{font-size:12px;line-height:1.5}.danger:hover{color:#e56c69!important}.mineradio-playlist-catalog button:focus-visible,.mineradio-playlist-catalog input:focus-visible{outline:2px solid var(--catalog-accent);outline-offset:2px}.pl-detail-virtual-spacer{flex:none}
</style>
