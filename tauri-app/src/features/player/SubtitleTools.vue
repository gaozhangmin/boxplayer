<script setup lang="ts">
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import BpIcon from '@/components/bp/BpIcon.vue'
import BpSwitch from '@/components/bp/BpSwitch.vue'
import {ref,onMounted,onBeforeUnmount,onUnmounted,watch} from 'vue'
import {nativeFetch} from '@/features/media/nativeHttp'
import {nativeCall,asAppError} from '@/platform/native'
import { timelineArgument } from './timelineTarget'
import {searchSubtitles,getSubtitleDownload,type SubtitleSearchResult} from '@/features/media/electron/utils/subtitleApi'
import {searchAnime,searchDanmakuMatches,getBangumiDetail,loadDanmakuComments,type DanmakuSearchAnime,type DanmakuEpisode} from '@/features/media/electron/utils/danmakuApi'
const props=defineProps<{sessionId:string;timelineRevision?:number;title:string;initialTab?:'subtitle'|'danmaku';filter?:string;enabled?:boolean}>(),emit=defineEmits<{close:[];comments:[any[]];filter:[string];enabled:[boolean]}>()
const dialog = ref<HTMLDialogElement>()
const queryInput = ref<HTMLInputElement | null>(null)
const noMatches = ref(false)
const query=ref(props.title),language=ref('zh-cn,zh-tw,ze'),tab=ref(props.initialTab || 'subtitle'),loading=ref(false),error=ref(''),results=ref<SubtitleSearchResult[]>([]),anime=ref<DanmakuSearchAnime[]>([]),episodes=ref<DanmakuEpisode[]>([]),apiURL=ref(localStorage.getItem('tauri.danmakuApi')||'https://api.dandanplay.net');let generation=0
let attaching: number | undefined
const api=()=>({id:'user',name:'弹幕服务',url:apiURL.value})
async function search() {
  if (!query.value.trim()) return
  const revision = ++generation
  loading.value = true
  noMatches.value = false
  error.value = ''
  // Rows from a different submitted query cannot be attached after a failed search.
  if (tab.value === 'subtitle') results.value = []
  else { anime.value = []; episodes.value = [] }
  try {
    if (tab.value === 'subtitle') {
      const rows = await searchSubtitles(query.value, language.value, nativeFetch)
      if (revision !== generation) return
      results.value = rows
      noMatches.value = rows.length === 0
    } else {
      const rows = await searchAnime(query.value, api(), nativeFetch)
      if (revision !== generation) return
      anime.value = rows
      episodes.value = []
      noMatches.value = rows.length === 0
      localStorage.setItem('tauri.danmakuApi', apiURL.value)
    }
  } catch (errorValue) {
    if (revision === generation) error.value = asAppError(errorValue).message
  } finally {
    if (revision === generation) loading.value = false
  }
}
async function attach(result: SubtitleSearchResult) {
  const request = ++generation
  attaching = request
  const { sessionId, timelineRevision } = props
  const isCurrent = () => request === generation && sessionId === props.sessionId
    && timelineRevision === props.timelineRevision
  loading.value = true
  error.value = ''
  try {
    const value = await getSubtitleDownload(result.fileId, nativeFetch)
    if (!isCurrent()) return
    await nativeCall('player_download_subtitle', {
      sessionId, ...timelineArgument(timelineRevision), url: value.link, name: value.fileName,
    })
    if (isCurrent()) emit('close')
  } catch (cause) {
    if (isCurrent()) error.value = asAppError(cause).message
  } finally {
    if (attaching === request) attaching = undefined
    if (request === generation) loading.value = false
  }
}
watch(() => props.timelineRevision, () => {
  if (attaching !== generation) return
  attaching = undefined
  generation++
  loading.value = false
})
function selectTab(value:'subtitle'|'danmaku'){if(tab.value===value)return;generation++;tab.value=value;loading.value=false;noMatches.value=false;error.value=''}
async function chooseAnime(id:number){const revision=++generation;loading.value=true;noMatches.value=false;error.value='';episodes.value=[];try{const details=await getBangumiDetail(id,api(),nativeFetch);if(revision===generation){episodes.value=details.episodes;noMatches.value=!details.episodes.length}}catch(e){if(revision===generation)error.value=asAppError(e).message}finally{if(revision===generation)loading.value=false}}
async function chooseEpisode(id:number){const revision=++generation;loading.value=true;noMatches.value=false;error.value='';try{const rows=await loadDanmakuComments(id,api(),nativeFetch);if(revision!==generation)return;if(rows.length>50000)throw Error('弹幕数量超过50000条，请选择较小的弹幕源');emit('comments',rows);emit('close')}catch(e){if(revision===generation)error.value=asAppError(e).message}finally{if(revision===generation)loading.value=false}}
watch(()=>props.sessionId,()=>{generation++;results.value=[];anime.value=[];episodes.value=[];loading.value=false;noMatches.value=false;error.value='';query.value=props.title})
async function matchCurrentVideo() {
  const revision = ++generation
  loading.value = true
  try {
    const match = await searchDanmakuMatches(props.title, api(), nativeFetch)
    if (revision !== generation) return
    const episode = match?.response.matches?.[0]
    if (!episode) { noMatches.value = true; return }
    await chooseEpisode(episode.episodeId)
  } catch (cause) {
    if (revision === generation) error.value = asAppError(cause).message
  } finally {
    if (revision === generation) loading.value = false
  }
}
onMounted(() => {
  dialog.value?.showModal()
  queryInput.value?.focus()
  if (props.initialTab === 'danmaku') void matchCurrentVideo()
})
onBeforeUnmount(() => { if (dialog.value?.open) dialog.value.close() })
onUnmounted(()=>generation++)
</script>
<template>
  <dialog ref="dialog" class="player-tools-backdrop" aria-label="字幕与弹幕" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <section class="player-tools">
      <header>
        <h2>字幕与弹幕</h2>
        <button aria-label="关闭" @click="emit('close')"><BpIcon name="close" size="sm" /></button>
      </header>
      <nav aria-label="搜索类型">
        <button :aria-pressed="tab === 'subtitle'" @click="selectTab('subtitle')">在线字幕</button>
        <button :aria-pressed="tab === 'danmaku'" @click="selectTab('danmaku')">弹幕</button>
      </nav>
      <form @submit.prevent="search">
        <input ref="queryInput" v-model="query" aria-label="搜索名称" placeholder="片名或 TMDB 编号" />
        <select v-if="tab === 'subtitle'" v-model="language" aria-label="字幕语言">
          <option value="zh-cn,zh-tw,ze">中文</option>
          <option value="en">English</option>
          <option value="ja">日本語</option>
        </select>
        <input v-else v-model="apiURL" aria-label="弹幕 API" />
        <button :disabled="loading || !query.trim()">搜索</button>
      </form>
      <div v-if="tab === 'danmaku'" class="danmaku-options">
        <label class="danmaku-enabled">
          <BpSwitch :model-value="props.enabled !== false" aria-label="显示弹幕" @update:model-value="emit('enabled', $event)" />
          显示弹幕
        </label>
        <label class="danmaku-filter">
          <span>屏蔽词</span>
          <input :value="props.filter || ''" aria-label="弹幕屏蔽词" placeholder="用逗号分隔" @input="emit('filter', ($event.target as HTMLInputElement).value)" />
        </label>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="noMatches" role="status">{{ tab === 'subtitle' ? '未找到匹配字幕' : '未找到匹配的弹幕条目' }}</p>
      <ContentLoading v-if="loading" label="正在读取" />
      <ul v-if="tab === 'subtitle' && results.length">
        <li v-for="row in results" :key="row.id">
          <span>{{ row.name }} · {{ row.language }} · {{ row.format }}</span>
          <button :disabled="loading" @click="attach(row)">载入字幕</button>
        </li>
      </ul>
      <template v-if="tab === 'danmaku'">
        <ul v-if="anime.length">
          <li v-for="row in anime" :key="row.animeId"><button @click="chooseAnime(row.animeId)">{{ row.animeTitle }}</button></li>
        </ul>
        <ul v-if="episodes.length">
          <li v-for="row in episodes" :key="row.episodeId"><button @click="chooseEpisode(row.episodeId)">{{ row.episodeTitle }}</button></li>
        </ul>
      </template>
    </section>
  </dialog>
</template>

<style scoped>
.player-tools-backdrop {
  position: fixed;
  inset: 0;
  width: 100%; height: 100%; max-width: none; max-height: none;
  box-sizing: border-box; margin: 0; padding: 12px; border: 0;
  background: transparent; color: inherit;
  z-index: 2400;
}
.player-tools-backdrop[open] { display: grid; place-items: center; }
.player-tools-backdrop::backdrop { background: #0006; }
.player-tools {
  box-sizing: border-box;
  width: min(680px, 100%);
  max-height: 80vh;
  overflow: auto;
  padding: 20px;
  background: var(--bp-surface-player, rgba(20, 21, 24, 0.94));
  color: var(--bp-text-on-media, #f4f4f6);
  color-scheme: dark;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--bp-radius-lg, 16px);
  font-family: var(--bp-font-sans, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei UI', 'Noto Sans CJK SC', sans-serif);
  font-size: 13px;
  -webkit-font-smoothing: antialiased;
}
.player-tools button,
.player-tools input,
.player-tools select {
  font-family: inherit;
}
.player-tools header,
.player-tools li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.player-tools h2 { margin: 0; font-size: 1.25rem; }
.player-tools nav { display: flex; gap: 8px; margin: 16px 0 12px; }
.player-tools button[aria-pressed="true"] {
  background: var(--bp-brand-primary, #f3903f);
  border-color: var(--bp-brand-primary, #f3903f);
  color: var(--bp-brand-on-primary, #1a0d02);
}
.player-tools form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, auto) auto;
  gap: 8px;
}
.player-tools input:not([type="checkbox"]),
.player-tools select,
.player-tools button {
  min-width: 0;
  min-height: 34px;
  padding: 6px 10px;
  color: inherit;
  background-color: var(--bp-surface-subtle, #26272b);
  border: 1px solid var(--bp-border-strong, rgba(255, 255, 255, 0.22));
  border-radius: var(--bp-radius-sm, 8px);
}
.player-tools select {
  appearance: none;
  padding-inline-end: 30px;
  background-image: linear-gradient(45deg, transparent 50%, #f6f7fa 50%),
    linear-gradient(135deg, #f6f7fa 50%, transparent 50%);
  background-position: calc(100% - 15px) center, calc(100% - 10px) center;
  background-size: 5px 5px;
  background-repeat: no-repeat;
}
.player-tools option { color: var(--bp-text-primary, #f4f4f6); background: var(--bp-surface-elevated, #1d1d20); }
.player-tools button { cursor: pointer; white-space: nowrap; }
.player-tools button:disabled { cursor: default; opacity: .65; }
.danmaku-options { display: flex; flex-wrap: wrap; gap: 12px 18px; margin-top: 12px; }
.danmaku-options label { display: flex; align-items: center; gap: 8px; }
.danmaku-filter { flex: 1; min-width: min(100%, 190px); }
.danmaku-filter input { flex: 1; }
.player-tools ul { margin: 12px 0 0; padding: 0; list-style: none; }
.player-tools li { padding: 8px 0; border-bottom: 1px solid var(--bp-border-subtle); }
.player-tools li span { overflow-wrap: anywhere; }
.player-tools p[role="alert"] { color: #ffaaaa; }
@media (max-width: 480px) {
  .player-tools form { grid-template-columns: minmax(0, 1fr) auto; }
  .player-tools form > :first-child { grid-column: 1 / -1; }
}
</style>
