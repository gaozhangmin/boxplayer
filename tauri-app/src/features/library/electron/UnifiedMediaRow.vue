<script setup lang="ts">
import { generalPreferences } from './seriesVersionPreferences'
import MediaPosterPlaceholder from './MediaPosterPlaceholder.vue'
import PosterRatingBadge from './PosterRatingBadge.vue'
import { Star, Ban, ChevronRight } from 'lucide-vue-next'
import HomeRefreshIndicator from '../HomeRefreshIndicator.vue'
import ServerArtwork from '../../servers/ServerArtwork.vue'
import { computed, nextTick, ref, onActivated, onDeactivated, onMounted, onUnmounted, watch } from 'vue'
import { virtualCardRange } from './virtualCardRange'
import WatchedIndicator from './WatchedIndicator.vue'
import MediaPosterMenu from './MediaPosterMenu.vue'
import BpIcon from '@/components/bp/BpIcon.vue'
import type { UnifiedLibraryCard } from './types'
import type { UnifiedLibraryRow } from './types'
import { t } from '@/features/files/electron/i18n'
import { categoryBannerArtwork } from './mediaArtwork'
import { categoryBannerStyle, categoryNetworkLogo } from './categoryBannerTheme'

const props = withDefaults(defineProps<{ row: UnifiedLibraryRow; mode?: 'horizontal' | 'grid' | 'list'; showMore?: boolean; showMoreAction?: boolean; retrying?: boolean; selection?: string[]; reordering?: boolean; alwaysShowTitles?: boolean }>(), { mode: 'horizontal', showMore: true, showMoreAction: true, reordering: false, alwaysShowTitles: false })
const refreshing = computed(() => !!(props.retrying || props.row.loading))
const showCardTitle = computed(() => !props.row.grouped && (props.alwaysShowTitles || generalPreferences.posterTitles))

function playbackTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(whole / 60)
  const remainder = String(whole % 60).padStart(2, '0')
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${remainder}`
    : `${minutes}:${remainder}`
}
function resumeTime(card: UnifiedLibraryCard) {
  const duration = card.duration
  if (!duration || !Number.isFinite(duration) || duration < 0) return ''
  const position = card.playbackPosition ?? duration * (card.progress || 0) / 100
  return `${playbackTime(Math.min(position, duration))} / ${playbackTime(duration)}`
}
const cardsElement = ref<HTMLElement>()
// Some Home rows generate the preview through a getter. Share its result
// between the item count and rendering, even when rendering many cards.
const rowCards = computed(() => props.row.cardAt ? [] : props.row.cards)
const itemCount = computed(() => props.row.cardAt ? props.row.count || 0 : rowCards.value.length)
const virtual = computed(() => props.mode !== 'horizontal' && itemCount.value > 80)
const failedImages = ref(new Set<string>())
const geometry = ref({ columns: 1, stride: 210, top: 0, height: 800, gap: 0 })
const range = computed(() => virtual.value
  ? virtualCardRange(itemCount.value, geometry.value.columns, geometry.value.stride, geometry.value.top, geometry.value.height)
  : { start: 0, end: itemCount.value, top: 0, bottom: 0 })
const visibleCards = computed(() => Array.from({ length: range.value.end - range.value.start }, (_, offset) => {
  const index = range.value.start + offset
  const card = props.row.cardAt ? props.row.cardAt(index) : rowCards.value[index]
  const primary = props.row.grouped ? categoryBannerArtwork(card.image) : card.image
  const image = primary && !failedImages.value.has(primary) ? primary : categoryBannerArtwork(card.fallbackImage)
  return { index, card, image: image && !failedImages.value.has(image) ? image : undefined }
}))
let frame = 0
const active = ref(true)
onActivated(() => { active.value = true })
onDeactivated(() => {
  active.value = false
  resetCardInteraction()
})
let scrollContainer: HTMLElement | null = null
let layoutDirty = true
let cachedLayout = { columns: 1, stride: 210, height: 800, gap: 0, viewportTop: 0 }

function measureWindow(measureLayout = false) {
  frame = 0
  const element = cardsElement.value
  if (!virtual.value || !element || !element.clientWidth) return
  const parent = scrollContainer
  const bounds = element.getBoundingClientRect()
  const viewportTop = parent ? parent.getBoundingClientRect().top : 0
  if (measureLayout || layoutDirty) {
    layoutDirty = false
    const style = getComputedStyle(element)
    const columns = props.mode === 'grid' ? style.gridTemplateColumns.split(' ').filter(Boolean).length : 1
    const gap = parseFloat(style.rowGap) || 0
    const card = element.querySelector<HTMLElement>('.media-card')
    cachedLayout = {
      columns,
      stride: (card?.getBoundingClientRect().height || 210) + gap,
      height: parent?.clientHeight || window.innerHeight,
      gap,
      viewportTop,
    }
  } else {
    cachedLayout.viewportTop = viewportTop
  }
  const top = Math.max(0, cachedLayout.viewportTop - bounds.top)
  const prev = geometry.value
  if (
    prev.columns !== cachedLayout.columns ||
    prev.stride !== cachedLayout.stride ||
    prev.height !== cachedLayout.height ||
    prev.gap !== cachedLayout.gap ||
    prev.top !== top
  ) {
    geometry.value = {
      columns: cachedLayout.columns,
      stride: cachedLayout.stride,
      top,
      height: cachedLayout.height,
      gap: cachedLayout.gap,
    }
  }
}
function scheduleMeasure(relayout = false) {
  if (relayout) layoutDirty = true
  if (active.value && virtual.value && cardsElement.value && !frame) {
    frame = requestAnimationFrame(() => measureWindow(false))
  }
}
const scheduleScrollMeasure = () => scheduleMeasure(false)
const scheduleLayoutMeasure = () => scheduleMeasure(true)
watch(() => active.value && virtual.value ? cardsElement.value : undefined, (element, _, onCleanup) => {
  if (!element) return
  layoutDirty = true
  let parent = element.parentElement
  while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
  scrollContainer = parent
  const scrollTarget: EventTarget = parent ?? window
  const resizeObserver = new ResizeObserver(scheduleLayoutMeasure)
  resizeObserver.observe(element)
  scrollTarget.addEventListener('scroll', scheduleScrollMeasure, { passive: true })
  window.addEventListener('resize', scheduleLayoutMeasure)
  scheduleLayoutMeasure()
  onCleanup(() => {
    scrollContainer = null
    resizeObserver.disconnect()
    scrollTarget.removeEventListener('scroll', scheduleScrollMeasure)
    window.removeEventListener('resize', scheduleLayoutMeasure)
    if (frame) cancelAnimationFrame(frame)
    frame = 0
  })
}, { flush: 'post' })
watch(() => props.row.key, () => {
  resetCardInteraction()
  if (props.mode === 'horizontal') return
  void nextTick(() => {
    let parent = cardsElement.value?.parentElement
    while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
    if (parent) parent.scrollTop = 0
    scheduleLayoutMeasure()
  })
})
watch(() => [props.mode, itemCount.value, props.row.landscape, props.row.grouped], scheduleLayoutMeasure, { flush: 'post' })
const emit = defineEmits<{ reorder: [source: string, target: string] }>()
const menuCard = ref<UnifiedLibraryCard>()
const position = ref({ x: 0, y: 0 })
let clickTimer: ReturnType<typeof setTimeout> | undefined
function cancelPendingClick() {
  clearTimeout(clickTimer)
  clickTimer = undefined
}
function activateCard(card: UnifiedLibraryCard) {
  cancelPendingClick()
  card.action()
}
function activateCardFromKey(event: KeyboardEvent, card: UnifiedLibraryCard) {
  if (!props.reordering && !event.repeat) activateCard(card)
}
function clickCard(event: MouseEvent, card: UnifiedLibraryCard) {
  if (props.reordering) return
  // A keyboard-generated or assistive click cannot be a pointer double-click.
  if (!card.posterMenu || event.detail === 0) {
    activateCard(card)
    return
  }
  cancelPendingClick()
  const key = card.key
  clickTimer = setTimeout(() => {
    clickTimer = undefined
    // A refresh can replace cards while retaining the same row key.
    visibleCards.value.find(entry => entry.card.key === key)?.card.action()
  }, 300)
}
function toggleWatched(card: UnifiedLibraryCard) {
  cancelPendingClick()
  card.posterMenu?.action('watched')
}
watch(() => props.reordering, cancelPendingClick)
function dragStart(event: DragEvent, card: UnifiedLibraryCard) { event.dataTransfer?.setData('text/plain', card.key); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move' }
function dropCard(event: DragEvent, card: UnifiedLibraryCard) { const source = event.dataTransfer?.getData('text/plain'); if (source && source !== card.key) emit('reorder', source, card.key) }
function openMenu(event: MouseEvent, card: UnifiedLibraryCard) {
  if (card.contextMenu) {
    cancelPendingClick()
    card.contextMenu(event)
    return
  }
  if (!card.posterMenu) return
  event.preventDefault()
  cancelPendingClick()
  menuCard.value = card
  position.value = {
    x: Math.max(8, Math.min(event.clientX, window.innerWidth - 205)),
    y: Math.max(8, Math.min(event.clientY, window.innerHeight - 350)),
  }
}
function closeMenu() { menuCard.value = undefined }
function resetCardInteraction() {
  cancelPendingClick()
  closeMenu()
}
function keyMenu(event: KeyboardEvent) { if (event.key === 'Escape') closeMenu() }
onMounted(() => { document.addEventListener('click', closeMenu); document.addEventListener('keydown', keyMenu) })
onUnmounted(() => { resetCardInteraction(); document.removeEventListener('click', closeMenu); document.removeEventListener('keydown', keyMenu) })
</script>

<template>
  <section class="home-row" :class="[`mode-${mode}`, { 'playlist-reordering': reordering }]">
    <div v-if="showMore" class="row-heading">
      <h2>{{ row.title }}</h2>
      <button
        v-if="row.retry && (row.error || refreshing)"
        type="button"
        :disabled="refreshing"
        :aria-busy="refreshing"
        :aria-label="t(refreshing ? 'common.loading' : 'common.retry')"
        @click="row.retry"
      >
        <HomeRefreshIndicator :size="24" :busy="refreshing" />
      </button>
      <button v-else-if="showMoreAction && itemCount" @click="row.more">{{ t('mediaServer.seeAllPlain') }}</button>
    </div>
    <div v-if="row.loading && !itemCount" class="horizontal-row shelf-skeleton" aria-busy="true" :aria-label="t('common.loading')">
      <div v-for="slot in 8" :key="slot" class="media-card skeleton-card" :class="{ landscape: row.landscape, grouped: row.grouped }" aria-hidden="true">
        <div class="artwork skeleton-artwork" />
        <div v-if="showCardTitle" class="skeleton-line" />
        <div v-if="showCardTitle || row.key === 'resume'" class="skeleton-sub" />
      </div>
    </div>
    <div v-else-if="row.error && !itemCount" role="status" class="shelf-status shelf-error"><Ban :size="48" aria-hidden="true" /><strong>{{ t('mediaServer.sectionLoadFailed') }}</strong><span>{{ row.error }}</span></div>
    <div v-else-if="!itemCount" role="status" class="shelf-status">{{ t('libraryBrowse.empty') }}</div>
    <div v-else ref="cardsElement" class="horizontal-row">
      <div v-if="range.top" class="virtual-spacer" aria-hidden="true" :style="{ height: Math.max(0, range.top - geometry.gap) + 'px' }" />
      <div
        v-for="{ card, image, index } in visibleCards"
        :data-card-index="index"
        :key="card.key"
        class="media-card"
        role="button"
        tabindex="0"
        :draggable="reordering"
        :class="{ landscape: row.landscape, grouped: row.grouped }"
        :style="row.grouped ? categoryBannerStyle(card.title) : undefined"
        @dragstart="dragStart($event, card)"
        @dragover="reordering && $event.preventDefault()"
        @drop.prevent="dropCard($event, card)"
        @keydown.enter.self.prevent="activateCardFromKey($event, card)"
        @keydown.space.self.prevent="activateCardFromKey($event, card)"
        @click="clickCard($event, card)"
        @dblclick.stop="openMenu($event, card)"
        @contextmenu="openMenu($event, card)"
      >
        <div class="artwork">
          <input v-if="selection" type="checkbox" :checked="selection.includes(card.key)" :aria-label="card.title" tabindex="-1" style="position:absolute;top:8px;left:8px;z-index:4" @click.stop="activateCard(card)" />
          <MediaPosterPlaceholder v-if="!row.grouped" :kind="row.key === 'resume' ? 'resume' : row.key === 'music' ? 'music' : row.key === 'books' ? 'book' : 'film'" />
          <ServerArtwork v-if="card.homeArtwork" :home-source="card.homeArtwork" :alt="card.title" defer-until-visible />
          <img v-else-if="image" :key="image" :src="image" :alt="card.title" loading="lazy" decoding="async" @error="failedImages.add(image)" />
          <WatchedIndicator v-if="generalPreferences.watchIndicators && row.key !== 'resume' && card.posterMenu" corner :watched="card.posterMenu.watched" />
          <span v-if="generalPreferences.showFavoriteFlag && row.key !== 'resume' && card.posterMenu?.favorite" class="favorite-corner-badge" aria-hidden="true">♥</span>
          <PosterRatingBadge :rating="card.rating" :is-movie="card.posterMenu ? !card.posterMenu.tv : undefined" />
          <span v-if="row.key === 'resume'" class="resume-play" aria-hidden="true"><BpIcon name="play" size="sm" filled /></span>
          <progress v-if="row.key === 'resume' || generalPreferences.watchIndicators && (card.progress || 0) > 0" :aria-label="card.title" :value="card.progress || 0" max="100" />
          <span v-if="row.key === 'resume' && resumeTime(card)" class="resume-time">{{ resumeTime(card) }}</span>
          <div v-if="row.grouped" class="group-copy"><img v-if="categoryNetworkLogo(card.title) && !failedImages.has(categoryNetworkLogo(card.title)!)" class="group-logo" :class="{ 'network-logo-original': card.title.trim().toLowerCase() === 'netflix' }" :src="categoryNetworkLogo(card.title)" :alt="card.title" @error="failedImages.add(categoryNetworkLogo(card.title)!)" /><strong v-else class="group-title">{{ card.title }}</strong><span v-if="card.subtitle" class="group-subtitle">{{ card.subtitle }}</span></div>
          <span v-if="row.grouped" class="group-arrow" aria-hidden="true"><ChevronRight :size="22" /></span>
        </div>
        <div v-if="mode === 'list' && !row.grouped" class="list-information">
          <strong :title="card.title">{{ card.title }}</strong>
          <div class="list-metadata">
            <span v-if="card.rating != null" class="list-rating"><Star :size="13" fill="currentColor" />{{ card.rating.toFixed(1) }}</span>
            <span v-if="card.subtitle">{{ card.subtitle }}</span>
            <span v-if="resumeTime(card)" class="list-resume-time">{{ resumeTime(card) }}</span>
            <span v-if="(card.progress || 0) > 0 && !resumeTime(card)" class="list-resume-time">{{ Math.round(card.progress || 0) }}%</span>
            <span v-if="card.certification" class="classification">{{ card.certification }}</span>
          </div>
          <p class="list-overview">{{ card.overview || t('mediaServer.noOverview') }}</p>
          <div v-if="card.posterMenu" @click.stop @dblclick.stop @keydown.stop>
            <WatchedIndicator :watched="card.posterMenu.watched" @toggle="toggleWatched(card)" />
          </div>
        </div>
        <template v-else>
          <strong v-if="showCardTitle" :title="card.title">{{ card.title }}</strong>
          <small v-if="card.subtitle && (showCardTitle || row.key === 'resume')">{{ card.subtitle }}</small>
        </template>
      </div>
      <div v-if="range.bottom" class="virtual-spacer" aria-hidden="true" :style="{ height: Math.max(0, range.bottom - geometry.gap) + 'px' }" />
    </div>
    <Teleport to="body"><div v-if="menuCard?.posterMenu" class="home-poster-popup" :style="{ left: position.x + 'px', top: position.y + 'px' }" @click.stop><MediaPosterMenu :server="menuCard.posterMenu.server" :tv="menuCard.posterMenu.tv" :home-playlist-item="menuCard.posterMenu.homePlaylistItem" :series-item="menuCard.posterMenu.seriesItem" :continuing="menuCard.posterMenu.continuing" :watched="menuCard.posterMenu.watched" :favorite="menuCard.posterMenu.favorite" :disabled="menuCard.posterMenu.disabled" @action="action => { menuCard?.posterMenu?.action(action); closeMenu() }" /></div></Teleport>
  </section>
</template>

<style scoped>
.virtual-spacer { grid-column: 1 / -1; width: 100%; flex-shrink: 0; pointer-events: none; }
.home-poster-popup{position:fixed;z-index:1100;border:1px solid var(--color-border-3);border-radius:12px;box-shadow:0 8px 24px #0003;overflow:hidden}
.home-row { margin-bottom: 26px; contain: layout style; }
.resume-time { position: absolute; z-index: 3; left: 8px; bottom: 10px; padding: 3px 7px; border-radius: var(--bp-radius-xs); background: var(--bp-surface-scrim); color: var(--bp-text-on-media); font-size: var(--bp-type-supporting-size); font-variant-numeric: tabular-nums; }
.resume-play { position: absolute; inset: 0; margin: auto; width: 48px; height: 48px; border: 2px solid var(--bp-text-on-media); border-radius: 50%; display: grid; place-items: center; padding-left: 3px; box-sizing: border-box; color: var(--bp-text-on-media); font-size: 22px; background: var(--bp-surface-scrim); filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.4)); pointer-events: none; }
.row-heading { display: flex; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 14px; }
.shelf-status { min-height: 165px; display: flex; align-items: center; justify-content: center; gap: 12px; color: var(--color-text-3); }
.shelf-skeleton { pointer-events: none; overflow: hidden; }
.skeleton-card { cursor: default; }
.skeleton-artwork { background: var(--color-fill-2, rgba(128, 128, 136, 0.14)); }
.skeleton-line, .skeleton-sub { border-radius: 4px; background: var(--color-fill-2, rgba(128, 128, 136, 0.12)); }
.skeleton-line { width: 76%; height: 13px; margin-top: 8px; }
.skeleton-sub { width: 42%; height: 11px; margin-top: 4px; opacity: 0.72; }
.shelf-error { align-items: flex-start; flex-direction: column; padding: 28px; border-radius: 20px; background: var(--color-fill-2); overflow-wrap: anywhere; }
h2 { font-size: 19px; font-weight: 600; margin: 0; }
button { font: inherit; color: inherit; cursor: pointer; }
button:focus-visible { outline: var(--bp-stroke-focus) solid var(--bp-border-focus); outline-offset: 2px; }
.row-heading button { flex-shrink: 0; border: 0; background: transparent; color: var(--bp-brand-primary); font-size: var(--bp-type-supporting-size); font-weight: var(--bp-weight-semibold); }
.horizontal-row { display: flex; align-items: flex-start; gap: 24px; min-width: 0; max-width: 100%; overflow-x: auto; overscroll-behavior-x: contain; padding: 3px 0 10px; scrollbar-width: none; }
.horizontal-row::-webkit-scrollbar { display: none; }
.media-card { width: 110px; flex-shrink: 0; text-align: left; border: 0; background: transparent; padding: 0; }
.media-card { cursor: pointer; color: inherit; font: inherit; }
.media-card:focus-visible { outline: var(--bp-stroke-focus) solid var(--bp-border-focus); outline-offset: 2px; }
.list-information { grid-row: 1 / 3; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.list-information strong { margin: 0; font-size: 15px; max-width: 100%; }
.list-metadata { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--color-text-3); font-size: 12px; }
.list-rating { display: inline-flex; align-items: center; gap: 5px; }
.list-resume-time { font-variant-numeric: tabular-nums; color: var(--bp-brand-primary); font-weight: var(--bp-weight-medium); }
.classification { border: 1px solid currentColor; border-radius: 3px; padding: 0 3px; }
.list-overview { margin: 0; font-size: var(--bp-type-compact-size); line-height: 1.4; color: var(--bp-text-secondary); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.media-card.landscape { width: 280px; }
.artwork { height: 165px; position: relative; display: grid; place-items: center; border-radius: var(--bp-card-radius-md); overflow: hidden; background: var(--bp-surface-subtle); color: var(--bp-text-tertiary); }
.landscape .artwork { height: 158px; }
.artwork img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.artwork progress { position: absolute; z-index: 3; left: 0; bottom: 0; width: 100%; height: 5px; margin: 0; border: 0; appearance: none; -webkit-appearance: none; background: rgba(255, 255, 255, 0.32); pointer-events: none; }
.artwork progress::-webkit-progress-bar { background: rgba(255, 255, 255, 0.32); }
.artwork progress::-webkit-progress-value { background: var(--bp-brand-primary); }
.artwork progress::-moz-progress-bar { background: var(--bp-brand-primary); }
.media-card strong, .media-card small { display: block; margin-top: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; line-height: 16px; }
.media-card small { margin-top: 2px; color: var(--bp-text-secondary); font-size: 11px; }
.mode-grid .horizontal-row { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(var(--bp-grid-poster-min), 100%), 1fr)); gap: 24px; overflow: visible; }
.mode-grid .media-card { width: 100%; }
.mode-grid .artwork { height: auto; aspect-ratio: var(--bp-poster-ratio-portrait); }
.mode-grid .landscape .artwork { aspect-ratio: var(--bp-poster-ratio-landscape); }
.mode-list .horizontal-row { flex-direction: column; gap: 0; overflow: visible; }
.mode-list .media-card { width: 100%; display: grid; grid-template-columns: var(--bp-thumb-list-landscape-w) minmax(0, 1fr); grid-template-rows: auto auto; align-items: center; gap: 8px 18px; padding: 14px 0; border-bottom: 1px solid var(--bp-border-subtle); }
.mode-list .artwork { grid-row: 1 / 3; width: var(--bp-thumb-list-portrait-w); height: 120px; border-radius: var(--bp-card-radius-sm); }
.mode-list .landscape .artwork { width: var(--bp-thumb-list-landscape-w); height: 90px; }
.mode-list strong { align-self: end; }
.mode-list .list-information strong { align-self: auto; }
.mode-list small { align-self: start; }
.mode-grid:has(.landscape) .horizontal-row { grid-template-columns: repeat(auto-fill, minmax(var(--bp-grid-landscape-min), 1fr)); }
.mode-list .media-card:not(.landscape) { grid-template-columns: var(--bp-thumb-list-portrait-w) minmax(0, 1fr); }
.playlist-reordering .media-card { cursor: grab; animation: playlist-card-jiggle .18s ease-in-out infinite alternate; }
.playlist-reordering .media-card:nth-child(even) { animation-direction: alternate-reverse; }
.playlist-reordering .media-card:active { cursor: grabbing; }
@keyframes playlist-card-jiggle { from { transform: rotate(-1.5deg); } to { transform: rotate(1.5deg); } }
@media (prefers-reduced-motion: reduce) { .playlist-reordering .media-card { animation: none; } }
.grouped .artwork { background: linear-gradient(110deg, var(--banner-start), var(--banner-end)); border: 1px solid #ffffff35; border-radius: 18px; }
.grouped .artwork img { object-position: 75% center; mask-image: linear-gradient(90deg, transparent, #000 60%); }
.grouped .artwork::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, var(--banner-start) 0%, transparent 78%); pointer-events: none; }
.grouped .group-copy { position: absolute; z-index: 2; left: 28px; right: 84px; top: 50%; transform: translateY(-50%); color: white; }
.media-card .group-title { margin: 0; font-size: clamp(24px, 3vw, 38px); font-weight: 700; line-height: 1.2; text-align: left; white-space: normal; text-wrap: balance; text-shadow: 0 2px 8px #0005; }
.group-subtitle { display: block; margin-top: 10px; font-size: 14px; line-height: 1.4; color: #ffffffd9; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.group-arrow { position: absolute; z-index: 2; right: 24px; top: 50%; transform: translateY(-50%); display: grid; place-items: center; width: 38px; height: 38px; color: white; background: #ffffff26; border: 1px solid #ffffff35; border-radius: 50%; }
.media-card.grouped:focus-visible { outline: 3px solid var(--color-primary-light-4, #88baff); outline-offset: 4px; border-radius: 18px; }
.grouped:hover .group-arrow { background: #ffffff40; }
.mode-list .media-card.grouped { display: block; padding: 0; border: 0; }
.mode-list .grouped .artwork { width: 100%; height: clamp(132px, 17vw, 164px); aspect-ratio: auto; }
.mode-list:has(.grouped) .horizontal-row { gap: 14px; }
.home-category-row .horizontal-row { gap: 20px; }
.home-category-row .media-card.landscape { width: 240px; }
.home-category-row .grouped .artwork { box-sizing: border-box; height: auto; aspect-ratio: 16 / 9; }
.home-category-row .grouped .group-copy { left: 20px; right: 60px; }
.home-category-row .media-card .group-title { font-size: clamp(20px, 2.5vw, 32px); }
.home-category-row .grouped .group-arrow { right: 16px; width: 32px; height: 32px; }
@media (max-width: 700px) {
  .mode-list .grouped .artwork { height: 145px; }
  .media-card .group-title { font-size: 20px; }
}
@media (max-width: 600px) {
  .grouped .group-copy { left: 18px; right: 64px; }
  .grouped .group-arrow { right: 16px; width: 32px; height: 32px; }
  .group-subtitle { font-size: 12px; }
}
</style>

<style scoped>
.media-card .group-copy .group-logo { position: static; width: min(230px, 48vw); max-width: 100%; height: 64px; object-fit: contain; object-position: left center; filter: brightness(0) invert(1); mask-image: none; }
</style>

<style scoped>
.network-logo-original { filter: none !important; }
.favorite-corner-badge { position: absolute; left: 7px; bottom: 7px; z-index: 3; color: #ff4f96; font-size: 13px; line-height: 1; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.55); pointer-events: none; }
</style>

<style scoped>
@media (max-width: 600px) {
  .media-card .group-copy .group-logo { width: 120px; height: 40px; }
}
</style>
