<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,watch} from 'vue'
import { listen } from '@tauri-apps/api/event'
import MediaDetailPage from '@/components/media-detail/MediaDetailPage.vue'
import MediaDetailInfo from '@/components/media-detail/MediaDetailInfo.vue'
import MediaDetailNotesSection from '@/components/media-detail/MediaDetailNotesSection.vue'
import { armVideoNoteSeek, listVideoNotes, type VideoNote } from '@/features/video-notes/store'
import { isNative, nativeCall } from '@/platform/native'
import WatchedIndicator from '../../library/electron/WatchedIndicator.vue'
import PosterRatingBadge from '../../library/electron/PosterRatingBadge.vue'
import ElectronModal from '@/components/dialog/ElectronModal.vue'
import {ListPlus,Ellipsis,ChevronDown,Eye,EyeOff,Star,Heart,Download,Play,UserRound,Film,Headphones,Captions} from 'lucide-vue-next'
import ServerArtwork from '../ServerArtwork.vue'
import MediaPosterMenu from './MediaPosterMenu.vue'
import MediaSourceRatings from '../../library/electron/MediaSourceRatings.vue'
import MediaLoadingIndicator from '@/features/files/electron/MediaLoadingIndicator.vue'
import ElectronTrigger from './ElectronTrigger.vue'
import type {ServerItem,ServerPerson,StreamKind,StreamSelection,MediaInfoCard} from '../workspace'
import {serverExtras} from '../workspace'
import {useI18n} from '@/lib/i18n'
import type {Account} from '../../sources/contracts'
import {setServerPlaybackSource,getServerPlaybackSource} from '../../sources/serverVersions'
import {generalPreferences} from '../../library/displayPreferences'
const props=defineProps<{item:ServerItem;account:Account;children:ServerItem[];episodes?:ServerItem[];selectedSeasonId?:string;seasonLoading?:boolean;seasonError?:string;similar:ServerItem[];busy?:boolean;menuEntries:{id:string;label:string;disabled?:boolean}[]}>()
const emit=defineEmits<{back:[];play:[item:ServerItem,tracks?:StreamSelection];playExtra:[item:ServerItem];action:[action:string,item:ServerItem];select:[item:ServerItem];person:[person:ServerPerson];facet:[kind:'genre'|'studio',value:string];season:[item:ServerItem]}>()
const mediaInfo=ref<import('../workspace').MediaInfoCard>()
const selectedEpisode=ref<ServerItem>(),selectedVersion=ref('')
const displayed=computed(()=>selectedEpisode.value||props.item)
const {t} = useI18n()
const extraSections = ref<{ title: 'trailers' | 'specialFeatures'; items: ServerItem[] }[]>([])
watch([() => props.account.id, () => props.account.baseUrl, () => props.account.userId, () => props.account.providerId, () => props.item.id, () => displayed.value.id], async (_, __, onCleanup) => {
  extraSections.value = []
  const kinds = ['movie', 'show', 'series', 'season', 'episode']
  const ids = [...new Set([props.item, displayed.value].filter(item => kinds.includes(item.kind)).map(item => item.id))]
  if (!ids.length) return
  const account = { ...props.account }
  const request = new AbortController()
  onCleanup(() => request.abort())
  const seen = new Set<string>()
  for (const id of ids) {
    void serverExtras(account, id, request.signal).then(extras => {
      if (request.signal.aborted) return
      const groups = new Map(extraSections.value.map(section => [section.title, [...section.items]]))
      for (const { item, trailer } of extras) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        const title = trailer ? 'trailers' : 'specialFeatures'
        groups.set(title, [...(groups.get(title) || []), item])
      }
      extraSections.value = [...groups].map(([title, items]) => ({ title, items }))
    }).catch(() => {})
  }
}, { immediate: true })
const versions=computed(()=>displayed.value.versions||[])
const selectedSourceOption=computed(()=>versions.value.find(v=>v.id===selectedVersion.value)||versions.value[0])
const DISABLED_STREAM_ID = '__disabled__'
const selectedCards=ref<Partial<Record<StreamKind,string>>>({})
watch([()=>displayed.value.id,()=>selectedSourceOption.value?.id],()=>{selectedCards.value={}},{flush:'post'})
const streamCards=computed(()=>(selectedSourceOption.value?.mediaInfoCards||[]).map(card=>{
  const explicit = selectedCards.value[card.kind]
  const selected = explicit === DISABLED_STREAM_ID ? false : explicit ? explicit === card.id : card.selected
  return { ...card, selected }
}))
const videoStreamCards = computed(() => streamCards.value.filter(card => card.kind === 'video'))
const audioStreamCards = computed(() => streamCards.value.filter(card => card.kind === 'audio'))
const subtitleStreamCards = computed(() => streamCards.value.filter(card => card.kind === 'subtitle'))
const selectedVideoLabel = computed(() => videoStreamCards.value.find(c => c.selected)?.title || videoStreamCards.value[0]?.title || '视频')
const selectedAudioLabel = computed(() => selectedCards.value.audio === DISABLED_STREAM_ID ? '禁用' : (audioStreamCards.value.find(c => c.selected)?.title || '音频'))
const selectedSubtitleLabel = computed(() => selectedCards.value.subtitle === DISABLED_STREAM_ID ? '禁用' : (subtitleStreamCards.value.find(c => c.selected)?.title || '禁用'))
function selectStream(card:MediaInfoCard){selectedCards.value={...selectedCards.value,[card.kind]:card.id}}
function disableStream(kind:'audio'|'subtitle'){selectedCards.value={...selectedCards.value,[kind]:DISABLED_STREAM_ID}}
function playDetail(){
 const tracks:StreamSelection={}
 for (const kind of ['video', 'audio', 'subtitle'] as const) {
   const explicit = selectedCards.value[kind]
   if (explicit === DISABLED_STREAM_ID && kind !== 'video') {
     tracks[kind] = { ordinal: 0, disabled: true }
   } else if (explicit) {
     const card = streamCards.value.find(entry => entry.kind === kind && entry.id === explicit)
     if (card) tracks[kind] = card.choice
   }
 }
 emit('play',displayed.value,tracks)
}
// The play overlay on the current episode must honor the same selected tracks as the main play button.
function playEpisode(episode:ServerItem) {
 if (episode.id===displayed.value.id) playDetail()
 else emit('play',episode)
}
function selectVersion(id:string){selectedVersion.value=id;setServerPlaybackSource(props.account.id,displayed.value.id,id)}

const detailBackdropUrl=computed(()=>props.item.backdropPath),detailLogoUrl=computed(()=>props.item.logoPath)
const detailIsWatched=computed(()=>displayed.value.watched),detailIsFavorite=computed(()=>displayed.value.favorite)
const playable=computed(()=>displayed.value.playable||props.children.some(i=>i.playable)||props.children.some(i=>['season','show','series'].includes(i.kind)))
const detailPlayResume=computed(()=>displayed.value.progress?{percent:displayed.value.progress}:undefined)
const detailPlayLabel=computed(()=>detailPlayResume.value?'继续播放':'播放')
const detailEpisodeHeading = computed(() => {
  const { episode, name } = displayed.value
  return episode != null ? `第 ${episode} 集 · ${name}` : ''
})
const detailTechnicalLine=computed(()=>[displayed.value.duration?Math.round(displayed.value.duration/60)+'分钟':'',displayed.value.year,displayed.value.height?displayed.value.height+'p':''].filter(Boolean).join(' · '))
const detailMetaBadges=computed(()=>[displayed.value.sortValues?.officialRating].filter(Boolean))
const detailGenreLine=computed(()=>displayed.value.genres.join(' / ')),currentOverviewText=computed(()=>displayed.value.overview)
const seasons = computed(() => props.children.filter(item => item.kind === 'season'))
const selectedSeason = computed(() => seasons.value.find(item => item.id === props.selectedSeasonId) || seasons.value[0])
const childEpisodes = computed(() => props.children.filter(item => item.kind === 'episode'))
const episodeItems=computed(()=>{
  const list = props.episodes?.length
    ? props.episodes
    : props.episodes === undefined || (!props.seasonLoading && childEpisodes.value.length)
      ? childEpisodes.value
      : []
  return [...list].sort((a,b)=>(a.episode??Infinity)-(b.episode??Infinity))
})
function primaryArtwork(id:string) {
  return props.account.providerId === 'plex' ? undefined : `Items/${encodeURIComponent(id)}/Images/Primary?maxWidth=400`
}
watch([() => props.item.id, episodeItems], ([id, episodes], previous) => {
  const existing = previous?.[0] === id ? selectedEpisode.value?.id : undefined
  selectedEpisode.value = episodes.find(item => item.id === existing) || episodes[0]
}, { immediate: true })
watch(()=>[displayed.value.id,versions.value] as const,()=>{const existing=getServerPlaybackSource(props.account.id,displayed.value.id);selectedVersion.value=versions.value.find(v=>v.id===existing)?.id||versions.value[0]?.id||'';setServerPlaybackSource(props.account.id,displayed.value.id,selectedVersion.value)},{immediate:true})
const linkError=ref('')
async function openLink(url:string){try{await nativeCall('open_media_link',{url})}catch(cause){linkError.value=(cause as Error).message}}
const allServerNotes = ref<VideoNote[]>([])
async function loadServerNotes() {
  allServerNotes.value = await listVideoNotes()
}
let unlistenServerNotes: (() => void) | undefined
onMounted(async () => {
  await loadServerNotes()
  if (isNative()) {
    try {
      unlistenServerNotes = await listen('video-notes:changed', () => void loadServerNotes())
    } catch {
      // ignore
    }
  }
})
onUnmounted(() => {
  unlistenServerNotes?.()
})
const detailServerNotes = computed(() => {
  const validIds = new Set<string>([
    props.item.id,
    displayed.value.id,
    ...episodeItems.value.map((e) => e.id),
    ...props.children.map((c) => c.id),
  ])
  return allServerNotes.value.filter(
    (note) => note.sourceId === props.account.id && validIds.has(note.itemId),
  )
})
async function playServerNoteAt(note: VideoNote) {
  await armVideoNoteSeek(note)
  const ep = episodeItems.value.find((e) => e.id === note.itemId)
  if (ep) {
    emit('play', ep)
    return
  }
  playDetail()
}
</script>

<template>
  <MediaDetailPage class="server-media-detail" :item-key="item.id" :title="item.name" :play-label="detailPlayLabel"
    :progress="detailPlayResume?.percent" :play-disabled="busy || !playable || seasonLoading || !!seasonError"
    :has-version="versions.length > 1" @back="emit('back')" @play="playDetail">
    <template #header-actions>
      <button type="button" class="action-button" title="播放列表" @click="emit('action','playlist',displayed)">
        <ListPlus :size="20" />
      </button>
      <ElectronTrigger>
        <button type="button" class="action-button" title="更多操作">
          <Ellipsis :size="20" />
          <ChevronDown :size="12" />
        </button>
        <template #content>
          <MediaPosterMenu server detail :tv="['series','show','season'].includes(displayed.kind)" :watched="displayed.watched" :favorite="displayed.favorite" @action="emit('action',$event,displayed)"/>
        </template>
      </ElectronTrigger>
    </template>

    <template v-if="detailBackdropUrl" #backdrop>
      <ServerArtwork :account="account" :path="detailBackdropUrl" alt="" class="hero-backdrop">
        <template #fallback>
          <span aria-hidden="true" />
        </template>
      </ServerArtwork>
    </template>

    <template #summary>
      <ServerArtwork v-if="detailLogoUrl" :account="account" :path="detailLogoUrl" :alt="item.name" class="hero-logo">
        <template #fallback>
          <h1 class="hero-title" :title="item.name">{{ item.name }}</h1>
        </template>
      </ServerArtwork>
      <h1 v-else class="hero-title" :title="item.name">{{ item.name }}</h1>
      <div v-if="detailEpisodeHeading" class="hero-episode-title" :title="detailEpisodeHeading">{{ detailEpisodeHeading }}</div>
      <div class="hero-meta-secondary">
        <span v-if="detailTechnicalLine">{{ detailTechnicalLine }}</span>
        <span v-for="badge in detailMetaBadges" :key="badge" class="content-certification">{{ badge }}</span>
        <span v-if="detailGenreLine">{{ detailGenreLine }}</span>
      </div>
      <p v-if="!generalPreferences.hideSpoilers && currentOverviewText" class="hero-overview" :title="currentOverviewText">
        {{ currentOverviewText }}
      </p>
      <div class="hero-meta">
        <MediaSourceRatings
          server-rating
          :rating="displayed.rating"
          :critic-rating="displayed.criticRating"
          :imdb-id="displayed.imdbId || item.imdbId"
          :tmdb-id="displayed.tmdbId || item.tmdbId"
          :is-movie="item.kind === 'movie'"
        />
      </div>
    </template>

    <template #versions>
      <ElectronTrigger v-if="versions.length>1">
        <button class="version-button" title="选择视频版本">
          <ChevronDown :size="20"/>
        </button>
        <template #content>
          <div class="server-detail-menu">
            <button v-for="source in versions" :key="source.id" class="detail-version-option" :class="{active:selectedSourceOption?.id===source.id}" @click="selectVersion(source.id)">
              <div class="detail-version-main">
                <span>{{source.title}}</span>
                <small>{{source.fileLabel}}</small>
              </div>
              <span v-if="selectedSourceOption?.id===source.id" class="detail-version-check">当前</span>
            </button>
          </div>
        </template>
      </ElectronTrigger>
    </template>
    <template #actions>
      <div class="action-buttons">
        <button
          class="action-button"
          :class="{ active: detailIsWatched }"
          :title="detailIsWatched ? '标记未观看' : '标记已观看'"
          @click="emit('action','watched',displayed)"
          >
          <component :is="detailIsWatched ? EyeOff : Eye" :size="20" />
        </button>
        <button type="button" class="action-button" title="下载" :disabled="busy" @click="emit('action','download',displayed)"><Download :size="20"/></button>
        <button
          class="action-button"
          :disabled="['season','playlist'].includes(displayed.kind)"
          title="评分"
          @click="emit('action','rating',displayed)"
          >
          <Star :size="20" />
        </button>
        <button
          class="action-button"
          :class="{ active: detailIsFavorite }"
          :title="detailIsFavorite ? '取消收藏' : '收藏'"
          @click="emit('action','favorite',displayed)"
          >
          <Heart :size="20" :fill="detailIsFavorite ? 'currentColor' : 'none'" />
        </button>
        <button class="action-button" title="播放列表" @click="emit('action','playlist',displayed)">
          <ListPlus :size="20" />
        </button>
      </div>
    </template>
    <template v-if="videoStreamCards.length > 1 || audioStreamCards.length > 0 || subtitleStreamCards.length > 0" #streams>
      <div class="detail-stream-pickers">
        <ElectronTrigger v-if="videoStreamCards.length > 1">
          <button type="button" class="detail-stream-pill" data-stream-picker="video" :title="`视频流：${selectedVideoLabel}`">
            <Film :size="14" aria-hidden="true" />
            <span>{{ selectedVideoLabel }}</span>
            <ChevronDown :size="12" aria-hidden="true" />
          </button>
          <template #content>
            <div class="server-detail-menu">
              <button v-for="card in videoStreamCards" :key="card.id" type="button" class="detail-version-option" :class="{ active: card.selected }" @click="selectStream(card)">
                <span>{{ card.title }}</span>
                <span v-if="card.selected" class="detail-version-check">当前</span>
              </button>
            </div>
          </template>
        </ElectronTrigger>
        <ElectronTrigger v-if="audioStreamCards.length > 0">
          <button type="button" class="detail-stream-pill" data-stream-picker="audio" :title="`音频流：${selectedAudioLabel}`">
            <Headphones :size="14" aria-hidden="true" />
            <span>{{ selectedAudioLabel }}</span>
            <ChevronDown :size="12" aria-hidden="true" />
          </button>
          <template #content>
            <div class="server-detail-menu">
              <button type="button" class="detail-version-option" :class="{ active: selectedCards.audio === DISABLED_STREAM_ID }" @click="disableStream('audio')">
                <span>禁用</span>
                <span v-if="selectedCards.audio === DISABLED_STREAM_ID" class="detail-version-check">当前</span>
              </button>
              <button v-for="card in audioStreamCards" :key="card.id" type="button" class="detail-version-option" :class="{ active: card.selected }" @click="selectStream(card)">
                <span>{{ card.title }}</span>
                <span v-if="card.selected" class="detail-version-check">当前</span>
              </button>
            </div>
          </template>
        </ElectronTrigger>
        <ElectronTrigger v-if="subtitleStreamCards.length > 0">
          <button type="button" class="detail-stream-pill" data-stream-picker="subtitle" :title="`字幕：${selectedSubtitleLabel}`">
            <Captions :size="14" aria-hidden="true" />
            <span>{{ selectedSubtitleLabel }}</span>
            <ChevronDown :size="12" aria-hidden="true" />
          </button>
          <template #content>
            <div class="server-detail-menu">
              <button type="button" class="detail-version-option" :class="{ active: selectedCards.subtitle === DISABLED_STREAM_ID || !subtitleStreamCards.some(c => c.selected) }" @click="disableStream('subtitle')">
                <span>禁用</span>
                <span v-if="selectedCards.subtitle === DISABLED_STREAM_ID || !subtitleStreamCards.some(c => c.selected)" class="detail-version-check">当前</span>
              </button>
              <button v-for="card in subtitleStreamCards" :key="card.id" type="button" class="detail-version-option" :class="{ active: card.selected }" @click="selectStream(card)">
                <span>{{ card.title }}</span>
                <span v-if="card.selected" class="detail-version-check">当前</span>
              </button>
            </div>
          </template>
        </ElectronTrigger>
      </div>
    </template>

    <section v-if="children.length||episodeItems.length" class="episodes-section">
      <div v-if="seasons.length" class="season-tabs">
        <ElectronTrigger>
          <button
            type="button"
            class="tag-item clickable season-picker-trigger"
            aria-haspopup="menu"
            :aria-pressed="Boolean(selectedSeason)"
          >
            <span>{{ selectedSeason?.name || seasons[0]?.name }}</span>
            <ChevronDown :size="14" />
          </button>
          <template #content>
            <div class="server-detail-menu season-picker-menu">
              <button
                v-for="season in seasons"
                :key="season.id"
                type="button"
                class="detail-version-option"
                :class="{ active: selectedSeason?.id === season.id }"
                :aria-pressed="selectedSeason?.id === season.id"
                @click="emit('season', season)"
              >
                <span>{{ season.name }}</span>
                <span v-if="selectedSeason?.id === season.id" class="detail-version-check">当前</span>
              </button>
            </div>
          </template>
        </ElectronTrigger>
      </div>
      <MediaLoadingIndicator v-if="seasonLoading" :size="24" />
      <p v-else-if="seasonError" class="season-status" role="alert">
        {{ seasonError }}
        <button v-if="selectedSeason" type="button" class="tag-item clickable" @click="emit('season', selectedSeason)">{{ t('retry') }}</button>
      </p>
      <div v-if="episodeItems.length" class="episodes-grid">
        <div v-for="episode in episodeItems" :key="episode.id" class="episode-card" :class="{active:selectedEpisode?.id===episode.id}" @click="selectedEpisode=episode" @contextmenu.prevent="emit('action','menu',episode)">
          <div class="episode-thumbnail"><WatchedIndicator corner :watched="episode.watched"/>
            <ServerArtwork :account="account" :path="episode.backdropPath||episode.imagePath||primaryArtwork(episode.id)" :alt="episode.name" defer-until-visible/>
            <button type="button" class="episode-play-overlay" :aria-label="'播放 '+episode.name" @click.stop="playEpisode(episode)">
              <Play :size="20" fill="currentColor"/>
            </button>
            <progress v-if="episode.progress" class="detail-episode-progress" :value="episode.progress" max="100" aria-label="播放进度" />
          </div>
          <button type="button" class="episode-info episode-select" :aria-label="'选择 '+episode.name" :aria-pressed="selectedEpisode?.id===episode.id" @click.stop="selectedEpisode=episode">
            <span class="episode-title">{{ episode.episode != null ? `E${episode.episode} · ` : '' }}{{ episode.name }}</span>
          </button>
        </div>
      </div>
    </section>
    <section v-if="item.people?.length" class="cast-section">
      <div class="section-header">
        <h3>演职员</h3>
      </div>
      <div class="cast-list">
        <button v-for="person in item.people" :key="person.id+person.role" class="cast-card" @click="emit('person',person)">
          <div class="cast-avatar">
            <ServerArtwork :account="account" :path="person.imagePath||primaryArtwork(person.id)" alt="" defer-until-visible><template #fallback><div class="cast-avatar-placeholder" aria-hidden="true"><UserRound :size="32" /></div></template></ServerArtwork>
          </div>
          <div class="cast-name">{{person.name}}</div>
          <div class="cast-role">{{person.role}}</div>
        </button>
      </div>
    </section>
    <section v-for="section in extraSections" :key="section.title" class="episodes-section">
      <div class="section-header"><h3>{{ t(section.title) }}</h3></div>
      <div class="episodes-grid">
        <button v-for="clip in section.items" :key="clip.id" class="episode-card" type="button" :disabled="busy" @click="emit('playExtra', clip)">
          <div class="episode-thumbnail">
            <ServerArtwork :account="account" :path="clip.imagePath" :alt="clip.name" defer-until-visible />
          </div>
          <div class="episode-info episode-title">{{ clip.name }}</div>
        </button>
      </div>
    </section>
    <section v-if="similar.length" class="episodes-section collection-section">
      <div class="section-header">
        <h3>推荐</h3>
      </div>
      <div class="episodes-grid collection-poster-rail">
        <button v-for="item in similar" :key="item.id" class="episode-card collection-poster-card" @click="emit('select',item)">
          <div class="episode-thumbnail">
            <ServerArtwork :account="account" :path="item.imagePath" :alt="item.name" defer-until-visible/>
            <WatchedIndicator corner :watched="item.watched"/>
            <PosterRatingBadge :rating="item.rating" :is-movie="item.kind==='movie'"/>
          </div>
          <div class="episode-info episode-title">{{item.name}}</div>
        </button>
      </div>
    </section>
    <section v-if="item.genres.length||item.studios.length" class="tags-section">
      <div class="tag-list">
        <button v-for="genre in item.genres" :key="genre" class="tag-item clickable" @click="emit('facet','genre',genre)">{{genre}}</button>
        <button v-for="studio in item.studios" :key="studio" class="tag-item clickable" @click="emit('facet','studio',studio)">{{studio}}</button>
      </div>
    </section>
    <section v-if="displayed.externalLinks?.length" class="tags-section server-detail-links">
      <div class="section-header">
        <h3>链接</h3>
      </div>
      <div class="tag-list">
        <a v-for="link in displayed.externalLinks" :key="link.url" class="tag-item clickable" :href="link.url" @click.prevent="openLink(link.url)">
          <span class="detail-link-glyph">↗</span>{{link.title}}</a>
      </div>
      <p v-if="linkError" role="alert">{{linkError}}</p>
    </section>
    <MediaDetailInfo v-if="selectedSourceOption" :cards="streamCards"
      :file="{ source: account.name, path: selectedSourceOption.filePath, name: selectedSourceOption.fileLabel }"
      interactive selectable @select="selectStream" @inspect="mediaInfo = $event" />
    <slot />
    <MediaDetailNotesSection
      :notes="detailServerNotes"
      :media-title="item.name"
      @play-at="playServerNoteAt"
      @changed="loadServerNotes"
    />

    <template #dialogs>
      <ElectronModal v-if="mediaInfo" title="媒体元数据" :width="920" @close="mediaInfo=undefined">
        <div class="detail-media-modal-panel">
          <h3>{{mediaInfo.title}}</h3>
          <div v-for="row in mediaInfo.rows" :key="row.label" class="server-inspection-row">
            <span>{{row.label}}</span>
            <strong>{{row.value}}</strong>
          </div>
        </div>
      </ElectronModal>
    </template>
  </MediaDetailPage>
</template>

<style>
.media-detail .server-detail-links{align-items:center;gap:12px}
.media-detail .server-detail-links .section-header,.media-detail .server-detail-links .tag-list{margin:0}
.server-detail-menu {
  display: grid;
  padding: 6px;
}
.server-detail-menu button {
  padding: 8px 12px;
  text-align: left;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 6px;
}
.server-detail-menu button:hover:not(:disabled) { background: var(--secondary); }
.server-detail-menu button:disabled { opacity: .45; }
.server-detail-menu .detail-version-main { display: grid; gap: 2px; }
.server-inspection-row {
  display: grid;
  grid-template-columns: minmax(80px, 1fr) 3fr;
  gap: 12px;
  margin: 8px 0;
}
</style>

<style scoped>
.server-media-detail :deep(.action-buttons){grid-auto-columns:minmax(0,1fr)}
.server-media-detail :deep(.detail-header-actions .action-button){width:40px;height:40px;flex:0 0 40px}
.server-media-detail :deep(.detail-header-actions .electron-trigger .action-button){width:60px;gap:3px}
.season-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.season-tabs .tag-item[aria-pressed='true'] {
  background: var(--primary);
  color: var(--primary-foreground);
}
.season-picker-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.season-picker-menu .detail-version-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.season-picker-menu .detail-version-option.active {
  color: var(--primary);
  font-weight: 600;
}
.season-picker-menu .detail-version-check {
  font-size: 12px;
  opacity: 0.78;
}
.season-status {
  color: var(--scraped-detail-muted);
  margin: 0 0 12px;
}
</style>

<style scoped>.episode-select { display: block; width: 100%; text-align: start; background: transparent; border: 0; font: inherit; color: inherit; cursor: pointer; }.episode-select:focus-visible { outline: 2px solid var(--bp-border-focus); outline-offset: -2px; }</style>
