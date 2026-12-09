<script setup lang="ts">
import { sameTimeline, timelineArgument } from '@/features/player/timelineTarget'
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import {danmakuPreferences,danmakuPreferencesError,initializeDanmakuPreferences,setDanmakuPreference} from '@/features/player/danmakuPreferences'
import SubtitleTools from '@/features/player/SubtitleTools.vue'
import DanmakuOverlay from '@/features/player/DanmakuOverlay.vue'
import {nativeCall} from '@/platform/native'
import { computed,watch, onMounted, onUnmounted, onErrorCaptured, ref } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import AppFrame from '@/components/AppFrame.vue'
import PlayerHeader from '@/vendor/soia/components/PlayerHeader.vue'
import ElectronPlayback from '@/features/player/ElectronPlayback.vue'
import PlaybackQueue from '@/features/player/PlaybackQueue.vue'
import { defaultDanmakuPresentation, type DanmakuPresentation } from '@/features/player/electronPlaybackModel'
import { formatTime } from '@/features/player/formatTime'
import { usePlayer } from '@/features/player/usePlayer'
import { activeServerSegment, loadServerSegments, type ServerSegment } from '@/features/player/serverSegments'
import { usePlaybackPreferences } from '@/features/player/usePlaybackPreferences'
import { resolvePlayerShortcut } from '@/features/player/shortcutPreferences'
import { useI18n } from '@/lib/i18n'
import { useSettingsStore } from '@/stores/settings'
import { asAppError, isNative, openFile, playFile } from '@/platform/native'
import type { PlaybackStats } from '@/platform/contracts'
import type { BoxPlayer } from '@/vendor/soia/types/media'
import type { MediaInfo } from '@/vendor/soia/mock/mediaInfo'
import '@/vendor/soia/styles/app-theme.css'
import '@/vendor/soia/styles/app-shell.css'
import '@/vendor/soia/styles/player.css'
const { t } = useI18n()
const { snapshot, error, control, navigateQueue } = usePlayer()
const settings = useSettingsStore()
const active = computed(() => snapshot.value && !['idle', 'error'].includes(snapshot.value.state))
const serverSegments = ref<ServerSegment[]>([])
const skipSegmentLabel = { intro: 'skipIntroSegment', outro: 'skipOutroSegment', recap: 'skipRecapSegment' } as const
const skipPending = ref(false)
const segmentMediaSource = computed(() => snapshot.value?.serverMediaSourceId ?? snapshot.value?.serverPlayback?.mediaSourceId)
const catalogSegmentDuration = computed(() => !segmentMediaSource.value && snapshot.value?.videoReady
  ? Math.round(snapshot.value.duration) * 1_000 : 0)
watch(
  [() => snapshot.value?.sessionId, () => snapshot.value?.sourceId, () => snapshot.value?.itemId, segmentMediaSource,
    () => settings.value.playbackPreferences?.communitySegments === true, catalogSegmentDuration],
  async ([session, account, item, mediaSource, communityEnabled, durationMs], _, onCleanup) => {
    serverSegments.value = []
    skipPending.value = false
    if (!session || !account || !item || (!mediaSource && (!communityEnabled || !durationMs))) return
    const request = new AbortController()
    onCleanup(() => request.abort())
    try {
      const segments = mediaSource
        ? await loadServerSegments(account, item, mediaSource, request.signal, communityEnabled)
        : await nativeCall<ServerSegment[]>('catalog_community_segment_lookup', {sourceId: account, fileId: item, durationMs})
      if (!request.signal.aborted) serverSegments.value = segments
    } catch {
      // Segments are optional. Playback and the user's fixed offsets still work.
    }
  },
)
const skipSegment = computed(() => {
  const media = snapshot.value
  if (!media || !['playing', 'paused'].includes(media.state)) return
  return activeServerSegment(serverSegments.value, media.position, media.duration)
})
async function skipCurrentServerSegment() {
  const segment = skipSegment.value
  const current = snapshot.value
  if (!segment || !current || skipPending.value) return
  const version = segmentMediaSource.value
  skipPending.value = true
  try {
    await control('seek', Math.min(segment.end, current.duration))
  } finally {
    if (isCurrentFile(current.sessionId, current.itemId) && segmentMediaSource.value === version) skipPending.value = false
  }
}
const videoReady = computed(() => {
  const media = snapshot.value
  return Boolean(media && active.value && media.embedded && media.videoReady && media.state !== 'loading' && media.videoWidth > 0 && media.videoHeight > 0)
})
const buffering = computed(() => snapshot.value?.state === 'playing' && snapshot.value.buffering === true)
const waitingForVideo = computed(() => snapshot.value?.state === 'loading' || buffering.value ||
  Boolean(active.value && snapshot.value?.embedded && snapshot.value.videoWidth > 0 && !videoReady.value && snapshot.value.state !== 'ended'))
const paused = computed(() => snapshot.value?.state !== 'playing')
const tracks = computed<BoxPlayer[]>(() => snapshot.value?.tracks.map(track => ({ ...track, track_type: track.kind, lang: track.language })) ?? [])
const audio = computed(() => tracks.value.filter(track => track.track_type === 'audio'))
const primaryShortcutSubtitles = computed(() => {
  const secondaryId = snapshot.value?.captions?.secondaryId
  const available = tracks.value.filter(track => track.track_type === 'sub' && track.id !== secondaryId)
  return [{ id: 0, title: 'Off', lang: '', selected: !available.some(track => track.selected) }, ...available]
})
const subtitles = computed(() => [{ id: 0, track_type: 'sub', title: 'Off', selected: !tracks.value.some(track => track.track_type === 'sub' && track.selected) }, ...tracks.value.filter(track => track.track_type === 'sub')])
const infoOpen = ref(false)
const playbackStats = ref<PlaybackStats | null>(null)
watch(
  [infoOpen, () => snapshot.value?.sessionId, () => snapshot.value?.sourceId, () => snapshot.value?.itemId,
    () => !!active.value && snapshot.value?.state !== 'loading'],
  ([open, sessionId, sourceId, itemId, ready], _, onCleanup) => {
    playbackStats.value = null
    if (!open || !ready || !sessionId || !sourceId || !itemId || !isNative()) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    onCleanup(() => {
      cancelled = true
      clearTimeout(timer)
    })
    const refresh = async () => {
      const result = await nativeCall<PlaybackStats | null>('player_panel_stats', { sessionId, sourceId, itemId }).catch(() => null)
      if (cancelled) return
      playbackStats.value = result
      timer = setTimeout(refresh, 1000)
    }
    void refresh()
  },
)
const statsRows = computed(() => {
  const value = playbackStats.value
  if (!value) return []
  return [
    { label: t('playerOutputDrops'), value: value.outputDroppedFrames },
    { label: t('playerDecoderDrops'), value: value.decoderDroppedFrames },
    { label: t('playerAvSync'), value: value.avSyncSeconds == null ? null : `${Math.round(value.avSyncSeconds * 1000)} ms` },
  ].filter(row => row.value != null)
})
const video = computed<BoxPlayer[]>(() => (snapshot.value?.tracks || [])
  .filter(track => track.kind === 'video' && !track.albumart)
  .map(track => ({ ...track, track_type: 'video', lang: track.language,
    w: track.width || snapshot.value?.videoWidth, h: track.height || snapshot.value?.videoHeight,
    fps: track.selected ? playbackStats.value?.videoFps ?? undefined : undefined })))
const info = computed<MediaInfo | null>(() => snapshot.value ? { title: snapshot.value.title, path: snapshot.value.title, container: '', size: '', duration: formatTime(snapshot.value.duration), badges: [], video: { codec: '', resolution: `${snapshot.value.videoWidth} × ${snapshot.value.videoHeight}`, fps: '', bitRate: '', color: '', aspect: '' }, audio: { codec: '', channels: '', sampleRate: '', language: '' }, subtitles: subtitles.value.map(track => track.title) } : null)
const isMac = /mac|darwin/i.test(navigator.userAgent)
const hasLinuxSystemControls = /Linux/i.test(navigator.platform)
const fullscreen = ref(false)
async function dragPlayerHeader(event: MouseEvent) {
  if (!isNative() || fullscreen.value || event.button !== 0 || event.ctrlKey) return
  if (!(event.target instanceof Element)) return
  if (event.target.closest('button, a, label, select, textarea, [role="button"], [role="menu"], [role="menuitem"], [contenteditable]:not([contenteditable="false"]), [data-window-no-drag], .top-bar__info-panel')) return
  if (event.target instanceof HTMLInputElement && !event.target.readOnly) return
  event.preventDefault()
  try {
    await nativeCall('player_start_window_drag')
  } catch (cause) {
    error.value = asAppError(cause).message
  }
}
const miniMode = ref(false)
const alwaysOnTop = ref(false)
const lastSubTrackId = ref<number | null>(null)
const osdMessage = ref('')
let osdTimer: ReturnType<typeof setTimeout> | undefined
function showOsd(message: string) {
  osdMessage.value = message
  if (osdTimer) clearTimeout(osdTimer)
  osdTimer = setTimeout(() => { osdMessage.value = '' }, 1400)
}
const castOpen = ref(false)
const playbackPinned = ref(false)
const settingsRequest = ref(0)
const danmakuPresentation = ref(defaultDanmakuPresentation())
function setDanmakuPresentation(key: keyof DanmakuPresentation, value: number) {
  danmakuPresentation.value = { ...danmakuPresentation.value, [key]: value }
}
function toggleCast(open: boolean) {
  castOpen.value = open
  wake()
}
watch(active, value => {
  if (!value) {
    castOpen.value = false
    playbackPinned.value = false
  }
})

async function setDanmakuFilter(value:string){try{await setDanmakuPreference('filter',value)}catch(cause){error.value=asAppError(cause).message}}
async function setDanmakuEnabled(value:boolean){try{await setDanmakuPreference('enabled',value)}catch(cause){error.value=asAppError(cause).message}}
const danmakuFilter=computed(()=>danmakuPreferences.filter),danmakuEnabled=computed(()=>danmakuPreferences.enabled)
const subtitleTools = ref(false), danmaku = ref<any[]>([])
const subAppearance=ref({font:'',size:55,color:'#FFFFFF',position:100})
watch([()=>snapshot.value?.sessionId,()=>snapshot.value?.itemId],()=>{danmaku.value=[];subtitleTools.value=false})
async function chooseSubtitle() {
  const target = snapshot.value
  if (!target?.sessionId) return
  try {
    await nativeCall('player_choose_subtitle', { sessionId: target.sessionId, ...timelineArgument(target.timelineRevision) })
  } catch (cause) {
    const current = snapshot.value
    if (current && sameTimeline(target, current)) error.value = asAppError(cause).message
  }
}
function isCurrentFile(sessionId: string, itemId: string) { return snapshot.value?.sessionId === sessionId && snapshot.value?.itemId === itemId }
async function appearance(key: 'font'|'size'|'color'|'position', value: string|number) {
  const current = snapshot.value
  if (!current?.sessionId) return
  const { sessionId, itemId } = current
  const names = { font: 'sub-font', size: 'sub-font-size', color: 'sub-color', position: 'sub-pos' }
  try {
    await nativeCall('player_subtitle_appearance', { sessionId, key: names[key], value: String(value) })
    if (!isCurrentFile(sessionId, itemId)) return
    (subAppearance.value as Record<string, string|number>)[key] = value
    markPlaybackEdited(({font:'subtitleFont',size:'subtitleSize',color:'subtitleColor',position:'subtitlePosition'} as const)[key])
  } catch (cause) { if (isCurrentFile(sessionId, itemId)) error.value = asAppError(cause).message }
}
async function resetAppearance() {
  const current = snapshot.value
  if (!current) return
  for (const [key, value] of [['font', ''], ['size', 55], ['color', '#FFFFFF'], ['position', 100]] as const) {
    if (!isCurrentFile(current.sessionId, current.itemId)) return
    await appearance(key, value)
  }
}

const controlsVisible = ref(true)
const url = ref('')
const lastVolume = ref(70)
const adjustments = ref({ audioDelay: 0, subDelay: 0 })
const loopOne = ref(false)
const { preferences: playbackPreferences, markEdited: markPlaybackEdited } = usePlaybackPreferences({
  sessionId: computed(() => snapshot.value?.sessionId),
  itemId: computed(() => snapshot.value?.itemId),
  loaded: computed(() => snapshot.value?.state === 'playing' || snapshot.value?.state === 'paused'),
  hydrate(preferences, preserve) {
    if (!preserve.has('subtitleFont')) subAppearance.value.font = preferences.subtitleFont
    if (!preserve.has('subtitleSize')) subAppearance.value.size = preferences.subtitleSize
    if (!preserve.has('subtitleColor')) subAppearance.value.color = preferences.subtitleColor
    if (!preserve.has('subtitlePosition')) subAppearance.value.position = preferences.subtitlePosition
    if (!preserve.has('audioDelay')) adjustments.value.audioDelay = preferences.audioDelay
    if (!preserve.has('subtitleDelay')) adjustments.value.subDelay = preferences.subtitleDelay
  },
  applied(key, value) {
    const fields = { subtitleFont: 'font', subtitleSize: 'size', subtitleColor: 'color', subtitlePosition: 'position' } as const
    if (key === 'audioDelay') adjustments.value.audioDelay = Number(value)
    else if (key === 'subtitleDelay') adjustments.value.subDelay = Number(value)
    else (subAppearance.value as Record<string, string | number>)[fields[key]] = value
  },
  failed(message) { error.value = message },
})
function applyLocalAdjustment(key: 'audioDelay' | 'subtitleDelay' | 'subtitlePosition', value: number) {
  if (key === 'audioDelay') adjustments.value.audioDelay = value
  else if (key === 'subtitleDelay') adjustments.value.subDelay = value
  else subAppearance.value.position = value
  markPlaybackEdited(key)
}
let hideTimer: ReturnType<typeof setTimeout> | undefined
let unresize: (() => void) | undefined
function wake() { controlsVisible.value = true; if (hideTimer) clearTimeout(hideTimer); if (playbackPreferences.value.autoHideSeconds === 0) return; hideTimer = setTimeout(() => { if (!paused.value && !infoOpen.value && !castOpen.value && !subtitleTools.value && !playbackPinned.value) controlsVisible.value = false }, playbackPreferences.value.autoHideSeconds * 1000) }
watch(() => playbackPreferences.value.autoHideSeconds, wake)
async function choose() { try { const path = await openFile(); if (path) await playFile(path) } catch (e) { error.value = asAppError(e).message } }
async function toggleFullscreen() { try { const win = getCurrentWindow(); await win.setFullscreen(!await win.isFullscreen()); fullscreen.value = await win.isFullscreen() } catch (e) { error.value = asAppError(e).message } }
async function toggleMiniMode() {
  try {
    const next = !miniMode.value
    await nativeCall('player_mini', { enabled: next })
    miniMode.value = next
    alwaysOnTop.value = next
    showOsd(next ? '画中画：开' : '画中画：关')
  } catch (e) { error.value = asAppError(e).message }
}
async function toggleAlwaysOnTop() {
  try {
    const next = !alwaysOnTop.value
    await nativeCall('player_always_on_top', { enabled: next })
    alwaysOnTop.value = next
    showOsd(next ? '窗口置顶：开' : '窗口置顶：关')
  } catch (e) { error.value = asAppError(e).message }
}
async function toggleMute() {
  const v = snapshot.value?.volume ?? 70
  if (v) lastVolume.value = v
  const next = v ? 0 : lastVolume.value
  await control('volume', next)
  showOsd(next === 0 ? '静音' : `音量 ${next}%`)
}
function adjustVolume(delta: number) {
  const current = snapshot.value?.volume ?? 70
  const next = Math.max(0, Math.min(100, Math.round(current + delta)))
  if (next > 0) lastVolume.value = next
  void control('volume', next)
  showOsd(`音量 ${next}%`)
}
function adjustSpeed(delta: number) {
  const current = snapshot.value?.speed ?? 1
  const next = Math.max(0.25, Math.min(4, Math.round((current + delta) * 100) / 100))
  void control('speed', next)
  showOsd(`倍速 ${next.toFixed(2).replace(/\.?0+$/, '')}x`)
}
function cycleAudioTrack() {
  const list = audio.value
  if (!list.length) return
  const index = list.findIndex(track => track.selected)
  const next = list[(index + 1) % list.length]
  if (next) {
    void control('audio', undefined, Number(next.id))
    showOsd(`音轨：${next.title || next.lang || `#${next.id}`}`)
  }
}
function cycleSubtitleTrack() {
  const list = primaryShortcutSubtitles.value
  if (list.length <= 1) return
  const index = list.findIndex(track => track.selected)
  const next = list[(index + 1) % list.length]
  if (!next) return
  const id = Number(next.id) || -1
  if (id > 0) lastSubTrackId.value = id
  void control('subtitle', undefined, id)
  showOsd(id === -1 ? '字幕：关闭' : `字幕：${next.title || next.lang || `#${next.id}`}`)
}
function toggleSubtitleTrack() {
  const realSubs = primaryShortcutSubtitles.value.filter(track => Number(track.id) > 0)
  if (!realSubs.length) return
  const activeSub = realSubs.find(track => track.selected)
  if (activeSub) {
    lastSubTrackId.value = Number(activeSub.id)
    void control('subtitle', undefined, -1)
    showOsd('字幕：关闭')
  } else {
    const target = realSubs.find(track => Number(track.id) === lastSubTrackId.value) ?? realSubs[0]
    if (target) {
      void control('subtitle', undefined, Number(target.id))
      showOsd(`字幕：${target.title || target.lang || `#${target.id}`}`)
    }
  }
}
async function toggleLoop() {
  const current = snapshot.value
  if (!current?.sessionId) return
  const enabled = !loopOne.value
  await control('loop', Number(enabled))
  if (!isCurrentFile(current.sessionId, current.itemId) || error.value) return
  loopOne.value = enabled
}
const searchTab = ref<'subtitle' | 'danmaku'>('subtitle')
function openSubtitleTools(tab: 'subtitle' | 'danmaku' = 'subtitle') {
  searchTab.value = tab
  subtitleTools.value = true
  wake()
}
function key(event: KeyboardEvent) {
  if (subtitleTools.value) {
    if (event.code === 'Escape') {
      event.preventDefault()
      subtitleTools.value = false
    }
    return
  }
  if (event.target instanceof Element && event.target.closest('input,select,textarea,[contenteditable="true"],[role="listbox"]')) return
  if (event.code === 'Escape') { infoOpen.value = false; error.value = '' }
  if (event.code === 'Space' && event.target instanceof Element && event.target.closest('button,[role="button"]')) return
  const action = resolvePlayerShortcut(event)
  if (action) {
    event.preventDefault()
    event.stopPropagation()
  }
  switch (action) {
    case 'pause': void control('pause', paused.value ? 0 : 1); break
    case 'stop': {
      const target = snapshot.value
      void control('pause', 1).then(() => {
        const current = snapshot.value
        if (target && current && sameTimeline(target, current)) return control('seek', 0)
      })
      showOsd('已停止')
      break
    }
    case 'nextVideo': navigateQueue('next'); break
    case 'previousVideo': navigateQueue('previous'); break
    case 'seekForward':
    case 'seekBackward':
      void control(action); break
    case 'nextChapter':
      void control('nextChapter'); showOsd('后一章'); break
    case 'previousChapter':
      void control('previousChapter'); showOsd('前一章'); break
    case 'info': infoOpen.value = !infoOpen.value; wake(); break
    case 'advancedOptions': settingsRequest.value++; break
    case 'fullscreen': void toggleFullscreen(); break
    case 'pictureInPicture': void toggleMiniMode(); break
    case 'alwaysOnTop': void toggleAlwaysOnTop(); break
    case 'speedUp': adjustSpeed(0.1); break
    case 'speedDown': adjustSpeed(-0.1); break
    case 'normalSpeed': void control('speed', 1); showOsd('倍速 1x'); break
    case 'volumeUp': adjustVolume(5); break
    case 'volumeDown': adjustVolume(-5); break
    case 'mute': void toggleMute(); break
    case 'cycleAudioTrack': cycleAudioTrack(); break
    case 'cycleSubtitle': cycleSubtitleTrack(); break
    case 'toggleSubtitle': toggleSubtitleTrack(); break
  }
  wake()
}
onErrorCaptured(e => { error.value = asAppError(e).message; return false })
onMounted(async () => { window.addEventListener('keydown', key, true); wake(); void initializeDanmakuPreferences().catch(cause=>{error.value=asAppError(cause).message}); if (isNative()) { fullscreen.value = await getCurrentWindow().isFullscreen(); unresize = await getCurrentWindow().onResized(async () => { fullscreen.value = await getCurrentWindow().isFullscreen() }) } })
onUnmounted(() => { window.removeEventListener('keydown', key, true); if (hideTimer) clearTimeout(hideTimer); if (osdTimer) clearTimeout(osdTimer); unresize?.() })
</script>
<template>
  <AppFrame>
    <div class="soia-container" :class="{ 'video-mode': videoReady, 'video-background': !videoReady, 'electron-playing': active, 'cursor-hidden': !controlsVisible, 'system-window-controls': hasLinuxSystemControls }" @mousemove="wake" @mouseleave="wake" @click.self="wake">
      <DanmakuOverlay :comments="danmaku" :position="snapshot?.position||0" :playing="!paused && !buffering" :speed="snapshot?.speed||1" :enabled="danmakuEnabled" :filter="danmakuFilter" :presentation="danmakuPresentation"/>
      <SubtitleTools v-if="subtitleTools&&snapshot?.sessionId" :session-id="snapshot.sessionId" :timeline-revision="snapshot.timelineRevision" :title="snapshot.title" :initial-tab="searchTab" :filter="danmakuFilter" :enabled="danmakuEnabled" @enabled="setDanmakuEnabled" @filter="setDanmakuFilter" @close="subtitleTools=false" @comments="danmaku=$event"/>
      <PlayerHeader v-show="controlsVisible" :is-mac-os="isMac" :url="url || snapshot?.displayPath || snapshot?.title || ''" :media-title="snapshot?.title || ''" :is-url-modified="!!url" :is-file-loaded="!!active" :is-info-open="infoOpen" hide-playlist :is-playlist-open="false" :is-loading="snapshot?.state === 'loading'" :playback-title-mode="playbackPreferences.playbackTitleMode" :compact-mode-enabled="playbackPreferences.compactModeEnabled" :is-fullscreen="fullscreen" :info="info" :current-time="snapshot?.position || 0" :duration="snapshot?.duration || 0" :is-playing="!paused" :video-bitrate="playbackStats?.videoBitrate ?? 0" :hwdec-current="playbackStats?.hardwareDecoder ?? ''" :stats-rows="statsRows" :playback-speed="snapshot?.speed || 1" :video-tracks="video" :audio-tracks="audio" :sub-tracks="subtitles" @update:url="url = $event" @open-file-picker="choose" @load-file="choose" @toggle-info="infoOpen = !infoOpen" @cast-popover-toggle="toggleCast" @window-error="error = asAppError($event).message" @mousedown.capture="dragPlayerHeader" />
      <ContentLoading v-if="waitingForVideo" class="soia-loading" :label="t('loadingVideo')" />
      <div v-else-if="snapshot?.state === 'error' && snapshot.error" class="soia-playback-failure">
        <p class="soia-playback-error" role="alert">{{ snapshot.error }}</p>
        <PlaybackQueue v-if="snapshot.queueRecoverable && snapshot.queue?.length" :items="snapshot.queue"
          :current-index="snapshot.queueIndex" @select="navigateQueue('queue', $event, snapshot)" />
      </div>
      <p v-if="osdMessage" class="soia-osd" data-testid="player-osd" role="status">{{ osdMessage }}</p>
      <p v-if="error || danmakuPreferencesError" class="soia-notice" role="alert" @click="error = ''">{{ error || danmakuPreferencesError }}</p>
      <button v-if="skipSegment && !miniMode" class="soia-skip-segment" :disabled="skipPending" @click.stop="skipCurrentServerSegment">
        {{ t(skipSegmentLabel[skipSegment.kind]) }}
      </button>
      <ElectronPlayback v-if="active && snapshot?.sessionId" :snapshot="snapshot" :visible="controlsVisible"
        :fullscreen="fullscreen" :mini="miniMode" :danmaku="danmakuPresentation" :danmaku-enabled="danmakuEnabled"
        :hardware-decode="playbackPreferences.hardwareDecode" :default-audio-delay="adjustments.audioDelay"
        :default-subtitle-delay="adjustments.subDelay" :default-subtitle-position="subAppearance.position"
        :default-subtitle-size="subAppearance.size" :default-subtitle-font="subAppearance.font"
        :default-subtitle-color="subAppearance.color" :skip-intro="playbackPreferences.skipIntroSeconds"
        :skip-outro="playbackPreferences.skipOutroSeconds" @activity="wake" @error="error = $event" @navigate-queue="navigateQueue"
        @pinned="playbackPinned = $event; wake()" :settings-request="settingsRequest" :loop-one="loopOne"
        @toggle-loop="toggleLoop" @toggle-mute="toggleMute" @preference-edited="applyLocalAdjustment"
        @fullscreen="toggleFullscreen" @mini="toggleMiniMode" @add-subtitle="chooseSubtitle"
        @search-subtitle="openSubtitleTools('subtitle')" @match-danmaku="openSubtitleTools('danmaku')"
        @show-danmaku="setDanmakuEnabled" @danmaku-setting="setDanmakuPresentation"
        @native-subtitle-style="appearance" @reset-native-subtitle-style="resetAppearance" />
    </div>
  </AppFrame>
</template>
<style scoped>
.system-window-controls :deep(.top-bar__window-controls) { display: none; }
.soia-container.video-mode { transition: none; }
.soia-container.video-background { background: #000; transition: none; }
.soia-skip-segment{position:absolute;right:32px;bottom:112px;z-index:2040;border-radius:999px;padding:8px 18px;background:rgba(20,22,26,.88);color:#fff;border:1px solid rgba(255,255,255,.25);cursor:pointer}
.soia-loading{position:absolute;inset:0;pointer-events:none}
.soia-playback-failure { margin: auto; text-align: center; color: #fff; }
.soia-playback-failure :deep(.electron-queue-popover) { position: static; margin: 12px auto 0; text-align: left; }
.soia-osd { position: absolute; top: 68px; left: 50%; transform: translateX(-50%); padding: 8px 16px; border-radius: 999px; background: rgba(20, 22, 26, .82); color: #fff; font-size: 13px; font-weight: 500; pointer-events: none; z-index: 2050; backdrop-filter: blur(8px); }
.soia-notice { position: absolute; bottom: 100px; left: 15%; right: 15%; padding: 16px; background: #161b22e8; color: white; border-radius: 10px; z-index: 2100; text-align: center; }
</style>
