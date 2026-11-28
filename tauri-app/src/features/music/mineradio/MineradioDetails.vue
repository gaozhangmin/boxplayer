<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ListPlus, ListStart, MoreHorizontal } from 'lucide-vue-next'
import type { IPageMusicTrack } from '@/features/media/electron/store/appstore'
import { musicTrackKey } from '@/features/media/electron/utils/musicPlayerStorage'
import { musicPlaybackSource } from '../playbackSource'
import { cachedArtwork } from '@/features/library/artworkCache'
import { t } from '@/features/media/electron/i18n'
import './detail-upstream.css'

const props = withDefaults(defineProps<{
  heading: string; title: string; subtitle?: string; cover?: string; avatar?: boolean
  rows?: { label: string; value: string }[]; chips?: string[]; tracks?: IPageMusicTrack[]
  sectionTitle?: string; currentKey?: string; theme?: 'app' | 'stage'; allowOptions?: boolean; status?: string
}>(), { rows: () => [], chips: () => [], tracks: () => [], theme: 'app' })
const emit = defineEmits<{
  close: []; play: [tracks: IPageMusicTrack[], target: IPageMusicTrack]
  collect: [track: IPageMusicTrack]; next: [track: IPageMusicTrack]; options: [track: IPageMusicTrack, event: MouseEvent]
}>()
const id = `mineradio-detail-${getCurrentInstance()!.uid}`
const dialog = ref<HTMLElement | null>(null), viewport = ref<HTMLElement | null>(null)
const coverFailed = ref(false), failedCovers = ref(new Set<string>()), scrollTop = ref(0)
const displayCover = computed(() => cachedArtwork(props.cover) || '')
const rowCover = (track: IPageMusicTrack) => cachedArtwork(track.thumbnail) || ''
const tracks = computed(() => props.tracks.filter(track => !!musicPlaybackSource(track)))
const start = computed(() => Math.min(Math.max(0, tracks.value.length - 1), Math.max(0, Math.floor(scrollTop.value / 71) - 3)))
const end = computed(() => Math.min(tracks.value.length, start.value + 14))
const visible = computed(() => tracks.value.slice(start.value, end.value))
const name = (track: IPageMusicTrack) => track.title || track.file_name.replace(/\.[^.]+$/, '')
function duration(track: IPageMusicTrack) {
  const seconds = Math.floor((track.duration_ms || 0) / 1000)
  return seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : ''
}
let previousFocus: HTMLElement | null = null
onMounted(() => { previousFocus = document.activeElement as HTMLElement | null; void nextTick(() => dialog.value?.focus()) })
onBeforeUnmount(() => { if (previousFocus?.isConnected) previousFocus.focus() })
watch(() => props.cover, () => { coverFailed.value = false })
watch(() => props.title, () => { scrollTop.value = 0; if (viewport.value) viewport.value.scrollTop = 0 })
function trapFocus(event: KeyboardEvent) {
  if (event.key !== 'Tab') return
  const buttons = [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled),[tabindex="0"]') || [])]
  const first = buttons[0], last = buttons.at(-1)
  if (!first || !last) { event.preventDefault(); return }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.value)) { event.preventDefault(); last.focus() }
  else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.value)) { event.preventDefault(); first.focus() }
}
</script>

<template>
  <Teleport to="body">
    <div class="mineradio-detail" :class="`theme-${theme}`" @click.self="emit('close')" @keydown.esc.stop.prevent="emit('close')" @keydown.stop="trapFocus">
      <section ref="dialog" class="modal track-detail-modal" role="dialog" aria-modal="true" :aria-labelledby="id" tabindex="-1">
        <h2 :id="id">{{ heading }}</h2>
        <div class="track-detail-body">
          <div class="detail-hero">
            <img v-if="displayCover && !coverFailed" class="detail-cover" :src="displayCover" alt="" @error="coverFailed = true" />
            <div v-else class="detail-cover detail-artist-avatar" aria-hidden="true">{{ avatar ? title.slice(0, 1) : '♪' }}</div>
            <div class="detail-copy"><div class="detail-title" :title="title">{{ title }}</div><div v-if="subtitle" class="detail-sub" :title="subtitle">{{ subtitle }}</div></div>
          </div>
          <dl v-if="rows.length" class="detail-grid"><template v-for="(row,index) in rows" :key="index"><dt class="detail-k">{{ row.label }}</dt><dd class="detail-v">{{ row.value || t('music.unknown') }}</dd></template></dl>
          <div v-if="chips.length" class="detail-chip-row"><span v-for="chip in chips" :key="chip" class="detail-chip">{{ chip }}</span></div>
          <slot />
          <p v-if="status" class="detail-status" role="status">{{ status }}</p>
          <div v-if="sectionTitle" class="detail-section">
            <div class="detail-section-head"><div class="detail-section-title">{{ sectionTitle }}</div><div class="detail-section-actions"><slot name="actions" /></div></div>
            <div v-if="tracks.length" ref="viewport" class="detail-scroll" role="list" :aria-label="sectionTitle" @scroll="scrollTop = ($event.target as HTMLElement).scrollTop">
              <div :style="{height: start * 71 + 'px'}" aria-hidden="true"></div>
              <div v-for="(track,index) in visible" :key="musicTrackKey(track)" class="artist-song-item" :class="{current: currentKey === musicTrackKey(track)}" role="listitem" :aria-setsize="tracks.length" :aria-posinset="start + index + 1">
                <span class="artist-song-rank">{{ String(start + index + 1).padStart(2,'0') }}</span>
                <img v-if="rowCover(track) && !failedCovers.has(rowCover(track))" class="artist-song-cover" :src="rowCover(track)" alt="" loading="lazy" @error="failedCovers.add(rowCover(track))"/><div v-else class="artist-song-cover" aria-hidden="true"></div>
                <button class="artist-song-main" type="button" @click="emit('play', tracks, track)"><span class="artist-song-name">{{ name(track) }}</span><span class="artist-song-meta">{{ [track.artist || t('music.unknownArtist'), track.album, duration(track)].filter(Boolean).join(' · ') }}</span></button>
                <div class="artist-song-actions">
                  <button class="artist-song-action collect" :aria-label="t('music.collectToPlaylist')" @click="emit('collect', track)"><ListPlus :size="19"/></button>
                  <button class="artist-song-action next" :aria-label="t('music.detail.playNext')" @click="emit('next', track)"><ListStart :size="19"/></button>
                  <button v-if="allowOptions" class="artist-song-action" :aria-label="t('music.detail.options')" @click="emit('options', track, $event)"><MoreHorizontal :size="19"/></button>
                </div>
              </div>
              <div :style="{height: (tracks.length - end) * 71 + 'px'}" aria-hidden="true"></div>
            </div>
            <div v-else class="detail-empty">{{ t('music.detail.empty') }}</div>
          </div>
        </div>
        <div class="btn-row"><button class="modal-btn" @click="emit('close')">{{ t('common.close') }}</button></div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.mineradio-detail{position:fixed;inset:0;z-index:1100;display:flex;align-items:center;justify-content:center;padding:20px;background:radial-gradient(circle at 50% 48%,#f4d28a12,transparent 34%),#000b;--fc-accent-rgb:244,210,138;--detail-text:#fffffff5;--detail-muted:#ffffff80;--detail-edge:#ffffff1a;--detail-row:#ffffff0b;--detail-bg:linear-gradient(145deg,#1f2023f0,#0d0e11f0);color:var(--detail-text);box-sizing:border-box}
.mineradio-detail.theme-app{--detail-text:var(--foreground,#17191d);--detail-muted:var(--muted-text,#6c7079);--detail-edge:var(--border,#d9dce2);--detail-row:var(--secondary,#f2f3f6);--detail-bg:var(--background,#fff)}
.mineradio-detail .track-detail-modal{background:var(--detail-bg);border-color:var(--detail-edge);outline:none;max-height:min(780px,calc(100dvh - 40px))}
.mineradio-detail .track-detail-body{overflow:auto;min-height:0;overscroll-behavior:contain;scrollbar-width:thin}
.mineradio-detail h2{margin:0 0 16px;color:var(--detail-text)}
.detail-copy{min-width:0;flex:1}
.mineradio-detail .detail-cover{box-sizing:border-box}
.mineradio-detail .detail-artist-avatar{color:var(--detail-text);background:var(--detail-row);border:1px solid var(--detail-edge)}
.mineradio-detail.theme-app .artist-song-rank{color:var(--detail-muted)}
.mineradio-detail .detail-section{border-color:var(--detail-edge)}
.mineradio-detail button:disabled{opacity:.4;cursor:default}
.mineradio-detail :slotted(.detail-action-toggle){background:var(--detail-row);border-color:var(--detail-edge);color:var(--detail-text)}
.mineradio-detail :slotted(button:disabled){opacity:.4;cursor:default}
.mineradio-detail :slotted(.detail-action-toggle:hover){background:color-mix(in srgb,var(--detail-text) 10%,var(--detail-row))}
.detail-status{font-size:12px;color:var(--detail-muted);line-height:1.6}
.mineradio-detail .detail-title,.mineradio-detail .detail-v,.mineradio-detail .artist-song-name{color:var(--detail-text)}
.mineradio-detail .detail-sub,.mineradio-detail .detail-k,.mineradio-detail .artist-song-meta,.mineradio-detail .detail-section-title,.mineradio-detail .detail-empty{color:var(--detail-muted)}
.mineradio-detail .detail-hero,.mineradio-detail .artist-song-item,.mineradio-detail .modal-btn,.mineradio-detail .detail-action-toggle,.mineradio-detail .artist-song-action{background:var(--detail-row);border-color:var(--detail-edge);color:var(--detail-text)}
.mineradio-detail .detail-chip{color:var(--detail-text);border-color:var(--detail-edge);background:var(--detail-row)}
.mineradio-detail .detail-grid{margin-bottom:0}.mineradio-detail .detail-v{margin:0;overflow-wrap:anywhere}
.mineradio-detail .detail-scroll{max-height:355px;overflow:auto;overscroll-behavior:contain}
.mineradio-detail .artist-song-item{height:64px;box-sizing:border-box;margin-bottom:7px}
.mineradio-detail .artist-song-main{border:0;background:none;text-align:left;font:inherit;cursor:pointer;padding:0;display:flex;flex-direction:column;gap:4px;overflow:hidden}
.mineradio-detail .artist-song-name,.mineradio-detail .artist-song-meta{display:block;max-width:100%}
.mineradio-detail .artist-song-item.current{border-color:color-mix(in srgb,var(--detail-text) 38%,transparent)}
.mineradio-detail .modal-btn:hover,.mineradio-detail .artist-song-item:hover,.mineradio-detail .artist-song-action:hover{background:color-mix(in srgb,var(--detail-text) 10%,var(--detail-row))}
.mineradio-detail .artist-song-action.collect{color:#e43f50}
.mineradio-detail button:focus-visible{outline:2px solid var(--primary,#79bcb0);outline-offset:2px}
@media(max-width:560px){.mineradio-detail{padding:10px}.mineradio-detail .track-detail-modal{padding:18px;width:100%;max-width:100%}.mineradio-detail .detail-grid{grid-template-columns:76px minmax(0,1fr)}.mineradio-detail .detail-section-head{align-items:flex-start;flex-direction:column}.mineradio-detail .detail-section-actions{flex-wrap:wrap}.mineradio-detail .artist-song-actions{gap:3px}.mineradio-detail .artist-song-action{width:28px;height:30px}.mineradio-detail .artist-song-cover{display:none}}
</style>
