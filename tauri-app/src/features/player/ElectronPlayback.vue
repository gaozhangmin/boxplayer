<script setup lang="ts">
import { dolbyOutput } from './dolbyOutput'
import SubtitleTrackSelect from './SubtitleTrackSelect.vue'
import { usePlaybackQuality } from './usePlaybackQuality'
import { useTrickplayPreview } from './trickplay'
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type CSSProperties } from 'vue'
import { Captions, Check, ChevronLeft, ChevronRight, Flag, Gauge, ListVideo, ListEnd, Maximize2, MessageSquare, Minimize2, Monitor, Pause, PictureInPicture2, Play, RectangleHorizontal, RotateCcw, RotateCw, Settings, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-vue-next'
import BpTooltip from '@/components/bp/BpTooltip.vue'
import { useI18n } from '@/lib/i18n'
import { toSimplified, toTraditional } from 'chinese-simple2traditional'
import { useSettingsStore } from '@/stores/settings'
import { asAppError, nativeCall, playerControl } from '@/platform/native'
import type { PlayerSnapshot, PlayerTrack } from '@/platform/contracts'
import { formatTime } from './formatTime'
import { sameTimeline, targetsTimeline, timelineArgument } from './timelineTarget'
import PlaybackSettings from './ElectronPlaybackSettings.vue'
import PlaybackQueue from './PlaybackQueue.vue'
import type { QueueAction } from './usePlayer'
import SkipDialog from './PlaybackSkipDialog.vue'
import { aspectRatios, defaultSubtitleStyle, defaultTuning, playbackSpeeds, type DanmakuPresentation, type PlaybackPanelRequest, type PlaybackTab, type PlaybackTuning, type SubtitleStyle, type VideoFilter } from './electronPlaybackModel'
import './electronPlayback.css'

const passthrough = computed(() => dolbyOutput(props.snapshot.audioOutputFormat))
const props = defineProps<{
  snapshot: PlayerSnapshot
  visible: boolean
  fullscreen: boolean
  mini?: boolean
  danmaku: DanmakuPresentation
  danmakuEnabled: boolean
  hardwareDecode?: boolean
  defaultAudioDelay?: number
  defaultSubtitleDelay?: number
  defaultSubtitlePosition?: number
  defaultSubtitleSize?: number
  defaultSubtitleFont?: string
  defaultSubtitleColor?: string
  skipIntro?: number
  skipOutro?: number
  settingsRequest?: number
  loopOne?: boolean
}>()
const emit = defineEmits<{
  navigateQueue: [action: QueueAction, value: number | undefined, origin: PlayerSnapshot]
  error: [message: string]
  activity: []
  pinned: [value: boolean]
  fullscreen: []
  mini: []
  addSubtitle: []
  searchSubtitle: []
  matchDanmaku: []
  danmakuSetting: [key: keyof DanmakuPresentation, value: number]
  showDanmaku: [enabled: boolean]
  toggleMute: []
  toggleLoop: []
  preferenceEdited: [key: 'audioDelay' | 'subtitleDelay' | 'subtitlePosition', value: number]
  nativeSubtitleStyle: [key: 'font' | 'size' | 'color', value: string | number]
  resetNativeSubtitleStyle: []
  panelChange: [open: boolean]
}>()
const { t } = useI18n()

const tuning = ref(defaultTuning())
const menu = ref<'more' | 'volume' | 'speed' | 'aspect' | 'quality' | 'queue' | 'subtitles' | null>(null)
const surface = ref<HTMLElement>()
let layerTrigger: HTMLElement | null = null
function focusWithin(selector: string) {
  void nextTick(() => surface.value?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }))
}
function returnToTrigger() {
  void nextTick(() => {
    if (!menu.value && !panel.value && !skipOpen.value && layerTrigger?.isConnected) layerTrigger.focus({ preventScroll: true })
  })
}
const hasQueue = computed(() => props.snapshot.queueLength >= 2)
watch(hasQueue, available => {
  if (!available && menu.value === 'queue') menu.value = null
})
const panel = ref<PlaybackTab | 'chapters' | null>(null)
watch(panel, next => emit('panelChange', Boolean(next)), { immediate: true })
const skipOpen = ref(false)
const introEnabled = ref(false)
const outroEnabled = ref(false)
const introSeconds = ref(0)
const outroSeconds = ref(0)
let introApplied = false
let outroApplied = false
const previewSeek = ref<number | null>(null)
const hoverSeek = ref<{ time: number; percent: number } | null>(null)
let scrubTarget: PlayerSnapshot | undefined
let scrubPointerId: number | null = null
const seekKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])
const trickplayPreview = useTrickplayPreview(computed(() => props.snapshot), previewSeek)
const position = computed(() => previewSeek.value ?? props.snapshot.position)
const playing = computed(() => props.snapshot.state === 'playing')
const loaded = computed(() => playing.value || props.snapshot.state === 'paused' || props.snapshot.state === 'ended')
const progress = computed(() => props.snapshot.duration > 0 ? Math.max(0, Math.min(100, position.value / props.snapshot.duration * 100)) : 0)
const diskStripe = computed(() => {
  const { duration, cachedRanges } = props.snapshot
  if (!(duration > 0) || !cachedRanges?.length) return 'none'
  const stops = cachedRanges.flatMap(([start, end]) => {
    const left = Math.max(0, start / duration * 100)
    const right = Math.min(100, end / duration * 100)
    return right > left ? [`transparent ${left}%, #40d9d4 ${left}% ${right}%, transparent ${right}%`] : []
  })
  return stops.length ? `linear-gradient(to right, ${stops.join(', ')})` : 'none'
})
const buffered = computed(() => props.snapshot.duration > 0 ? Math.max(progress.value, Math.min(100, (props.snapshot.bufferedPosition ?? position.value) / props.snapshot.duration * 100)) : progress.value)
const chapters = computed(() => props.snapshot.chapters ?? [])
const selectedChapter = computed(() => chapters.value.reduce((selected, chapter, index) => chapter.start <= props.snapshot.position ? index : selected, -1))
const videoTracks = computed(() => props.snapshot.tracks.filter(track => track.kind === 'video' && !track.albumart))
const currentResolution = computed(() => {
  const { videoWidth, videoHeight } = props.snapshot
  return videoWidth > 0 && videoHeight > 0 ? `${videoWidth} × ${videoHeight}` : ''
})
const { qualities: cloudQualities, loading: qualityLoading, changing: qualityChanging, error: qualityError, selected: selectedQuality, select: switchCloudQuality } =
  usePlaybackQuality(computed(() => menu.value === 'quality'), computed(() => props.snapshot))
function videoTrackLabel(track: PlayerTrack) {
  const resolution = track.width && track.height ? `${track.width} × ${track.height}` : ''
  return [track.title || `视频轨道 ${track.id}`, resolution].filter(Boolean).join(' · ')
}

function switchPanel(next: typeof panel.value) {
  menu.value = null
  panel.value = panel.value === next ? null : next
}
function toggleMenu(next: 'more' | 'volume' | 'quality' | 'queue' | 'subtitles', event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) layerTrigger = event.currentTarget
  panel.value = null
  menu.value = menu.value === next ? null : next
  emit('activity')
}
function openSkip() {
  menu.value = null
  skipOpen.value = true
}
watch(menu, (next, previous) => {
  if (next === 'queue') focusWithin('.electron-queue-scroll')
  else if (next === 'volume') focusWithin('.electron-volume-menu input')
  else if (next === 'more' && (previous === 'aspect' || previous === 'speed')) focusWithin('[data-submenu="' + previous + '"]')
  else if (next) focusWithin('.electron-options-menu button:not(:disabled), .electron-options-menu select:not(:disabled)')
  else if (!panel.value && !skipOpen.value) returnToTrigger()
}, { flush: 'post' })
watch(panel, (next, previous) => {
  if (next && !previous) focusWithin('.electron-playback-panel-header button')
  else if (!next && previous && !menu.value && !skipOpen.value) returnToTrigger()
}, { flush: 'post' })
watch(skipOpen, open => { if (!open) returnToTrigger() })
watch(() => props.settingsRequest, () => {
  layerTrigger = surface.value?.querySelector<HTMLElement>('[data-playback-options]') ?? null
  switchPanel('video')
})
watch([menu, panel, skipOpen, previewSeek], ([activeMenu, activePanel, skipping, seeking]) => emit('pinned', Boolean(activeMenu || activePanel || skipping || seeking !== null)))

async function act(action: string, value?: number, id?: number, target = props.snapshot) {
  const timeline = targetsTimeline(action)
  const isCurrent = () => timeline
    ? sameTimeline(target, props.snapshot)
    : target.sessionId === props.snapshot.sessionId && target.itemId === props.snapshot.itemId
  if (!isCurrent()) return false
  try {
    if (timeline) await playerControl(target.sessionId, action, value, id, target)
    else await playerControl(target.sessionId, action, value, id)
    return isCurrent()
  } catch (cause) {
    if (isCurrent()) emit('error', asAppError(cause).message)
    return false
  }
}
async function setNative(setting: PlaybackPanelRequest) {
  const target = props.snapshot
  const streamSpecific = setting.kind === 'videoTrack' || setting.kind === 'crop'
  const isCurrent = () => streamSpecific
    ? sameTimeline(target, props.snapshot)
    : target.sessionId === props.snapshot.sessionId && target.itemId === props.snapshot.itemId
  try {
    await nativeCall('player_panel_set', {
      sessionId: target.sessionId, setting, ...timelineArgument(streamSpecific ? target.timelineRevision : undefined),
    })
    return isCurrent()
  } catch (cause) {
    if (isCurrent()) emit('error', asAppError(cause).message)
    return false
  }
}
function seek(value: number) {
  previewSeek.value = null
  return act('seek', Math.max(0, Math.min(props.snapshot.duration, value)))
}
const numeric = (event: Event) => Number((event.target as HTMLInputElement).value)

function beginPointerScrub(event: PointerEvent) {
  if (event.button !== 0 || scrubPointerId !== null) return
  scrubPointerId = event.pointerId
  scrubTarget = props.snapshot
}
function beginKeyboardScrub(event: KeyboardEvent) {
  if (!seekKeys.has(event.key)) return
  if (scrubPointerId !== null) {
    event.preventDefault()
    return
  }
  scrubTarget = props.snapshot
}
function endPointerScrub(event: PointerEvent) {
  if (event.pointerId !== scrubPointerId) return
  scrubPointerId = null
  if (event.type === 'pointercancel') cancelScrub()
}
function cancelActivePointerScrub() {
  if (scrubPointerId !== null) cancelScrub()
}
onMounted(() => {
  window.addEventListener('pointerup', endPointerScrub, true)
  window.addEventListener('pointercancel', endPointerScrub, true)
  window.addEventListener('blur', cancelActivePointerScrub)
})
onUnmounted(() => {
  window.removeEventListener('pointerup', endPointerScrub, true)
  window.removeEventListener('pointercancel', endPointerScrub, true)
  window.removeEventListener('blur', cancelActivePointerScrub)
})
function cancelScrub() {
  scrubPointerId = null
  scrubTarget = undefined
  previewSeek.value = null
}
function scrub(event: Event) {
  scrubTarget ??= props.snapshot
  if (sameTimeline(scrubTarget, props.snapshot)) previewSeek.value = numeric(event)
}
function commitScrub(event: Event) {
  const target = scrubTarget
  cancelScrub()
  if (target && sameTimeline(target, props.snapshot)) void seek(numeric(event))
}
function onProgressHover(event: PointerEvent) {
  const duration = props.snapshot.duration
  const el = event.currentTarget as HTMLInputElement | null
  if (!el || duration <= 0) { hoverSeek.value = null; return }
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  hoverSeek.value = { time: ratio * duration, percent: ratio * 100 }
}
function clearProgressHover() {
  hoverSeek.value = null
}
const hasActiveSubtitle = computed(() => trackId('subtitle') >= 0 || trackId('subtitleSecondary') >= 0)
const hasActivePlaybackIndicator = computed(() => Math.abs((props.snapshot.speed || 1) - 1) > 0.001 || props.danmakuEnabled || props.loopOne)

function trackId(kind: string) {
  if (kind === 'subtitleSecondary') return props.snapshot.captions?.secondaryId ?? -1
  return props.snapshot.tracks.find(track => track.selected && track.kind === (kind === 'subtitle' ? 'sub' : kind) &&
    (kind !== 'subtitle' || track.id !== props.snapshot.captions?.secondaryId))?.id ?? -1
}
const bitmap = computed<[boolean, boolean]>(() => (['subtitle', 'subtitleSecondary'] as const).map(kind =>
  /pgs|dvd|dvb|vobsub|xsub/i.test(props.snapshot.tracks.find(track => track.kind === 'sub' && track.id === trackId(kind))?.codec ?? ''),
) as [boolean, boolean])
const overlays = computed<[boolean, boolean]>(() => [0, 1].map(index => {
  const style = tuning.value.subtitles[index as 0 | 1]
  return !bitmap.value[index] && (tuning.value.customSubtitle || style.opacity !== 100 || style.conversion !== 0)
}) as [boolean, boolean])

const convertText = (index: 0 | 1, text: string) => {
  const conversion = tuning.value.subtitles[index].conversion
  return conversion === 1 ? toSimplified(text) : conversion === 2 ? toTraditional(text) : text
}
const caption = (index: 0 | 1) => {
  const text = (index ? props.snapshot.captions?.secondary : props.snapshot.captions?.primary) || ''
  return convertText(index, text)
}
const bilingualCaption = computed<[string, string] | null>(() => {
  const pair = props.snapshot.captions?.primaryBilingual
  if (!pair) return null
  return [convertText(0, pair[0]), pair[1]]
})
const playerSettings = useSettingsStore()
const aiTranslatedOnTop = computed(() => playerSettings.value.playbackPreferences?.aiSubtitleTranslatedOnTop ?? true)
function captionStyle(index: 0 | 1): CSSProperties {
  const state = tuning.value
  const style = state.subtitles[index]
  const custom = state.customSubtitle
  const fontSize = props.defaultSubtitleSize ?? 55
  return {
    ...(index ? { top: `${Math.min(96, 2 + state.secondarySubtitlePosition)}%` } : { bottom: `${Math.max(2, 100 - state.subtitlePosition)}%` }),
    opacity: style.opacity / 100,
    fontFamily: custom ? style.font : props.defaultSubtitleFont || 'sans-serif',
    fontSize: `clamp(12px, ${fontSize * state.subtitleScale / 1080}vh, 160px)`,
    fontWeight: custom && style.bold ? 'bold' : undefined,
    fontStyle: custom && style.italic ? 'italic' : undefined,
    color: custom ? style.color : props.defaultSubtitleColor || '#fff',
    backgroundColor: custom ? style.background : 'transparent',
    WebkitTextStroke: `${custom ? style.borderSize : 1}px ${custom ? style.border : '#000'}`,
    textShadow: custom && style.shadowSize > 0 ? `${style.shadowSize}px ${style.shadowSize}px ${style.shadowSize}px ${style.shadow}` : undefined,
  }
}
watch([() => props.snapshot.sessionId, () => props.snapshot.itemId, loaded, () => overlays.value.join(',')], ([,, ready]) => {
  if (ready) void setNative({ kind: 'subtitleVisibility', value: [!overlays.value[0], !overlays.value[1]] })
})
watch(() => props.snapshot, current => {
  if (scrubTarget && !sameTimeline(scrubTarget, current)) previewSeek.value = null
})
watch(() => props.snapshot.sessionId, () => {
  introApplied = false
  outroApplied = false
  tuning.value.audioDelay = props.defaultAudioDelay ?? 0
  tuning.value.subtitleDelay = props.defaultSubtitleDelay ?? 0
  tuning.value.subtitlePosition = props.defaultSubtitlePosition ?? 100
  tuning.value.hardwareDecode = props.hardwareDecode ?? true
  tuning.value.crop = 'no'
  tuning.value.secondarySubtitleDelay = 0
  tuning.value.secondarySubtitlePosition = 0
}, { immediate: true })
watch([() => props.defaultAudioDelay, () => props.defaultSubtitleDelay, () => props.defaultSubtitlePosition, () => props.hardwareDecode], ([audio, subtitle, vertical, hardware]) => {
  tuning.value.audioDelay = audio ?? 0
  tuning.value.subtitleDelay = subtitle ?? 0
  tuning.value.subtitlePosition = vertical ?? 100
  tuning.value.hardwareDecode = hardware ?? true
})
watch([() => props.skipIntro, () => props.skipOutro], ([intro, outro]) => {
  introSeconds.value = intro ?? 0
  outroSeconds.value = outro ?? 0
  introEnabled.value = Boolean(intro)
  outroEnabled.value = Boolean(outro)
}, { immediate: true })
watch([introEnabled, introSeconds], () => { introApplied = false })
watch([outroEnabled, outroSeconds], () => { outroApplied = false })
watch([() => props.snapshot.position, playing], ([current, running]) => {
  const duration = props.snapshot.duration
  if (!running || skipOpen.value || duration <= 0) return
  if (introEnabled.value && !introApplied && introSeconds.value > 0 && introSeconds.value < duration && current < introSeconds.value) {
    introApplied = true
    void seek(introSeconds.value)
  }
  if (outroEnabled.value && !outroApplied && outroSeconds.value > 0 && outroSeconds.value < duration && current >= duration - outroSeconds.value) {
    outroApplied = true
    if (props.snapshot.queueIndex + 1 < props.snapshot.queueLength) void act('next')
    else void seek(duration)
  }
})
const serverTrackBusy = ref(false)
let serverTrackRequest = 0
watch([() => props.snapshot.sessionId, () => props.snapshot.itemId, () => props.snapshot.sourceId], () => {
  serverTrackRequest++
  serverTrackBusy.value = false
})
async function setServerTrack(kind: 'audio' | 'subtitle', index: number) {
  if (serverTrackBusy.value || props.snapshot.state === 'loading') return
  const { sessionId, itemId, timelineRevision, serverPlayback } = props.snapshot
  const current = kind === 'audio' ? serverPlayback?.audioStreamIndex : serverPlayback?.subtitleStreamIndex
  if (current === index) return
  const request = ++serverTrackRequest
  serverTrackBusy.value = true
  try {
    await nativeCall('player_set_server_track', {
      sessionId, itemId, ...timelineArgument(timelineRevision), track: { kind, index },
    })
  } catch (cause) {
    if (request === serverTrackRequest) emit('error', asAppError(cause).message)
  } finally {
    if (request === serverTrackRequest) serverTrackBusy.value = false
  }
}
async function setTrack(kind: 'audio' | 'subtitle' | 'subtitleSecondary', id: number) {
  const target = props.snapshot
  if (kind === 'subtitleSecondary' && id >= 0 && id === trackId('subtitle')) {
    if (!(await act('subtitle', undefined, -1, target))) return
  }
  if (kind === 'subtitle' && id >= 0 && id === trackId('subtitleSecondary')) {
    if (!(await act('subtitleSecondary', undefined, -1, target))) return
  }
  await act(kind, undefined, id, target)
}
async function tune(key: keyof PlaybackTuning, value: string | number | boolean) {
  let applied = true
  switch (key) {
    case 'aspect': applied = await act('aspect', aspectRatios.find(item => item.value === value)?.ratio ?? -1); break
    case 'zoom': applied = await act('zoom', Math.log2(Number(value))); break
    case 'audioDelay': applied = await act('audioDelay', Number(value)); break
    case 'subtitleDelay': applied = await act('subDelay', Number(value)); break
    case 'subtitleScale': applied = await setNative({ kind: key, value: Number(value) / 100 }); break
    case 'secondarySubtitleDelay':
    case 'secondarySubtitlePosition': {
      const { sessionId, itemId } = props.snapshot
      try {
        await nativeCall('player_subtitle_appearance', {
          sessionId,
          key: key === 'secondarySubtitleDelay' ? 'secondary-sub-delay' : 'secondary-sub-pos',
          value: String(value),
        })
        applied = sessionId === props.snapshot.sessionId && itemId === props.snapshot.itemId
      } catch (cause) {
        if (sessionId === props.snapshot.sessionId && itemId === props.snapshot.itemId) emit('error', asAppError(cause).message)
        applied = false
      }
      break
    }
    case 'subtitlePosition':
    case 'crop':
    case 'rotation':
    case 'hardwareDecode':
    case 'deinterlace':
    case 'toneMapping':
    case 'pgsAspect': applied = await setNative({ kind: key, value }); break
    case 'customSubtitle': break
    default: return
  }
  if (!applied) return
  Object.assign(tuning.value, { [key]: value })
  if (key === 'audioDelay' || key === 'subtitleDelay' || key === 'subtitlePosition') emit('preferenceEdited', key, Number(value))
}
async function applyFilter(key: VideoFilter, value: number) {
  if (await act(key, value)) tuning.value.filters[key] = value
}
let equalizerUpdates = Promise.resolve()
function applyEqualizer(index: number, value: number) {
  const sessionId = props.snapshot.sessionId
  equalizerUpdates = equalizerUpdates.then(async () => {
    if (sessionId !== props.snapshot.sessionId) return
    const next = [...tuning.value.equalizer]
    next[index] = value
    if (await setNative({ kind: 'equalizer', value: next })) tuning.value.equalizer = next
  })
}
function applyStyle(index: 0 | 1, key: keyof SubtitleStyle, value: string | number | boolean) {
  Object.assign(tuning.value.subtitles[index], { [key]: value })
}
function resetStyle(index: 0 | 1) {
  const { opacity, conversion } = tuning.value.subtitles[index]
  tuning.value.subtitles[index] = { ...defaultSubtitleStyle(), opacity, conversion }
}
async function addAudio() {
  const target = props.snapshot
  try {
    await nativeCall('player_panel_add_track', { sessionId: target.sessionId, ...timelineArgument(target.timelineRevision), audio: true })
  } catch (cause) {
    if (sameTimeline(target, props.snapshot)) emit('error', asAppError(cause).message)
  }
}
function openSearch(kind: 'subtitle' | 'danmaku') {
  panel.value = null
  if (kind === 'subtitle') emit('searchSubtitle')
  else emit('matchDanmaku')
}
function closeLayer(event?: KeyboardEvent) {
  if (skipOpen.value) {
    event?.stopPropagation()
    skipOpen.value = false
    return true
  }
  if (!menu.value && !panel.value) return false
  event?.stopPropagation()
  if (menu.value === 'aspect' || menu.value === 'speed') menu.value = 'more'
  else if (menu.value) menu.value = null
  else panel.value = null
  return true
}
defineExpose({ closeLayer, hasActiveLayer: () => Boolean(menu.value || panel.value || skipOpen.value) })
</script>

<template>
  <div ref="surface" class="electron-playback" @keydown.esc="closeLayer">
    <div v-for="index in ([0, 1] as const)" v-show="overlays[index] && (index === 0 && bilingualCaption ? true : caption(index))" :key="index" class="electron-caption" :style="captionStyle(index)" aria-hidden="true">
      <template v-if="index === 0 && bilingualCaption">
        <template v-if="aiTranslatedOnTop">
          <span class="electron-caption-translated">{{ bilingualCaption[0] }}</span>
          <span class="electron-caption-original">{{ bilingualCaption[1] }}</span>
        </template>
        <template v-else>
          <span class="electron-caption-original">{{ bilingualCaption[1] }}</span>
          <span class="electron-caption-translated">{{ bilingualCaption[0] }}</span>
        </template>
      </template>
      <template v-else>{{ caption(index) }}</template>
    </div>
    <div v-if="menu" class="electron-playback-dismiss" @click="menu = null"></div>
    <div v-show="visible || !playing || menu || panel" class="electron-playback-controls" :class="{ 'electron-panel-open': panel }" @mouseenter="emit('activity')">
      <div class="electron-playback-controller">
        <div class="electron-playback-buttons">
          <span v-if="passthrough" title="原码直通，请用音响控制音量">{{ passthrough }}</span>
          <div v-else class="electron-volume-anchor">
            <BpTooltip :title="`${t('volume')} (M)`" placement="top" :delay="250">
              <button class="electron-icon" :aria-label="t('volume')" type="button" :aria-expanded="menu === 'volume'" @click="toggleMenu('volume', $event)"><VolumeX v-if="snapshot.volume === 0" :size="19" :stroke-width="1.75" /><Volume2 v-else :size="19" :stroke-width="1.75" /></button>
            </BpTooltip>
            <div v-if="menu === 'volume'" class="electron-volume-menu">
              <button type="button" :aria-pressed="snapshot.volume === 0" @click="emit('toggleMute')">{{ snapshot.volume === 0 ? t('playerUnmute') : t('playerMuted') }}</button>
              <input :aria-label="t('volume')" type="range" min="0" max="100" :value="snapshot.volume" @input="act('volume', numeric($event))" />
              <span>{{ Math.round(snapshot.volume) }}%</span>
            </div>
          </div>
          <div class="electron-transport">
            <BpTooltip :title="t('playerPrevTrack')" placement="top" :delay="250">
              <button class="electron-icon" :aria-label="t('playerPrevTrack')" type="button" :disabled="snapshot.queueIndex <= 0" @click="emit('navigateQueue', 'previous', undefined, snapshot)"><SkipBack :size="20" :stroke-width="1.75" fill="currentColor" /></button>
            </BpTooltip>
            <BpTooltip :title="`${t('playerRewind10')} (←)`" placement="top" :delay="250">
              <button class="electron-icon" :aria-label="t('playerRewind10')" type="button" :disabled="snapshot.duration <= 0" @click="act('seekRelative', -10)"><RotateCcw :size="20" :stroke-width="1.75" /></button>
            </BpTooltip>
            <BpTooltip :title="`${playing ? t('pause') : t('resume')} (Space)`" placement="top" :delay="250">
              <button class="electron-icon electron-play-btn" :aria-label="playing ? t('pause') : t('resume')" type="button" @click="act('pause', playing ? 1 : 0)"><Pause v-if="playing" :size="22" :stroke-width="1.75" fill="currentColor" /><Play v-else :size="22" :stroke-width="1.75" fill="currentColor" /></button>
            </BpTooltip>
            <BpTooltip :title="`${t('playerForward10')} (→)`" placement="top" :delay="250">
              <button class="electron-icon" :aria-label="t('playerForward10')" type="button" :disabled="snapshot.duration <= 0" @click="act('seekRelative', 10)"><RotateCw :size="20" :stroke-width="1.75" /></button>
            </BpTooltip>
            <BpTooltip :title="t('playerNextTrack')" placement="top" :delay="250">
              <button class="electron-icon" :aria-label="t('playerNextTrack')" type="button" :disabled="snapshot.queueIndex + 1 >= snapshot.queueLength" @click="emit('navigateQueue', 'next', undefined, snapshot)"><SkipForward :size="20" :stroke-width="1.75" fill="currentColor" /></button>
            </BpTooltip>
          </div>
          <div class="electron-window-actions">
            <BpTooltip v-if="hasQueue" :title="t('playerPlaylist')" placement="top" :delay="250">
              <button class="electron-icon electron-queue-toggle" :aria-label="t('playerPlaylist')" type="button" aria-haspopup="listbox" :aria-expanded="menu === 'queue'" @click="toggleMenu('queue', $event)"><ListEnd :size="19" :stroke-width="1.75" /></button>
            </BpTooltip>
            <PlaybackQueue v-if="menu === 'queue'" :items="snapshot.queue" :current-index="snapshot.queueIndex" @select="emit('navigateQueue', 'queue', $event, snapshot)" />
            <BpTooltip :title="t('playerQuality')" placement="top" :delay="250">
              <button class="electron-icon" :aria-label="t('playerQuality')" type="button" :aria-expanded="menu === 'quality'" @click="toggleMenu('quality', $event)"><Monitor :size="19" :stroke-width="1.75" /></button>
            </BpTooltip>
            <BpTooltip :title="`${t('playerSubtitleTrack')} (S)`" placement="top" :delay="250">
              <button class="electron-icon" :aria-label="t('playerSubtitleTrack')" type="button" :aria-expanded="menu === 'subtitles'" @click="toggleMenu('subtitles', $event)"><Captions :size="19" :stroke-width="1.75" /><span v-if="hasActiveSubtitle" class="electron-icon-dot" aria-hidden="true" /></button>
            </BpTooltip>
            <BpTooltip :title="t('playerOptions')" placement="top" :delay="250">
              <button class="electron-icon" data-playback-options :aria-label="t('playerOptions')" type="button" :aria-expanded="menu === 'more' || menu === 'speed' || menu === 'aspect'" @click="toggleMenu('more', $event)"><Settings :size="19" :stroke-width="1.75" /><span v-if="hasActivePlaybackIndicator" class="electron-icon-dot" aria-hidden="true" /></button>
            </BpTooltip>
            <BpTooltip :title="t('playerPip')" placement="top" :delay="250">
              <button class="electron-icon" :aria-label="t('playerPip')" type="button" :aria-pressed="Boolean(mini)" @click="emit('mini')"><PictureInPicture2 :size="19" :stroke-width="1.75" /></button>
            </BpTooltip>
            <BpTooltip :title="`${fullscreen ? t('playerExitFullScreen') : t('fullScreen')} (F)`" placement="top" :delay="250">
              <button class="electron-icon" :aria-label="fullscreen ? t('playerExitFullScreen') : t('fullScreen')" type="button" @click="emit('fullscreen')"><Minimize2 v-if="fullscreen" :size="19" :stroke-width="1.75" /><Maximize2 v-else :size="19" :stroke-width="1.75" /></button>
            </BpTooltip>
          </div>
          <section v-if="menu === 'subtitles'" class="electron-options-menu electron-subtitle-popover" :aria-label="t('playerSubtitleTrack')">
            <h2>{{ t('playerSubtitleTrack') }}</h2>
            <SubtitleTrackSelect :snapshot="snapshot" @track="setTrack" />
            <button type="button" @click="menu = null; emit('addSubtitle')">{{ t('playerLoadSubtitle') }}</button>
          </section>
          <div v-else-if="menu && menu !== 'volume' && menu !== 'queue'" class="electron-options-menu" :aria-label="menu === 'quality' ? t('playerQualityOptions') : t('playerOptions')">
            <template v-if="menu === 'quality'">
              <p class="electron-quality-resolution">{{ currentResolution ? `当前画质 · ${currentResolution}` : '等待视频信息' }}</p>
              <p v-if="qualityLoading || qualityChanging" class="electron-quality-resolution" role="status">{{ qualityChanging ? '正在切换画质' : '正在获取画质' }}</p>
              <p v-if="qualityError" class="electron-quality-resolution" role="alert">{{ qualityError }}</p>
              <div v-if="cloudQualities.length" class="electron-quick-options">
                <button v-for="quality in cloudQualities" :key="quality.id" type="button" :aria-pressed="quality.id === selectedQuality" :disabled="qualityChanging || !loaded" @click="switchCloudQuality(quality.id)"><span>{{ quality.label }}</span><Check v-if="quality.id === selectedQuality" :size="16" :stroke-width="1.75" /></button>
              </div>
              <div v-if="videoTracks.length > 1 && !qualityLoading" class="electron-quick-options" aria-label="视频轨道">
                <p v-if="cloudQualities.length" class="electron-quality-resolution">视频轨道</p>
                <button v-for="track in videoTracks" :key="track.id" type="button" :aria-pressed="track.selected" :disabled="!loaded" @click="setNative({ kind: 'videoTrack', value: track.id })"><span>{{ videoTrackLabel(track) }}</span><Check v-if="track.selected" :size="16" :stroke-width="1.75" /></button>
              </div>
              <p v-else-if="currentResolution && !qualityLoading && !qualityError && !cloudQualities.length" class="electron-playback-empty electron-quality-resolution">此来源仅提供当前画质</p>
            </template>
            <template v-else-if="menu === 'more'">
              <button type="button" @click="switchPanel('video')"><Settings :size="16" :stroke-width="1.75" /><span>{{ t('playerPlaybackSettings') }}</span></button>
              <button type="button" @click="switchPanel('subtitle')"><Captions :size="16" :stroke-width="1.75" /><span>{{ t('playerSubtitles') }}</span><ChevronRight :size="16" :stroke-width="1.75" /></button>
              <button type="button" @click="switchPanel('danmaku')"><MessageSquare :size="16" :stroke-width="1.75" /><span>{{ t('playerDanmaku') }}</span><ChevronRight :size="16" :stroke-width="1.75" /></button>
              <button type="button" data-submenu="speed" :disabled="!!passthrough" @click="menu = 'speed'"><Gauge :size="16" :stroke-width="1.75" /><span>{{ t('speed') }}</span><ChevronRight :size="16" :stroke-width="1.75" /></button>
              <button type="button" data-submenu="aspect" @click="menu = 'aspect'"><RectangleHorizontal :size="16" :stroke-width="1.75" /><span>{{ t('playerRatio') }}</span><ChevronRight :size="16" :stroke-width="1.75" /></button>
              <button type="button" @click="openSkip"><Flag :size="16" :stroke-width="1.75" /><span>{{ t('playerSkipIntroOutro') }}</span></button>
              <button type="button" @click="switchPanel('chapters')"><ListVideo :size="16" :stroke-width="1.75" /><span>{{ t('playerChapters') }}</span><ChevronRight :size="16" :stroke-width="1.75" /></button>
            </template>
            <template v-else>
              <button type="button" @click="menu = 'more'"><ChevronLeft :size="16" :stroke-width="1.75" /><span>{{ menu === 'speed' ? t('speed') : t('playerRatio') }}</span></button>
              <div class="electron-quick-options">
                <template v-if="menu === 'speed'">
                  <button v-for="speed in playbackSpeeds" :disabled="!!passthrough" :key="speed" type="button" @click="setNative({ kind: 'speed', value: speed }); menu = null"><span>{{ speed }}×</span><Check v-if="speed === snapshot.speed" :size="16" :stroke-width="1.75" /></button>
                </template>
                <template v-else>
                  <button v-for="ratio in aspectRatios" :key="ratio.value" type="button" @click="tune('aspect', ratio.value); menu = null"><span>{{ ratio.label }}</span><Check v-if="ratio.value === tuning.aspect" :size="16" :stroke-width="1.75" /></button>
                </template>
              </div>
            </template>
          </div>
        </div>
        <div class="electron-playback-progress">
          <div v-if="trickplayPreview" class="electron-trickplay-preview"
            :style="{ left: `clamp(88px, ${progress}%, calc(100% - 88px))` }" aria-hidden="true">
            <div class="electron-trickplay-tile" :style="trickplayPreview" />
            <span>{{ formatTime(position) }}</span>
          </div>
          <div v-else-if="hoverSeek" class="electron-hover-time"
            :style="{ left: `clamp(32px, ${hoverSeek.percent}%, calc(100% - 32px))` }" aria-hidden="true">
            {{ formatTime(hoverSeek.time) }}
          </div>
          <span>{{ formatTime(position) }}</span>
          <input :aria-label="t('seek')" type="range" min="0" :max="Math.max(snapshot.duration, 1)" step=".1" :disabled="snapshot.duration <= 0"
            :value="position" :style="{ '--played': progress + '%', '--buffered': buffered + '%', '--disk-stripe': diskStripe }"
            @pointerdown="beginPointerScrub" @pointermove="onProgressHover" @pointerleave="clearProgressHover" @keydown="beginKeyboardScrub" @input="scrub" @change="commitScrub" />
          <span>−{{ formatTime(Math.max(0, snapshot.duration - position)) }}</span>
        </div>
      </div>
    </div>

    <aside v-if="panel === 'chapters'" class="electron-playback-panel" :aria-label="t('playerChapters')">
      <header class="electron-playback-panel-header"><strong>{{ t('playerChapters') }}</strong><button type="button" :aria-label="t('playerClosePanel')" @click="panel = null"><X :size="18" :stroke-width="1.75" /></button></header>
      <div class="electron-playback-sections">
        <button v-for="(chapter, index) in chapters" :key="chapter.start + ':' + index" type="button" class="electron-queue-item" :aria-current="index === selectedChapter" @click="seek(chapter.start)"><span>{{ formatTime(chapter.start) }}</span><strong>{{ chapter.title || '章节 ' + (index + 1) }}</strong></button>
        <p v-if="!chapters.length" class="electron-playback-empty">{{ t('playerEmptyChapters') }}</p>
      </div>
    </aside>
    <PlaybackSettings v-else-if="panel" :tab="panel" :snapshot="snapshot" :tuning="tuning" :bitmap="bitmap" :danmaku="danmaku" :danmaku-enabled="danmakuEnabled" :loop-one="loopOne"
      :server-track-busy="serverTrackBusy" :native-font="defaultSubtitleFont" :native-size="defaultSubtitleSize" :native-color="defaultSubtitleColor"
      @tab="panel = $event" @close="panel = null" @tune="tune" @filter="applyFilter" @equalizer="applyEqualizer"
      @style="applyStyle" @reset-style="resetStyle" @track="setTrack" @server-track="setServerTrack" @speed="setNative({ kind: 'speed', value: $event })"
      @add-audio="addAudio" @add-subtitle="emit('addSubtitle')" @search-subtitle="openSearch('subtitle')" @match-danmaku="openSearch('danmaku')"
      @show-danmaku="emit('showDanmaku', $event)" @danmaku-setting="(key, value) => emit('danmakuSetting', key, value)"
      @native-subtitle-style="(key, value) => emit('nativeSubtitleStyle', key, value)"
      @reset-native-subtitle-style="emit('resetNativeSubtitleStyle')" @toggle-loop="emit('toggleLoop')" @skip="openSkip" />
    <SkipDialog v-if="skipOpen" v-model:intro-enabled="introEnabled" v-model:outro-enabled="outroEnabled" v-model:intro-seconds="introSeconds"
      v-model:outro-seconds="outroSeconds" :position="snapshot.position" :duration="snapshot.duration" @close="skipOpen = false" />
  </div>
</template>
