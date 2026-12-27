<script setup lang="ts">
import { sameTimeline, timelineArgument } from '@/features/player/timelineTarget'
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import {danmakuPreferences,danmakuPreferencesError,initializeDanmakuPreferences,setDanmakuPreference} from '@/features/player/danmakuPreferences'
import SubtitleTools from '@/features/player/SubtitleTools.vue'
import { Camera, NotebookPen } from 'lucide-vue-next'
import DanmakuOverlay from '@/features/player/DanmakuOverlay.vue'
import PlayerNotesDrawer from '@/features/player/PlayerNotesDrawer.vue'
import { addVideoNote, captureNoteFrame } from '@/features/video-notes/store'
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
import { evaluateSkipSegment, loadServerSegments, type ServerSegment, type SkipPrompt } from '@/features/player/serverSegments'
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
import { playbackSampler, trackForeground, trackQuality, type PlaybackDiagnosticSettings } from '@/platform/usage'
const { snapshot, error, control, navigateQueue } = usePlayer()
trackForeground()
const sample = playbackSampler()
const quality = trackQuality()
watch(() => [snapshot.value?.position, snapshot.value?.state, snapshot.value?.buffering], () => {
  const media = snapshot.value
  if (media) quality(media)
  sample(media?.position ?? 0, media?.state === 'playing' && !media.buffering, media?.speed ?? 1)
})
const settings = useSettingsStore()
const active = computed(() => snapshot.value && !['idle', 'error'].includes(snapshot.value.state))
const serverSegments = ref<ServerSegment[]>([])
const loadingSegments = ref(false)
const consumedSkipIds = ref<Set<string>>(new Set())
const skipSegmentLabel = { intro: 'skipIntroSegment', outro: 'skipOutroSegment', recap: 'skipRecapSegment' } as const
const skipAutoLabel = { intro: 'skipAutoIntro', outro: 'skipAutoOutro', recap: 'skipAutoRecap' } as const
const skipPending = ref(false)
const didUserRestartFromBeginning = ref(false)
const resumeBannerSeconds = ref<number | null>(null)
const pendingResumeAskSeconds = ref<number | null>(null)
const resumeHandledKey = ref('')
let resumeBannerTimer: ReturnType<typeof setTimeout> | undefined
const segmentMediaSource = computed(() => snapshot.value?.serverMediaSourceId ?? snapshot.value?.serverPlayback?.mediaSourceId)
const catalogSegmentDuration = computed(() => !segmentMediaSource.value && snapshot.value?.videoReady
  ? Math.round(snapshot.value.duration) * 1_000 : 0)
watch(
  [() => snapshot.value?.sessionId, () => snapshot.value?.sourceId, () => snapshot.value?.itemId, segmentMediaSource,
    () => settings.value.playbackPreferences?.communitySegments ?? true, catalogSegmentDuration],
  async ([session, account, item, mediaSource, communityEnabled, durationMs], _, onCleanup) => {
    serverSegments.value = []
    consumedSkipIds.value = new Set()
    skipPending.value = false
    loadingSegments.value = false
    if (!session || !account || !item || (!mediaSource && (!communityEnabled || !durationMs))) return
    const request = new AbortController()
    onCleanup(() => { request.abort(); loadingSegments.value = false })
    loadingSegments.value = true
    try {
      const segments = mediaSource
        ? await loadServerSegments(account, item, mediaSource, request.signal, communityEnabled)
        : await nativeCall<ServerSegment[]>('catalog_community_segment_lookup', {sourceId: account, fileId: item, durationMs})
      if (!request.signal.aborted) serverSegments.value = Array.isArray(segments) ? segments : []
    } catch {
      // Segments are optional. Playback and the user's fixed offsets still work.
    } finally {
      if (!request.signal.aborted) loadingSegments.value = false
    }
  },
)
watch(
  [() => snapshot.value?.sessionId, () => snapshot.value?.itemId, () => snapshot.value?.resumedFrom, () => snapshot.value?.state],
  ([sessionId, itemId, resumedFrom, state]) => {
    if (!sessionId || !itemId) {
      resumeBannerSeconds.value = null
      pendingResumeAskSeconds.value = null
      resumeHandledKey.value = ''
      didUserRestartFromBeginning.value = false
      clearTimeout(resumeBannerTimer)
      return
    }
    const key = `${sessionId}:${itemId}`
    if (resumeHandledKey.value === key) return
    if (typeof resumedFrom !== 'number' || !Number.isFinite(resumedFrom) || resumedFrom < 5) {
      resumeBannerSeconds.value = null
      pendingResumeAskSeconds.value = null
      return
    }
    if (!state || !['playing', 'paused'].includes(state)) return
    resumeHandledKey.value = key
    didUserRestartFromBeginning.value = false
    const mode = settings.value.playbackPreferences?.resumeMode ?? 'auto'
    if (mode === 'ask') {
      pendingResumeAskSeconds.value = resumedFrom
      resumeBannerSeconds.value = null
    } else if (mode === 'auto') {
      pendingResumeAskSeconds.value = null
      resumeBannerSeconds.value = resumedFrom
      clearTimeout(resumeBannerTimer)
      resumeBannerTimer = setTimeout(() => { resumeBannerSeconds.value = null }, 4000)
    }
  },
)
async function restartFromBeginning() {
  clearTimeout(resumeBannerTimer)
  resumeBannerSeconds.value = null
  pendingResumeAskSeconds.value = null
  didUserRestartFromBeginning.value = true
  await control('seek', 0)
  if (snapshot.value?.state === 'paused') await control('play')
}
async function continueFromResumeAsk() {
  const target = pendingResumeAskSeconds.value
  pendingResumeAskSeconds.value = null
  if (target != null) await control('seek', target)
  await control('play')
}
const skipEvaluation = computed(() => {
  const media = snapshot.value
  if (!media || !['playing', 'paused'].includes(media.state) || pendingResumeAskSeconds.value != null) {
    return { type: 'none' as const }
  }
  const prefs = settings.value.playbackPreferences
  return evaluateSkipSegment({
    segments: serverSegments.value,
    consumedIds: consumedSkipIds.value,
    position: media.position,
    duration: media.duration,
    introMode: prefs?.introSkipMode ?? 'button',
    recapMode: prefs?.recapSkipMode ?? 'button',
    outroMode: prefs?.outroSkipMode ?? 'button',
    defaultIntroSeconds: prefs?.skipIntroSeconds ?? 0,
    defaultOutroSeconds: prefs?.skipOutroSeconds ?? 0,
    loadingSegments: loadingSegments.value,
    allowFallbackIntro: didUserRestartFromBeginning.value || !(media.resumedFrom && media.resumedFrom >= 5),
  })
})
const skipSegment = computed<SkipPrompt | undefined>(() =>
  skipEvaluation.value.type === 'prompt' ? skipEvaluation.value.prompt : undefined,
)
async function executeSkipPrompt(prompt: SkipPrompt, isAuto: boolean) {
  const current = snapshot.value
  if (!current || skipPending.value) return
  const version = segmentMediaSource.value
  const nextConsumed = new Set(consumedSkipIds.value)
  nextConsumed.add(prompt.id)
  consumedSkipIds.value = nextConsumed
  skipPending.value = true
  try {
    if (isAuto) showOsd(t(skipAutoLabel[prompt.kind]))
    if (prompt.action.type === 'seek') {
      await control('seek', Math.min(prompt.action.target, current.duration))
    } else if (current.queueLength > 1 && current.queueIndex + 1 < current.queueLength) {
      await navigateQueue('next')
    } else if (current.duration > 1) {
      await control('seek', Math.max(0, current.duration - 0.5))
    }
  } finally {
    if (isCurrentFile(current.sessionId, current.itemId) && segmentMediaSource.value === version) skipPending.value = false
  }
}
watch(skipEvaluation, value => {
  if (value.type === 'auto' && snapshot.value?.state === 'playing' && !skipPending.value) {
    void executeSkipPrompt(value.prompt, true)
  }
})
async function skipCurrentServerSegment() {
  if (skipSegment.value) await executeSkipPrompt(skipSegment.value, false)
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
  if (event.target.closest('button, a, label, select, textarea, [role="button"], [role="menu"], [role="menuitem"], [contenteditable]:not([contenteditable="false"]), [data-window-no-drag], .top-bar__info-panel, .player-notes-drawer, .soia-notes-toggle')) return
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
// Never borrow the most recent ID from a different queue item or a recovered retry.
const failureSession = computed(() => snapshot.value?.state === 'error' ? snapshot.value.sessionId : undefined)
const diagnosticId = ref<string>()
async function failureDiagnostic(session: string) {
  try {
    const state = await nativeCall<PlaybackDiagnosticSettings>('playback_diagnostics_settings')
    if (state?.enabled && failureSession.value === session) {
      return state.recentFailures?.find(item => item.playbackSessionId === session)?.diagnosticId
    }
  } catch {
    // Diagnostics are optional. Keep the original playback error visible.
  }
}
watch(failureSession, (session, _, onCleanup) => {
  diagnosticId.value = undefined
  if (!session || !isNative()) return
  let current = true
  const refresh = async () => {
    const id = await failureDiagnostic(session)
    if (current) diagnosticId.value = id
  }
  window.addEventListener('focus', refresh)
  onCleanup(() => { current = false; window.removeEventListener('focus', refresh) })
  void refresh()
}, { immediate: true })
async function copyFailureDiagnostic() {
  const session = failureSession.value
  if (!session) return
  const id = await failureDiagnostic(session)
  if (session !== failureSession.value) return
  if (!id || id !== diagnosticId.value) {
    diagnosticId.value = id
    return
  }
  try {
    await navigator.clipboard.writeText(id)
    showOsd(t('playerDiagnosticCopied'))
  } catch {
    showOsd(t('playerDiagnosticCopyFailed'))
  }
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
const electronPlaybackRef = ref<InstanceType<typeof ElectronPlayback> | null>(null)
const retryingPlayback = ref(false)
async function retryCurrentMedia() {
  const current = snapshot.value
  if (!current || retryingPlayback.value) return
  retryingPlayback.value = true
  error.value = ''
  try {
    if (current.queueRecoverable && current.queue?.length) {
      navigateQueue('queue', current.queueIndex, current)
    } else if (current.displayPath) {
      await playFile(current.displayPath)
    }
  } catch (cause) {
    error.value = asAppError(cause).message
  } finally {
    retryingPlayback.value = false
  }
}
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
const url = ref<string | null>(null)
const openingAddress = ref(false)
async function submitAddress() {
  const draft = url.value, address = draft?.trim()
  if (!address || openingAddress.value) return
  openingAddress.value = true
  error.value = ''
  try {
    await nativeCall('player_open_video_url', { address })
    if (url.value === draft) url.value = null
  } catch (cause) {
    // Keep the editable address so the user can correct it or submit again.
    if (url.value === draft) error.value = asAppError(cause).message
  } finally { openingAddress.value = false }
}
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
let lastAutoAiSubtitleKey = ''
let autoAiSubtitlePending = false
watch(
  [
    () => settings.ready,
    () => snapshot.value?.sessionId,
    () => snapshot.value?.timelineRevision,
    () => snapshot.value?.state,
    () => snapshot.value?.tracks,
    () => snapshot.value?.captions?.secondaryId,
    () => snapshot.value?.subtitleTranslation,
    () => playbackPreferences.value.aiSubtitleEnabled,
    () => playbackPreferences.value.aiSubtitleTargetLang,
    () => playbackPreferences.value.aiSubtitleMode,
  ],
  async () => {
    const snap = snapshot.value
    if (!settings.ready || !snap || !playbackPreferences.value.aiSubtitleEnabled || !isNative()) return
    if (snap.state !== 'playing' && snap.state !== 'paused') return
    const tr = snap.subtitleTranslation
    if (tr?.status === 'extracting' || tr?.status === 'translating' || autoAiSubtitlePending) return

    const secondaryId = snap.captions?.secondaryId ?? -1
    const primary = snap.tracks.find(track => track.kind === 'sub' && track.selected && track.id !== secondaryId)
    if (!primary) return
    if (primary.id === tr?.bilingualTrackId || primary.id === tr?.translatedTrackId) return

    const targetLang = playbackPreferences.value.aiSubtitleTargetLang ?? ''
    const mode = playbackPreferences.value.aiSubtitleMode ?? 'bilingual'
    const key = `${snap.sessionId}::${snap.timelineRevision ?? 0}::${primary.id}::${targetLang}`
    if (lastAutoAiSubtitleKey === key) return
    lastAutoAiSubtitleKey = key
    autoAiSubtitlePending = true
    try {
      await nativeCall('player_translate_subtitle', {
        sessionId: snap.sessionId,
        trackId: primary.id,
        targetLang: targetLang || null,
        mode,
        force: false,
        ...(snap.timelineRevision == null ? {} : { timelineRevision: snap.timelineRevision }),
      })
    } catch {
      // Auto-translate surfaces gated/error state via snapshot.subtitleTranslation without crashing player.
    } finally {
      autoAiSubtitlePending = false
    }
  },
  { immediate: true, flush: 'post' },
)
let hideTimer: ReturnType<typeof setTimeout> | undefined
let unresize: (() => void) | undefined
let keyboardNavigation = false
function focusedPlayerControl() {
  return keyboardNavigation && document.activeElement instanceof HTMLElement &&
    !!document.activeElement.closest('.electron-playback-controls, .top-bar, .soia-skip-segment')
}
function wake() { controlsVisible.value = true; if (hideTimer) clearTimeout(hideTimer); if (playbackPreferences.value.autoHideSeconds === 0) return; hideTimer = setTimeout(() => { if (!paused.value && !infoOpen.value && !castOpen.value && !subtitleTools.value && !playbackPinned.value && !focusedPlayerControl()) controlsVisible.value = false }, playbackPreferences.value.autoHideSeconds * 1000) }
watch(() => playbackPreferences.value.autoHideSeconds, wake)
async function choose() { try { const path = await openFile(); if (path) await playFile(path) } catch (e) { error.value = asAppError(e).message } }
async function toggleFullscreen() { try { const win = getCurrentWindow(); await win.setFullscreen(!await win.isFullscreen()); fullscreen.value = await win.isFullscreen() } catch (e) { error.value = asAppError(e).message } }
async function toggleMiniMode() {
  try {
    const next = !miniMode.value
    await nativeCall('player_mini', { enabled: next })
    miniMode.value = next
    alwaysOnTop.value = next
    showOsd(next ? t('playerPipOn') : t('playerPipOff'))
  } catch (e) { error.value = asAppError(e).message }
}
async function toggleAlwaysOnTop() {
  try {
    const next = !alwaysOnTop.value
    await nativeCall('player_always_on_top', { enabled: next })
    alwaysOnTop.value = next
    showOsd(next ? t('playerTopOn') : t('playerTopOff'))
  } catch (e) { error.value = asAppError(e).message }
}
// A keyboard hint is an acknowledgement, not a prediction: never cover a native rejection
// or announce an older command after the user has already changed course.
async function confirmedControl(label: string, action: string, value?: number, trackId?: number) {
  osdMessage.value = ''
  if (!await control(action, value, trackId)) return false
  showOsd(label)
  return true
}
async function stopAtStart() {
  const target = snapshot.value
  osdMessage.value = ''
  if (!target || !await control('pause', 1)) return
  if (!snapshot.value || !sameTimeline(target, snapshot.value)) return
  // Assign the partial result only to this seek; never relabel an unrelated late failure.
  const partial = settings.value.language === 'en' ? 'Paused, but could not return to the start: ' : '已暂停，但未能回到开头：'
  if (await control('seek', 0, undefined, partial)) showOsd(t('playerStopped'))
}
watch([() => snapshot.value?.sessionId, () => snapshot.value?.itemId], () => { osdMessage.value = '' })
async function toggleMute() {
  const v = snapshot.value?.volume ?? 70
  if (v) lastVolume.value = v
  const next = v ? 0 : lastVolume.value
  await confirmedControl(next === 0 ? t('playerMuted') : `${t('volume')} ${next}%`, 'volume', next)
}
function adjustVolume(delta: number) {
  const current = snapshot.value?.volume ?? 70
  const next = Math.max(0, Math.min(100, Math.round(current + delta)))
  void confirmedControl(`${t('volume')} ${next}%`, 'volume', next).then(ok => { if (ok && next > 0) lastVolume.value = next })
}
function adjustSpeed(delta: number) {
  const current = snapshot.value?.speed ?? 1
  const next = Math.max(0.25, Math.min(4, Math.round((current + delta) * 100) / 100))
  void confirmedControl(`${t('speed')} ${next.toFixed(2).replace(/\.?0+$/, '')}x`, 'speed', next)
}
function cycleAudioTrack() {
  const list = audio.value
  if (!list.length) return
  const index = list.findIndex(track => track.selected)
  const next = list[(index + 1) % list.length]
  if (next) {
    void confirmedControl(`音轨：${next.title || next.lang || `#${next.id}`}`, 'audio', undefined, Number(next.id))
  }
}
function cycleSubtitleTrack() {
  const list = primaryShortcutSubtitles.value
  if (list.length <= 1) return
  const index = list.findIndex(track => track.selected)
  const next = list[(index + 1) % list.length]
  if (!next) return
  const id = Number(next.id) || -1
  void confirmedControl(id === -1 ? '字幕：关闭' : `字幕：${next.title || next.lang || `#${next.id}`}`, 'subtitle', undefined, id)
    .then(ok => { if (ok && id > 0) lastSubTrackId.value = id })
}
function toggleSubtitleTrack() {
  const realSubs = primaryShortcutSubtitles.value.filter(track => Number(track.id) > 0)
  if (!realSubs.length) return
  const activeSub = realSubs.find(track => track.selected)
  if (activeSub) {
    void confirmedControl('字幕：关闭', 'subtitle', undefined, -1)
      .then(ok => { if (ok) lastSubTrackId.value = Number(activeSub.id) })
  } else {
    const target = realSubs.find(track => Number(track.id) === lastSubTrackId.value) ?? realSubs[0]
    if (target) {
      void confirmedControl(`字幕：${target.title || target.lang || `#${target.id}`}`, 'subtitle', undefined, Number(target.id))
    }
  }
}
async function toggleLoop() {
  const current = snapshot.value
  if (!current?.sessionId) return
  const enabled = !loopOne.value
  if (!await control('loop', Number(enabled)) || !isCurrentFile(current.sessionId, current.itemId)) return
  loopOne.value = enabled
}
const searchTab = ref<'subtitle' | 'danmaku'>('subtitle')
function openSubtitleTools(tab: 'subtitle' | 'danmaku' = 'subtitle') {
  searchTab.value = tab
  subtitleTools.value = true
  wake()
}
function key(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return
  if (event.code === 'Tab') { keyboardNavigation = true; wake() }
  if (subtitleTools.value) {
    if (event.code === 'Escape') {
      event.preventDefault()
      subtitleTools.value = false
    }
    return
  }
  if (notesOpen.value) {
    if (event.code === 'Escape') {
      event.preventDefault()
      notesOpen.value = false
      return
    }
  }
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'KeyN') {
    if (active.value && !miniMode.value) {
      event.preventDefault()
      notesOpen.value = !notesOpen.value
      wake()
    }
    return
  }
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'KeyS') {
    if (active.value && !miniMode.value) {
      event.preventDefault()
      void quickScreenshotToNotes()
    }
    return
  }
  if (event.code === 'Escape') {
    if (electronPlaybackRef.value?.hasActiveLayer()) {
      event.preventDefault()
      electronPlaybackRef.value.closeLayer()
      return
    }
    if (infoOpen.value || error.value) {
      event.preventDefault()
      infoOpen.value = false
      error.value = ''
      return
    }
    if (fullscreen.value) {
      event.preventDefault()
      void toggleFullscreen()
      return
    }
  }
  // Window capture runs before the open layer's own key handler.
  if (event.target instanceof Element && event.target.closest('dialog[open], [aria-modal="true"], .electron-playback-panel, .electron-options-menu, .electron-volume-menu, .top-bar__info-panel, .player-notes-drawer')) return
  if (event.target instanceof Element && event.target.closest('input,select,textarea,[contenteditable="true"],[role="listbox"]')) return
  if (event.code === 'Space' && event.target instanceof Element && event.target.closest('button,[role="button"]')) return
  const action = resolvePlayerShortcut(event)
  if (action) {
    event.preventDefault()
    event.stopPropagation()
  }
  switch (action) {
    case 'pause': void control('pause', paused.value ? 0 : 1); break
    case 'stop': void stopAtStart(); break
    case 'nextVideo': navigateQueue('next'); break
    case 'previousVideo': navigateQueue('previous'); break
    case 'seekForward':
    case 'seekBackward':
      void control(action); break
    case 'nextChapter':
      void confirmedControl(t('playerNextChapter'), 'nextChapter'); break
    case 'previousChapter':
      void confirmedControl(t('playerPrevChapter'), 'previousChapter'); break
    case 'info': infoOpen.value = !infoOpen.value; wake(); break
    case 'advancedOptions': settingsRequest.value++; break
    case 'fullscreen': void toggleFullscreen(); break
    case 'pictureInPicture': void toggleMiniMode(); break
    case 'alwaysOnTop': void toggleAlwaysOnTop(); break
    case 'speedUp': adjustSpeed(0.1); break
    case 'speedDown': adjustSpeed(-0.1); break
    case 'normalSpeed': void confirmedControl(`${t('speed')} 1x`, 'speed', 1); break
    case 'volumeUp': adjustVolume(5); break
    case 'volumeDown': adjustVolume(-5); break
    case 'mute': void toggleMute(); break
    case 'cycleAudioTrack': cycleAudioTrack(); break
    case 'cycleSubtitle': cycleSubtitleTrack(); break
    case 'toggleSubtitle': toggleSubtitleTrack(); break
  }
  wake()
}
const playbackPanelOpen = ref(false)
const notesOpen = ref(false)
const quickCapturing = ref(false)
function seekFromNote(seconds: number) {
  void control('seek', seconds)
  wake()
}
async function quickScreenshotToNotes() {
  const s = snapshot.value
  if (!s || !active.value || quickCapturing.value) return
  quickCapturing.value = true
  try {
    const captured = await captureNoteFrame()
    if (!captured.imageDataUrl) {
      showOsd('当前画面暂未就绪，截图失败')
      return
    }
    const sourceId = s.sourceId || 'local'
    const itemId = s.itemId || s.displayPath || s.title
    await addVideoNote({
      mediaKey: `${sourceId}:${s.itemId || s.title}`,
      sourceId,
      itemId,
      mediaTitle: s.title || '未命名视频',
      timestampSeconds: captured.positionSeconds,
      durationSeconds: s.duration || 0,
      note: '视频截图',
      imageDataUrl: captured.imageDataUrl,
      playbackTarget: s.serverPlayback
        ? {
            kind: 'server',
            sourceId: s.sourceId,
            itemId: s.itemId,
            mediaSourceId: s.serverPlayback.mediaSourceId,
            title: s.title,
          }
        : s.displayPath && s.sourceId === 'local'
          ? {
              kind: 'file',
              sourceId: s.sourceId,
              itemId: s.itemId,
              path: s.displayPath,
              title: s.title,
            }
          : {
              kind: 'catalog',
              sourceId: s.sourceId,
              itemId: s.itemId,
              title: s.title,
            },
    })
    showOsd('已截图并保存到视频记录')
  } catch (err) {
    showOsd(asAppError(err).message || '截图失败')
  } finally {
    quickCapturing.value = false
    wake()
  }
}
onErrorCaptured(e => { error.value = asAppError(e).message; return false })
onMounted(async () => { window.addEventListener('keydown', key, true); wake(); void initializeDanmakuPreferences().catch(cause=>{error.value=asAppError(cause).message}); if (isNative()) { fullscreen.value = await getCurrentWindow().isFullscreen(); unresize = await getCurrentWindow().onResized(async () => { fullscreen.value = await getCurrentWindow().isFullscreen() }) } })
onUnmounted(() => { window.removeEventListener('keydown', key, true); if (hideTimer) clearTimeout(hideTimer); if (osdTimer) clearTimeout(osdTimer); unresize?.() })
</script>
<template>
  <AppFrame>
    <div class="soia-container bp-player-surface" :class="{ 'video-mode': videoReady, 'video-background': !videoReady, 'electron-playing': active, 'cursor-hidden': !controlsVisible, 'system-window-controls': hasLinuxSystemControls }" @mousemove="wake" @mouseleave="wake" @focusin="wake" @focusout="wake" @pointerdown.capture="keyboardNavigation = false" @click.self="wake">
      <DanmakuOverlay :comments="danmaku" :position="snapshot?.position||0" :playing="!paused && !buffering" :speed="snapshot?.speed||1" :enabled="danmakuEnabled" :filter="danmakuFilter" :presentation="danmakuPresentation"/>
      <SubtitleTools v-if="subtitleTools&&snapshot?.sessionId" :session-id="snapshot.sessionId" :timeline-revision="snapshot.timelineRevision" :title="snapshot.title" :initial-tab="searchTab" :filter="danmakuFilter" :enabled="danmakuEnabled" @enabled="setDanmakuEnabled" @filter="setDanmakuFilter" @close="subtitleTools=false" @comments="danmaku=$event"/>
      <PlayerHeader v-show="controlsVisible" :is-mac-os="isMac" :url="url ?? (snapshot?.displayPath || snapshot?.title || '')" :media-title="snapshot?.title || ''" :is-url-modified="!!url?.trim()" :is-file-loaded="!!active" :is-info-open="infoOpen" hide-playlist :is-playlist-open="false" :is-loading="openingAddress || snapshot?.state === 'loading'" :playback-title-mode="playbackPreferences.playbackTitleMode" :compact-mode-enabled="playbackPreferences.compactModeEnabled" :is-fullscreen="fullscreen" :info="info" :current-time="snapshot?.position || 0" :duration="snapshot?.duration || 0" :is-playing="!paused" :video-bitrate="playbackStats?.videoBitrate ?? 0" :hwdec-current="playbackStats?.hardwareDecoder ?? ''" :stats-rows="statsRows" :playback-speed="snapshot?.speed || 1" :video-tracks="video" :audio-tracks="audio" :sub-tracks="subtitles" @update:url="url = $event" @open-file-picker="choose" @load-file="submitAddress" @toggle-info="infoOpen = !infoOpen" @cast-popover-toggle="toggleCast" @window-error="error = asAppError($event).message" @mousedown.capture="dragPlayerHeader" />
      <ContentLoading v-if="waitingForVideo" class="soia-loading" :label="t('loadingVideo')" />
      <div v-else-if="snapshot?.state === 'error' && snapshot.error" class="soia-playback-failure">
        <p class="soia-playback-error" role="alert">{{ snapshot.error }}</p>
        <div class="soia-failure-actions">
          <button v-if="snapshot.queueRecoverable || snapshot.displayPath" class="soia-retry-btn" type="button" :disabled="retryingPlayback" @click="retryCurrentMedia">{{ retryingPlayback ? t('playerRetrying') : t('retry') }}</button>
          <button class="soia-open-another" type="button" @click="choose">{{ t('playerChooseAnother') }}</button>
          <button v-if="diagnosticId" type="button" class="soia-open-another" data-testid="copy-playback-diagnostic" @click="copyFailureDiagnostic">{{ t('playerCopyDiagnostic') }}</button>
        </div>
        <PlaybackQueue v-if="snapshot.queueRecoverable && snapshot.queue?.length" :items="snapshot.queue"
          :current-index="snapshot.queueIndex" @select="navigateQueue('queue', $event, snapshot)" />
      </div>
      <p v-if="osdMessage" class="soia-osd" data-testid="player-osd" role="status">{{ osdMessage }}</p>
      <p v-if="error || danmakuPreferencesError" class="soia-notice" role="alert" @click="error = ''">{{ error || danmakuPreferencesError }}</p>
      <div v-if="resumeBannerSeconds != null && !miniMode" class="soia-resume-banner" data-testid="resume-banner">
        <span>{{ t('resumeLocated') }} {{ formatTime(resumeBannerSeconds) }}</span>
        <span class="soia-resume-divider" />
        <button type="button" class="soia-resume-action" @click.stop="restartFromBeginning">{{ t('resumeStartOver') }}</button>
      </div>
      <div v-if="pendingResumeAskSeconds != null && !miniMode" class="soia-resume-ask" data-testid="resume-ask">
        <div class="soia-resume-ask-title">{{ t('resumeAskTitle') }}</div>
        <div class="soia-resume-ask-msg">{{ t('resumeAskMessage') }} {{ formatTime(pendingResumeAskSeconds) }}</div>
        <div class="soia-resume-ask-actions">
          <button type="button" class="soia-open-another" @click.stop="restartFromBeginning">{{ t('resumeStartOver') }}</button>
          <button type="button" class="soia-retry-btn" @click.stop="continueFromResumeAsk">{{ t('resumeContinue') }}</button>
        </div>
      </div>
      <div v-if="active && snapshot?.sessionId && !miniMode && (controlsVisible || notesOpen)" class="soia-notes-bar" :class="{ 'is-open': notesOpen }">
        <button type="button" class="soia-notes-toggle" :disabled="quickCapturing" data-testid="player-quick-screenshot" title="截屏并收藏到视频记录 (Cmd/Ctrl+Shift+S)" @click.stop="void quickScreenshotToNotes()">
          <Camera :size="15" />
          <span>{{ quickCapturing ? '截图中...' : '截图' }}</span>
        </button>
        <button type="button" class="soia-notes-toggle" :class="{ 'is-open': notesOpen }" data-testid="player-notes-toggle" title="视频笔记 (Cmd/Ctrl+Shift+N)" @click.stop="notesOpen = !notesOpen; wake()">
          <NotebookPen :size="15" />
          <span>笔记</span>
        </button>
      </div>
      <PlayerNotesDrawer :snapshot="snapshot" :open="notesOpen" @close="notesOpen = false" @seek="seekFromNote" />
      <button v-if="skipSegment && !miniMode" class="soia-skip-segment" :class="{ 'is-panel-open': playbackPanelOpen }" :disabled="skipPending" @click.stop="skipCurrentServerSegment">
        {{ t(skipSegmentLabel[skipSegment.kind]) }}
      </button>
      <ElectronPlayback v-if="active && snapshot?.sessionId" ref="electronPlaybackRef" :snapshot="snapshot" :visible="controlsVisible"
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
        @native-subtitle-style="appearance" @reset-native-subtitle-style="resetAppearance" @panel-change="playbackPanelOpen = $event" />
    </div>
  </AppFrame>
</template>
<style scoped>
.system-window-controls :deep(.top-bar__window-controls) { display: none; }
.soia-container.video-mode { transition: none; }
.soia-container.video-background { background: #000; transition: none; }
.soia-skip-segment{position:absolute;right:32px;bottom:112px;z-index:2040;border-radius:999px;padding:8px 18px;background:rgba(20,22,26,.88);color:#fff;border:1px solid rgba(255,255,255,.25);cursor:pointer;transition:right .2s ease}
.soia-skip-segment.is-panel-open{right:min(372px, calc(44vw + 32px))}
.soia-notes-bar{position:absolute;top:58px;right:22px;z-index:2140;display:inline-flex;align-items:center;gap:8px;transition:right .2s ease}
.soia-notes-bar.is-open{right:min(380px, calc(42vw + 20px))}
.soia-notes-toggle{display:inline-flex;align-items:center;gap:6px;padding:7px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.22);background:rgba(20,22,26,.82);color:#fff;font-size:13px;font-weight:500;cursor:pointer;backdrop-filter:blur(10px);transition:background .15s ease}
.soia-notes-toggle:hover,.soia-notes-toggle.is-open{background:var(--bp-brand-primary,#8b5cf6);border-color:transparent}
.soia-notes-toggle:disabled{opacity:.6;cursor:default}
.soia-resume-banner{position:absolute;left:32px;bottom:112px;z-index:2040;display:flex;align-items:center;gap:10px;border-radius:999px;padding:8px 16px;background:rgba(20,22,26,.86);color:#fff;border:1px solid rgba(255,255,255,.24);font-size:13px;backdrop-filter:blur(8px)}
.soia-resume-divider{width:1px;height:14px;background:rgba(255,255,255,.32)}
.soia-resume-action{background:none;border:none;color:#4ade80;font-weight:600;cursor:pointer;padding:0;font-size:13px}
.soia-resume-ask{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2060;min-width:260px;padding:18px 22px;border-radius:16px;background:rgba(20,22,26,.92);color:#fff;border:1px solid rgba(255,255,255,.22);text-align:center;backdrop-filter:blur(10px)}
.soia-resume-ask-title{font-size:16px;font-weight:600;margin-bottom:6px}
.soia-resume-ask-msg{font-size:13px;color:rgba(255,255,255,.8);margin-bottom:14px}
.soia-resume-ask-actions{display:flex;justify-content:center;gap:10px}
@media (max-width: 700px){.soia-skip-segment.is-panel-open{right:32px}}
.soia-loading{position:absolute;inset:0;pointer-events:none}
.soia-playback-failure { margin: auto; padding: 0 24px; text-align: center; color: #fff; }
.soia-playback-error { max-width: min(460px, calc(100vw - 48px)); margin: 0 auto 14px; font-size: 14px; line-height: 1.55; }
.soia-failure-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px; margin-bottom: 8px; }
.soia-retry-btn { color: var(--bp-brand-on-primary, #1a0d02); background: var(--primary, #f3903f); border: 1px solid transparent; border-radius: var(--bp-radius-sm); padding: 8px 16px; font: inherit; font-weight: 500; cursor: pointer; transition: opacity .15s; }
.soia-retry-btn:hover:not(:disabled) { opacity: .9; }
.soia-retry-btn:disabled { opacity: .55; cursor: default; }
.soia-retry-btn:focus-visible { outline: 2px solid var(--bp-border-focus, #f3903f); outline-offset: 2px; }
.soia-open-another { color: #fff; background: rgb(255 255 255 / 12%); border: 1px solid rgb(255 255 255 / 28%); border-radius: var(--bp-radius-sm); padding: 8px 16px; font: inherit; cursor: pointer; }
.soia-open-another:focus-visible { outline: 2px solid var(--bp-border-focus, #f3903f); outline-offset: 2px; }
.soia-playback-failure :deep(.electron-queue-popover) { position: static; margin: 12px auto 0; text-align: left; }
.soia-osd { position: absolute; top: 68px; left: 50%; transform: translateX(-50%); padding: 8px 16px; border-radius: var(--bp-radius-pill); background: rgba(20, 22, 26, .82); color: #fff; font-size: 13px; font-weight: 500; pointer-events: none; z-index: 2050; backdrop-filter: blur(8px); }
.soia-notice { position: absolute; bottom: 100px; left: 15%; right: 15%; padding: 16px; background: #161b22e8; color: white; border-radius: var(--bp-radius-md); z-index: 2100; text-align: center; }
</style>
