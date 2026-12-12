<script setup lang="ts">
import { groupLyricDisplayLines } from '@/features/music/mineradio/lyricPresentation'
import { readLyricOffset, writeLyricOffset } from '@/features/music/mineradio/lyricTiming'
import { ListeningRecorder } from '@/features/music/mineradio/listening'
import MineradioDetails from '@/features/music/mineradio/MineradioDetails.vue'
import { musicSourceLabel, collectionSourceLabels, ownedDetailCollection } from '@/features/music/mineradio/detailPresentation'
import { getCurrentWindow } from '@tauri-apps/api/window'
import MineradioVisualConsole from '@/features/music/mineradio/MineradioVisualConsole.vue'
import MineradioArchives from '@/features/music/mineradio/MineradioArchives.vue'
import MineradioPresets from '@/features/music/mineradio/MineradioPresets.vue'
import {musicPlaybackSource, selectedMusicTrackIndex} from '@/features/music/playbackSource'
import {useFileSourcesStore} from '@/stores/fileSources'
import {resolveMediaURL} from '@/features/media/mediaPorts'
import { cachedArtwork, originalArtwork } from '@/features/library/artworkCache'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, shallowRef } from 'vue'
import { KeyboardState, useAppStore, useKeyboardStore } from '../store'
import useMusicLibraryStore from '../store/musiclibrary'
import useMusicPlayerStore, { type MusicPlayerState } from '../store/musicplayerstore'
import message from '../utils/message'
import { TestAlt, TestKey, TestShift } from '../utils/keyboardhelper'
import { enrichPlayingTrack } from '../utils/musicHeadMetadata'
import { getRawUrl } from '../utils/proxyhelper'
import UserDAL from '../user/userdal'
import useMediaServerRegistryStore from '../store/mediaServerRegistry'
import {waitForMusicTimeline} from '@/features/music/resumeReady'
import { getMediaServerPlaybackInfo } from '../media-server/contentGateway'
import type { IPageMusicTrack } from '../store/appstore'
import { fetchMusicMetadata, findActiveLineIndex, parseLrc, type LyricLine, type MusicMetadata } from '../utils/musicMetadata'
import { bindAudio, effectSettings, freqs, ensureInit as initAudioEngine } from '../module/audioplayer/index'
import { shouldHandleMusicPlayerDblClick } from '../utils/pageMusicEvents'
import { MUSIC_TRACK_LIST_CHANGED, loadMusicTrackList, musicTrackKey, saveMusicTrackList } from '../utils/musicPlayerStorage'
import { RotateCcw, X } from 'lucide-vue-next'
import MusicImmersiveStage from './music/MusicImmersiveStage.vue'
import MusicFlowingLyrics from './music/MusicFlowingLyrics.vue'
import { provideMusicDownloads } from '../utils/useMusicDownloads'
import { DEFAULT_FLOWING_COLORS, type FlowingColors } from '../utils/radio/FlowingLyrics'
import MusicBottomConsole from './music/MusicBottomConsole.vue'
import MineradioBeatDialog from '@/features/music/mineradio/MineradioBeatDialog.vue'
import MusicMiniQueue from './music/MusicMiniQueue.vue'
import { fadeTo } from '../module/audioplayer/index'
import MusicQueuePanel from './music/MusicQueuePanel.vue'
import CustomLyricModal from '../components/radio/CustomLyricModal.vue'
import {readCustomLyrics,saveCustomLyrics,removeCustomLyrics,readLyricSourcePreference,saveLyricSourcePreference} from '@/features/music/mineradio/customLyrics'
import CoverCropModal from '../components/radio/CoverCropModal.vue'
import { DEFAULT_MUSIC_FX, normalizeMusicFxConfig, type MusicFxConfig } from '../utils/radio/FxConfig'
import type { ShelfCard } from '../utils/radio/ShelfManager'
import { deleteMineradioValue, getMineradioValue, setMineradioValue } from '../utils/radio/MineradioStorage'
import { extractCoverPalette, type CoverPalette } from '../utils/radio/CoverColorExtractor'
import { analyzeAudioSourceBeat } from '../utils/radio/BeatAnalyzer'
import {blocksMusicSceneInput,hasVisibleMusicDialog} from '@/features/music/mineradio/sceneInput'
import { getCachedBeatMap, type CachedBeatMap } from '../utils/radio/BeatMapCache'
import { DEFAULT_MINERADIO_HOTKEYS, HOTKEY_SETTINGS_KEY, defaultScopedHotkeys, defaultHotkeySettings, scopedHotkeyItems, loadHotkeySettings, saveHotkeySettings, updateHotkeyScope, hotkeyAccelerator, hotkeyCategory, hasHotkeyConflict, hotkeyFromEvent, type MineradioHotkey, type HotkeyScope } from '../utils/radio/HotkeyConfig'
import { LOCAL_PLAYLISTS_CHANGED, addTracksToList, createPlaylist, readPlaylistState, mutatePlaylists, type LocalPlaylist } from '../utils/radio/LocalPlaylistManager'
import { t } from '../i18n'

const props = defineProps<{ embedded?: boolean; nativeWindow?: boolean; sidePanel?: boolean; fullPage?: boolean; active?:boolean }>()
const emit = defineEmits<{ (e: 'state-change', state: MusicPlayerState): void }>()

const appStore = useAppStore()
const keyboardStore = useKeyboardStore()
const musicPlayerStore = useMusicPlayerStore()
const continuationLibrary = useMusicLibraryStore()
const mediaServerRegistry = useMediaServerRegistryStore()
const fileSources = useFileSourcesStore()
const localMusicSourceIds = computed(() => fileSources.snapshot.localFolders.map(source => source.id))
let musicSessionId = ''
const musicSpectrumSession = ref('')
const listeningRecorder=new ListeningRecorder({getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)})
let usingAudioDecks = false
const musicAudioCapable = ref(false)
const automaticContinuation = ref(loadJson('pm.automaticContinuation', false))
const crossfadeEnabled = ref(loadJson('pm.crossfadeEnabled', false))
const fadeInMs = ref(normalizeFadeMs(loadJson('pm.fadeInMs', 460), 460))
const fadeOutMs = ref(normalizeFadeMs(loadJson('pm.fadeOutMs', 420), 420))
let transportRevision = 0
let transportIntent: boolean | null = null
function normalizeFadeMs(value: unknown, fallback: number) { return typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(0, Math.min(3000, value))) : fallback }
function setFade(which: 'in' | 'out', value: number) {
  const target = which === 'in' ? fadeInMs : fadeOutMs
  target.value = normalizeFadeMs(value, which === 'in' ? 460 : 420)
  saveJson(which === 'in' ? 'pm.fadeInMs' : 'pm.fadeOutMs', target.value)
}
let preparedMusic: { key: string; id: string; owner: string; source:{url:string;headers:Record<string,string>} } | null = null
let preparingMusic = false
let transitionEpoch = 0
let attemptedMusicKey = ''

function cancelMusicTransition() {
  transportRevision++; transportIntent = null
  transitionEpoch++
  preparedMusic = null; preparingMusic = false; attemptedMusicKey = ''
  if (usingAudioDecks && musicSessionId) void window.WebMusicAudioControl?.({ sessionId: musicSessionId, action: 'cancelTransition' })
}
function toggleAutomaticContinuation() {
  automaticContinuation.value = !automaticContinuation.value
  saveJson('pm.automaticContinuation', automaticContinuation.value)
  cancelMusicTransition()
}
function toggleMusicCrossfade() {
  if (!musicAudioCapable.value) return
  crossfadeEnabled.value = !crossfadeEnabled.value
  saveJson('pm.crossfadeEnabled', crossfadeEnabled.value)
  cancelMusicTransition()
}
async function appendContinuation(): Promise<boolean> {
  const owner = musicSessionId, key = currentKey.value, epoch = transitionEpoch
  if (!continuationLibrary.loaded) await continuationLibrary.loadFromDB()
  await continuationLibrary.loadAllTracks()
  if (musicDisposed || owner !== musicSessionId || key !== currentKey.value || epoch !== transitionEpoch || !automaticContinuation.value) return false
  const keys = new Set(playlist.value.map(musicTrackKey))
  const current = continuationLibrary.tracks.find(track => musicTrackKey(track) === currentKey.value)
  const candidates = continuationLibrary.tracks.filter(track => !keys.has(musicTrackKey(track)))
  const score = (track: typeof candidates[number]) =>
    (current?.artist && track.artist === current.artist ? 2 : 0) + (current?.album && track.album === current.album ? 1 : 0)
  candidates.sort((left, right) => score(right) - score(left))
  if (!candidates.length) return false
  const next = candidates[0]
  playlist.value.push({ ...next, password: '', icon: '', thumbnail: next.cover_url || next.thumbnail || '' })
  return true
}
async function prepareMusicTransition() {
  const key = currentKey.value
  if (!usingAudioDecks || !crossfadeEnabled.value || !playing.value || dur.value <= 6 || mode.value === 'loop-one'
    || dur.value - curTime.value > 12 || dur.value - curTime.value <= 0 || preparingMusic || preparedMusic || attemptedMusicKey === key) return
  attemptedMusicKey = key; preparingMusic = true
  const epoch = transitionEpoch, owner = musicSessionId
  try {
    let index = curIdx.value + 1
    if (index >= playlist.value.length && automaticContinuation.value) await appendContinuation()
    if (index >= playlist.value.length) index = mode.value === 'loop-list' ? 0 : -1
    if (index < 0 || musicTrackKey(playlist.value[index]) === key) return
    const nextKey = musicTrackKey(playlist.value[index])
    const source = await resolveUrl(index)
    if (musicDisposed || epoch !== transitionEpoch || owner !== musicSessionId || !source.url) return
    const id = crypto.randomUUID()
    const result = await window.WebMusicAudioLoad({ ...source, sessionId: id, ownerSessionId: owner, prepare: true, audioOnly: true })
    if (result?.ok && epoch === transitionEpoch && owner === musicSessionId) {
      const filters = freqs.map(frequency => `equalizer=f=${frequency}:t=o:w=1:g=${effectSettings.eq[`hz${frequency}`]}`)
      if (effectSettings.panner.enabled) filters.push(`apulsator=hz=${Math.max(0.01, Math.min(2, effectSettings.panner.speed / 100))}:amount=1`)
      const effects = await window.WebMusicAudioControl({ sessionId: id, action: 'setVideoProperty', property: 'af', propertyValue: `lavfi=[${filters.join(',')}]` })
      if(effects?.ok!==true)throw Error('Prepared effects unavailable')
      const speed = await window.WebMusicAudioControl({ sessionId: id, action: 'setSpeed', value: effectSettings.pitchShifter.playbackRate })
      if(speed?.ok!==true)throw Error('Prepared speed unavailable')
      if(!musicDisposed&&epoch===transitionEpoch&&owner===musicSessionId)preparedMusic = { key: nextKey, id, owner, source }
    }
  } catch {
    if(!musicDisposed&&epoch===transitionEpoch&&owner===musicSessionId)void window.WebMusicAudioControl({sessionId:owner,action:'cancelTransition'}).catch(()=>{})
    // The current track continues; normal completion can resolve its next source again.
  }
  finally { if (epoch === transitionEpoch) preparingMusic = false }
}
async function activatePreparedMusic(status: any): Promise<boolean> {
  const pending = preparedMusic
  if (!pending || !usingAudioDecks || !crossfadeEnabled.value || !playing.value || !status.preparedReady
    || status.preparedSessionId !== pending.id || pending.owner !== musicSessionId
    || dur.value - curTime.value > 3 || mode.value === 'loop-one') return false
  const nextIndex = playlist.value.findIndex(track => musicTrackKey(track) === pending.key)
  if (nextIndex < 0) { cancelMusicTransition(); return false }
  preparedMusic = null
  const generation = musicLoadGeneration
  const result = await window.WebMusicAudioControl({ sessionId: pending.owner, action: 'activatePrepared', nextSessionId: pending.id })
  if (!result?.ok || musicDisposed || generation !== musicLoadGeneration || musicSessionId !== pending.owner) return false
  // A committed handoff must stay in sync even if cancel/seek was pressed while it completed.
  const committedIndex=playlist.value.findIndex(track=>musicTrackKey(track)===pending.key)
  if(committedIndex<0){await window.WebMusicAudioControl({sessionId:pending.id,action:'stop'});void loadIdx(Math.min(curIdx.value,playlist.value.length-1),true);return false}
  advanceMusicLoadGeneration();cancelBeatAnalysis(false);metaTok++;meta.value=null;metaLoad.value=false
  beatMap.value=null;beatInfo.value=null;customLyricAppliedKey=''
  musicSessionId = pending.id; curIdx.value = committedIndex; musicEnded = false
  musicSpectrumSession.value = musicSessionId
  curTime.value = 0; dur.value = 0; attemptedMusicKey = ''; lastMetaQueryKey = ''
  loadLyricTimeOffsetForTrack(curTrack.value)
  void loadCustomCoverForTrack(curTrack.value)
  void loadCustomLyricForTrack().then(applied => { if (!applied) void loadMeta() })
  enrichPlayingTrack(curTrack.value,pending.source)
  pushRec(curTrack.value)
  return true
}

let musicLoadGeneration = 0
let musicDisposed = false
let musicStatusTimer: ReturnType<typeof setTimeout> | undefined
let musicPollingStarted = false
let musicEnded = false
let musicSourceReady = false
let musicLoadPending: number | undefined
let musicEndAdvanceEnabled = false

function advanceMusicLoadGeneration() {
  cancelProgressDrag?.()
  return ++musicLoadGeneration
}

const restoreAuditEnabled = import.meta.env.VITE_MUSIC_RESTORE_AUDIT === '1'
type RestorePhase = 'source' | 'capability' | 'load' | 'volume' | 'effects' | 'timeline' | 'seek' | 'transport' | 'ready'
const restoreAudit = ref('')

function failMusicPlayback() {
  cancelProgressDrag?.()
  transportRevision++; transportIntent = null
  musicSourceReady = false
  musicEndAdvanceEnabled = false
  loading.value = false; playing.value = false
  errMsg.value = t('music.playbackUnavailable')
  markControlsVisible()
  const control = usingAudioDecks ? window.WebMusicAudioControl : window.WebMpvEmbeddedControl
  // Stop only this session; a late failure must never stop its replacement.
  try { void control?.({sessionId:musicSessionId,action:'stop'}).catch(()=>{}) } catch {}
}

async function mpvMusicControl(action: string, value?: number, extra?: Record<string, unknown>) {
  if (action === 'stop') cancelProgressDrag?.()
  if (!musicSessionId || musicDisposed) return
  if (action === 'seek') cancelMusicTransition()
  const owner = musicSessionId
  const generation = musicLoadGeneration
  const control = usingAudioDecks ? window.WebMusicAudioControl : window.WebMpvEmbeddedControl
  let result
  try { result = await control?.({ action, value, sessionId: owner, ...extra }) }
  catch { if (!musicDisposed && owner === musicSessionId && generation === musicLoadGeneration) failMusicPlayback(); return {ok:false} }
  if (musicDisposed || owner !== musicSessionId || generation !== musicLoadGeneration) return
  if (result && !result.ok) failMusicPlayback()
  return result
}

async function pollMusicStatus() {
  const owner = musicSessionId
  const generation = musicLoadGeneration
  try {
    // The load owns transport until its checkpoint has been applied.
    if (!musicSourceReady || musicLoadPending === generation) return
    const result = await (usingAudioDecks ? window.WebMusicAudioStatus?.() : window.WebMpvEmbeddedStatus?.())
    if (musicDisposed || owner !== musicSessionId || generation !== musicLoadGeneration) return
    if (!musicSourceReady) return
      if (result?.sessionId && result.sessionId !== owner) {
        cancelProgressDrag?.(); playing.value = false; musicSourceReady = false; return
      }
    if (result?.ok && result.status) {
      const status = result.status
      loading.value = !!status.loading || !!status.buffering
      // Buffering suspends audio output without changing the user's play intent.
      playing.value = transportIntent ?? (!status.paused && !status.ended && (!!status.playing || loading.value))
      if (Number.isFinite(status.position)) curTime.value = Math.max(0, status.position)
      if (Number.isFinite(status.duration)) dur.value = Math.max(0, status.duration)
      if (usingAudioDecks && !result.transitioning) {
        void prepareMusicTransition()
        if (await activatePreparedMusic(result)) return
      }
      if (status.ended && musicEndAdvanceEnabled && !musicEnded) {
        sampleListening(); listeningRecorder.complete(owner); musicEnded = true; playNext(true)
      }
    } else if (result?.error) { failMusicPlayback() }
  } catch (error: any) {
    if (!musicDisposed && owner === musicSessionId && generation === musicLoadGeneration) failMusicPlayback()
  } finally {
    if (!musicDisposed) musicStatusTimer = setTimeout(pollMusicStatus, 250)
  }
}

async function applyMpvMusicEffects() {
  if (!musicSourceReady) return
  const filters = freqs.map(frequency => `equalizer=f=${frequency}:t=o:w=1:g=${effectSettings.eq[`hz${frequency}`]}`)
  if (effectSettings.panner.enabled) filters.push(`apulsator=hz=${Math.max(0.01, Math.min(2, effectSettings.panner.speed / 100))}:amount=1`)
  await mpvMusicControl('setVideoProperty', undefined, { property: 'af', propertyValue: `lavfi=[${filters.join(',')}]` })
  await mpvMusicControl('setSpeed', effectSettings.pitchShifter.playbackRate)
}

watch(effectSettings, () => { void applyMpvMusicEffects() }, { deep: true })

keyboardStore.$subscribe((_m: any, state: KeyboardState) => {
  if(props.active===false)return
  if (document.querySelector('.mineradio-detail')) return
  if (document.activeElement instanceof Element && document.activeElement.closest('.mineradio-visual-console')) return
  if(blocksMusicSceneInput(document.activeElement))return
  if (props.sidePanel) return // Embedded playback must not capture the main window's shortcuts.
  if (TestAlt('f4', state.KeyDownEvent, handleHide)) return
  if (TestAlt('m', state.KeyDownEvent, handleMin)) return
  if (TestAlt('enter', state.KeyDownEvent, handleMax)) return
  if (TestKey('f11', state.KeyDownEvent, handleMax)) return
  if (TestKey(' ', state.KeyDownEvent, togglePlay)) return
  if (TestShift('arrowright', state.KeyDownEvent, () => playNext(false))) return
  if (TestShift('arrowleft', state.KeyDownEvent, playPrev)) return
  if (TestKey('arrowright', state.KeyDownEvent, () => seekRel(5))) return
  if (TestKey('arrowleft', state.KeyDownEvent, () => seekRel(-5))) return
  if (TestKey('escape', state.KeyDownEvent, () => { immersiveMode.value = false; controlsVisible.value = true })) return
  if (TestKey('arrowup', state.KeyDownEvent, () => setVol(Math.min(1, vol.value + 0.05)))) return
  if (TestKey('arrowdown', state.KeyDownEvent, () => setVol(Math.max(0, vol.value - 0.05)))) return
})

const onKeyDown = (e: KeyboardEvent) => {
  if(props.active===false)return
  if (props.sidePanel && !musicPlayerStore.panelVisible) return
  const el = (e.target || e.srcElement) as any
  // This listener runs in window capture, before the dialog can stop bubbling.
  if (el instanceof Element && el.closest('.mineradio-detail,.mineradio-visual-console,.beat-modal-mask,.lyric-mask')) return
  if (hasVisibleMusicDialog('.arco-modal-container')) return
  if (showHotkeyModal.value && hotkeyCaptureId.value) {
    const item=activeHotkeyItems.value.find(item=>item.id===hotkeyCaptureId.value)
    if(item)captureHotkey(e,item)
    return
  }
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
  if (e.key.toLowerCase() === 'escape' && showCustomLyric.value) {e.preventDefault();closeCustomLyricEditor();return}
  if (e.key.toLowerCase() === 'escape' && showBeatModal.value) {
    e.preventDefault()
    if (beatAnalyzing.value) cancelBeatAnalysis()
    else closeBeatDialog()
    return
  }
  if (e.key.toLowerCase() === 'escape' && (showVisualGuide.value || showHotkeyModal.value || showBeatModal.value || showTrackDetail.value || showCustomLyric.value || showCoverCrop.value || hotkeyCaptureId.value)) {
    e.preventDefault()
    showVisualGuide.value = false
    showHotkeyModal.value = false
    showBeatModal.value = false
    showTrackDetail.value = false
    showCustomLyric.value = false
    showCoverCrop.value = false
    hotkeyCaptureId.value = ''
    return
  }
  if (e.key === 'Escape' && flowingLyricsVisible.value) { e.preventDefault(); e.stopPropagation(); if (showFxPanel.value) showFxPanel.value = false; else showLyrics.value = false; return }
  if (blocksMusicSceneInput(e.target)) return
  if (handleCustomHotkey(e)) return
  keyboardStore.KeyDown(e)
}

type PlayMode = 'list' | 'loop-list' | 'loop-one' | 'shuffle'
type PanelTab = 'queue' | 'fav' | 'recent' | 'playlists' | 'podcasts'


const COLOR_LAB_PRESETS = [
  { label: () => t('music.colorCyan'), color: '#00f5d4' },
  { label: () => t('music.colorChampagne'), color: '#f4d28a' },
  { label: () => t('music.colorNeon'), color: '#ff7aa2' },
  { label: () => t('music.colorIceBlue'), color: '#7fd8ff' },
  { label: () => t('music.colorViolet'), color: '#b78cff' },
  { label: () => t('music.colorMint'), color: '#9cffdf' },
  { label: () => t('music.colorCorona'), color: '#fff0b8' },
  { label: () => t('music.colorDarkRed'), color: '#ff5c6c' }
]

const audioRef = shallowRef<HTMLAudioElement | null>(null)
const playlist = ref<IPageMusicTrack[]>([])
const curIdx = ref(0)
const playing = ref(false)
const loading = ref(false)
const curTime = ref(0)
const dur = ref(0)
const vol = ref(0.8)
const muted = ref(false)
const mode = ref<PlayMode>('loop-list')
const queueShuffled = ref(false)
let originalQueue: IPageMusicTrack[] | null = null
function toggleQueueShuffle() {
  cancelMusicTransition()
  const selected = currentKey.value
  if (originalQueue) {
    const remaining = [...playlist.value]
    const restored = originalQueue.flatMap(track => {
      const index = remaining.findIndex(candidate => musicTrackKey(candidate) === musicTrackKey(track))
      return index < 0 ? [] : remaining.splice(index, 1)
    })
    playlist.value = [...restored, ...remaining]
    originalQueue = null
    queueShuffled.value = false
  } else {
    originalQueue = [...playlist.value]
    const reordered = [...playlist.value]
    for (let i = reordered.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[reordered[i], reordered[j]] = [reordered[j], reordered[i]]
    }
    playlist.value = reordered
    queueShuffled.value = true
  }
  curIdx.value = playlist.value.findIndex(track => musicTrackKey(track) === selected)
  if (mode.value === 'shuffle') mode.value = 'loop-list'
}
function toggleQueueRepeat() {
  cancelMusicTransition()
  mode.value = mode.value === 'loop-one' ? 'loop-list' : 'loop-one'
  saveJson('pm.mode', mode.value)
}

const showLyrics = ref(false)
const lyricPresentation = ref<'standard' | 'flowing'>(loadJson<string>('pm.lyricPresentation', 'standard') === 'flowing' ? 'flowing' : 'standard')
const flowingColors = ref<FlowingColors>({ ...DEFAULT_FLOWING_COLORS, ...loadJson('pm.flowingColors', {}) })
const flowingLyricsVisible = computed(() => showLyrics.value && lyricPresentation.value === 'flowing')
watch(lyricPresentation, value => saveJson('pm.lyricPresentation', value))
watch(flowingColors, value => saveJson('pm.flowingColors', value), { deep: true })
const showPanel = ref(false)
const showQueue = ref(false)
const queueFocusHovered=ref(false)
const queueFocusActive=computed(()=>props.active!==false&&(showPanel.value||showQueue.value)&&queueFocusHovered.value)
watch([showPanel,showQueue,()=>props.active],()=>{queueFocusHovered.value=false})
const playerRoot = shallowRef<HTMLElement | null>(null)
let queueBoundsObserver: ResizeObserver | undefined
const panelTab = ref<PanelTab>('queue')
const errMsg = ref('')
const seekPreview = ref<number | null>(null)
let cancelProgressDrag: (() => void) | undefined
const shuffleHist = ref<number[]>([])
const favs = ref<IPageMusicTrack[]>([])
const recents = ref<IPageMusicTrack[]>([])
const listFilter = ref('')
const showFxPanel = ref(false)
const showCustomLyric = ref(false)
const customEditorText=ref(''),customEditorError=ref(''),customReadError=ref('')
const customEditorBusy=ref(false),customEditorLoading=ref(false),customEditorReadFailed=ref(false)
let customEditorSerial=0
const lyricSourceBusy=ref(false)
let lyricSourceSerial=0
const showCoverCrop = ref(false)
const showTrackDetail = ref(false)
const trackDetailKind = ref<'song' | 'album' | 'artist'>('song')
const detailLoading = ref(false), detailLoadError = ref('')
async function loadDetailCatalog() {
  if (detailLoading.value) return
  detailLoading.value=true;detailLoadError.value=''
  try { await continuationLibrary.loadAllTracks() }
  catch { detailLoadError.value=t('music.detail.partial') }
  finally { detailLoading.value=false }
}
function openTrackDetail(kind: 'song' | 'album' | 'artist' = 'song') {
  if (!curTrack.value) return
  trackDetailKind.value=kind;showTrackDetail.value=true
  if(kind!=='song')void loadDetailCatalog()
}
const showVisualGuide = ref(false)
const showHotkeyModal = ref(false)
const showBeatModal = ref(false)
const beatDialogStatus = ref('')
const beatDialogFailed = ref(false)
const showCollectModal = ref(false)
const hotkeyCaptureId = ref('')
const hotkeySaveError = ref('')
const hotkeyScope = ref<HotkeyScope>('local')
const hotkeyConfigReadFailed = ref(false)
const globalHotkeyResults = ref<Record<string,'registered'|'failed'>>({})
let hotkeySettingsSnapshot = defaultHotkeySettings()
let hotkeyRegistrationVersion = 0
let hotkeyRegistrationQueue:Promise<void> = Promise.resolve()
watch(hotkeyScope,()=>{hotkeyCaptureId.value=''})
const hotkeyPanel = ref<HTMLElement|null>(null)
let hotkeyOpener:HTMLElement|null=null
watch(showHotkeyModal,async visible=>{
  if(visible){hotkeyOpener=document.activeElement as HTMLElement;await nextTick();hotkeyPanel.value?.querySelector<HTMLButtonElement>('button')?.focus()}
  else {hotkeyCaptureId.value='';if(hotkeyOpener?.isConnected)hotkeyOpener.focus()}
})
function hotkeyModalKeydown(event:KeyboardEvent){
  if(event.key==='Escape'){event.preventDefault();if(hotkeyCaptureId.value)hotkeyCaptureId.value='';else showHotkeyModal.value=false;return}
  if(event.key!=='Tab'||hotkeyCaptureId.value)return
  const buttons=Array.from(hotkeyPanel.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[])
  if(!buttons.length)return
  const index=buttons.indexOf(document.activeElement as HTMLButtonElement)
  event.preventDefault();buttons[(index+(event.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus()
}
const globalHotkeysEnabled = ref(false)
const globalHotkeyStatus = ref('')
const showSplash = ref(false)
provideMusicDownloads()
const desktopLyricsOn = ref(false)
const lyricTimeOffsetSec = ref(0)
const lyricTimingError = ref('')
const desktopLyricsClickThrough = ref(false)
const desktopLyricsLocked = ref(false)
const desktopLyricFps = ref(60)
const desktopLyricFontSize = ref(40)
const desktopLyricPrimaryColor = ref('#fff9e8')
const desktopLyricSecondaryColor = ref('#d3e5ec')
const desktopLyricOpacity = ref(1)
const desktopLyricY = ref(0.5)
const desktopLyricBgOpacity = ref(0.42)
const desktopLyricShake = ref(0.16)
const desktopLyricFontFamily = ref('system')
const desktopLyricHighlightFollow = ref(true)
const diySimpleMode = ref(false)
const immersiveMode = ref(false)
const autoHideControls = ref(false)
const controlsVisible = ref(true)
const customCoverUrl = ref('')
const visualFx = ref<MusicFxConfig>({ ...DEFAULT_MUSIC_FX })
const stageRef=ref<InstanceType<typeof MusicImmersiveStage>|null>(null)
const bottomConsoleRef=ref<InstanceType<typeof MusicBottomConsole>|null>(null)
const sceneZoomPercent=ref(100)
const coverPalette = ref<CoverPalette | null>(null)
const beatAnalyzing = ref(false)
let beatAnalysisController:AbortController|null=null
const beatAnalyzingMode = ref<'mr' | 'dj' | null>(null)
const beatInfo = ref<{ mode: 'mr' | 'dj'; bpm: number; peaks: number; updatedAt: number } | null>(null)
const beatMap = ref<CachedBeatMap | null>(null)
const beatChipVisible = ref(false)
const localPlaylists = ref<LocalPlaylist[]>([])
const localPlaylistError=ref('')
const collectNewPlaylistName = ref('')
const collectTargetTrack = ref<IPageMusicTrack | null>(null)
const gestureHudVisible = ref(false)
const gestureHudText = ref(t('music.gestureHudEnabled'))
const visualGuideIndex = ref(0)
const visualGuideItems = [
  { title: () => t('music.guideStageTitle'), text: () => t('music.guideStageText'), spot: 'stage' },
  { title: () => t('music.guideLyricsTitle'), text: () => t('music.guideLyricsText'), spot: 'bottom' },
  { title: () => t('music.guideShelfTitle'), text: () => t('music.guideShelfText'), spot: 'shelf' },
  { title: () => t('music.guideConsoleTitle'), text: () => t('music.guideConsoleText'), spot: 'fx' }
]
const visualGuideCurrent = computed(() => visualGuideItems[visualGuideIndex.value] || visualGuideItems[0])
const hotkeyItems = ref<MineradioHotkey[]>(DEFAULT_MINERADIO_HOTKEYS.map((item) => ({ ...item })))
const globalHotkeyItems = ref<MineradioHotkey[]>(defaultScopedHotkeys('global'))
const activeHotkeyItems = computed(()=>hotkeyScope.value==='local'?hotkeyItems.value:globalHotkeyItems.value)
const hotkeyGroups = computed(()=>(['playback','volume','window','lyrics'] as const).map(id=>({id,items:activeHotkeyItems.value.filter(item=>hotkeyCategory(item.id)===id)})))
function hotkeyCategoryLabel(id:ReturnType<typeof hotkeyCategory>){return {playback:t('music.hotkeyCategoryPlayback'),volume:t('music.hotkeyCategoryVolume'),window:t('music.hotkeyCategoryWindow'),lyrics:t('music.hotkeyCategoryLyrics')}[id]}


let clockRaf = 0
let controlsTimer: number | null = null
let beatChipTimer: number | null = null
let offGlobalHotkey: (() => void) | null = null

const meta = ref<MusicMetadata | null>(null)
const metaLoad = ref(false)
let metaTok = 0
let lastMetaQueryKey = ''
let customLyricAppliedKey = ''

const curTrack = computed(() => playlist.value[curIdx.value])
const nextQueued = computed(() => {
  if(!playlist.value.length||!curTrack.value)return undefined
  const index=(curIdx.value+1)%playlist.value.length,track=playlist.value[index]
  return musicPlaybackSource(track)?{index,key:musicTrackKey(track),title:track.title||stripExt(track.file_name),artist:track.artist||'',coverUrl:cachedArtwork(track.thumbnail)||''}:undefined
})
const title = computed(() => meta.value?.title || curTrack.value?.title || stripExt(curTrack.value?.file_name || ''))
const ext = computed(() => {
  const t = curTrack.value
  if (!t) return ''
  if (t.ext) return t.ext.replace(/^\./, '').toUpperCase()
  const d = (t.file_name || '').lastIndexOf('.')
  return d < 0 ? '' : t.file_name!.slice(d + 1).toUpperCase()
})
const coverUrl = computed(() => cachedArtwork(customCoverUrl.value || meta.value?.cover || curTrack.value?.thumbnail) || '')
const artist = computed(() => meta.value?.artist || curTrack.value?.artist || '')
const album = computed(() => meta.value?.album || curTrack.value?.album || '')
const lyricLines = computed<LyricLine[]>(() => groupLyricDisplayLines(meta.value?.lines || []))
const hasLyrics = computed(() => lyricLines.value.length > 0)
const lyricDebugText = computed(() => customReadError.value || meta.value?.debug?.reason || '')
const lyricDebugTitle = computed(() => formatLyricDebugTitle(meta.value))
const detailCollection = computed(() => curTrack.value && trackDetailKind.value !== 'song' ? ownedDetailCollection(continuationLibrary.tracks, { ...curTrack.value, title: title.value, artist: artist.value, album: album.value, thumbnail: coverUrl.value }, trackDetailKind.value) : [])
const detailHeading = computed(() => t(trackDetailKind.value === 'album' ? 'music.albumDetails' : trackDetailKind.value === 'artist' ? 'music.artistDetails' : 'music.trackDetails'))
const detailTitle = computed(() => trackDetailKind.value === 'album' ? album.value || t('music.detail.unknownAlbum') : trackDetailKind.value === 'artist' ? artist.value || t('music.unknownArtist') : title.value)
const detailRows = computed(() => [
  { label: t('music.detail.songTitle'), value: title.value },
  { label: t('music.artist'), value: artist.value },
  { label: t('music.album'), value: album.value },
  { label: t('music.duration'), value: fmtTime(effectiveDur.value) },
  { label: t('music.source'), value: musicSourceLabel(curTrack.value, localMusicSourceIds.value) },
  ...(trackDetailKind.value === 'song' ? [
    { label: t('music.lyrics'), value: !hasLyrics.value ? t('music.noLyrics') : visualFx.value.lyricSourceMode === 'custom' ? t('music.customLyric') : t('music.originalLyric') },
    { label: t('music.file'), value: curTrack.value?.file_name || '' },
    { label: t('music.format'), value: ext.value.toUpperCase() }
  ] : [])
])
const detailChips = computed(() => trackDetailKind.value === 'song' ? [musicSourceLabel(curTrack.value, localMusicSourceIds.value), ...(isFav.value ? [t('music.like')] : []), ...(customCoverUrl.value ? [t('music.detail.customCover')] : [])] : collectionSourceLabels(detailCollection.value, localMusicSourceIds.value))
const displayTimeSec = computed(() => seekPreview.value ?? curTime.value)
const lyricClockSec = computed(() => Math.max(0, displayTimeSec.value + lyricTimeOffsetSec.value))
const activeLine = computed(() => findActiveLineIndex(lyricLines.value, lyricClockSec.value))
const desktopLyricText = computed(() => lyricLines.value[activeLine.value]?.text || title.value || curTrack.value?.file_name || t('music.notPlaying'))
const desktopLyricNext = computed(() => {
  const next = lyricLines.value[activeLine.value + 1]?.text
  if (next) return next
  return artist.value || album.value || t('music.cloudMusic')
})
const collectTargetTitle = computed(() => stripExt((collectTargetTrack.value || curTrack.value)?.file_name || title.value || t('music.currentSong')))
const trackDurationSec = computed(() => normalizeTrackDurationSec(curTrack.value))
const effectiveDur = computed(() => dur.value > 0 ? dur.value : trackDurationSec.value)
const progPct = computed(() => effectiveDur.value ? Math.max(0, Math.min(100, (displayTimeSec.value / effectiveDur.value) * 100)) : 0)
const dispTime = computed(() => fmtTime(displayTimeSec.value))
const isFav = computed(() => curTrack.value ? favSet.value.has(musicTrackKey(curTrack.value)) : false)
const favSet = computed(() => new Set(favs.value.map(musicTrackKey)))
const favKeys = computed(() => favs.value.map(musicTrackKey))
const modeLbl = computed(() => ({ list: t('music.modeOrder'), 'loop-list': t('music.modeLoopList'), 'loop-one': t('music.modeLoopOne'), shuffle: t('music.modeShuffle') }[mode.value] || ''))
const modeOn = computed(() => mode.value !== 'list')
const currentKey = computed(() => musicTrackKey(curTrack.value))
const shelfCollectionPane = ref<'primary' | 'secondary'>('primary')
const shelfPodcastTracks = computed(() => {
  return playlist.value.filter((track) => {
    const name = `${track.file_name || ''} ${track.description || ''}`.toLowerCase()
    return /播客|podcast|episode|ep\\.?\\s*\\d+|有声|电台|radio|talk|访谈/.test(name) || Number(track.size || 0) > 80 * 1024 * 1024
  })
})
const shelfAlbumCollections = computed(() => {
  const groups = new Map<string, IPageMusicTrack[]>()
  for (const track of playlist.value) {
    const normalized = stripExt(track.file_name || '')
    const parts = normalized.split(/\s+-\s+| - |·/)
    const key = parts.length >= 2 ? parts[0].replace(/^\d+\.\s*/, '').trim() : ''
    if (!key || key.length < 2) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(track)
  }
  return Array.from(groups.entries()).filter(([, tracks]) => tracks.length > 1).slice(0, 6)
})
const shelfArtistCollections = computed(() => {
  const groups = new Map<string, IPageMusicTrack[]>()
  for (const track of playlist.value) {
    const normalized = stripExt(track.file_name || '')
    const match = normalized.match(/(?:^|\s)([\u4e00-\u9fa5A-Za-z0-9_]{2,20})\s+-\s+/)
    const key = match?.[1] || ''
    if (!key) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(track)
  }
  return Array.from(groups.entries()).filter(([, tracks]) => tracks.length > 1).slice(0, 6)
})
const shelfCards = computed<ShelfCard[]>(() => {
  const makeCollection = (id: string, title: string, subtitle: string, tracks: IPageMusicTrack[]): ShelfCard | null => {
    if (!tracks.length) return null
    const active = id === 'queue' ? curTrack.value : tracks[0]
    return {
      id,
      title,
      subtitle,
      coverUrl: cachedArtwork((id === 'queue' ? coverUrl.value : '') || active?.thumbnail || coverUrl.value) || '',
      trackCount: tracks.length,
      data: { source: id, tracks, activeKey: currentKey.value }
    }
  }
  const queueCard = makeCollection('queue', t('music.currentQueue'), curTrack.value ? `${stripExt(curTrack.value.file_name || '')} · ${t('music.tracksCount', { count: playlist.value.length })}` : t('music.tracksCount', { count: playlist.value.length }), playlist.value)
  const favoriteCard = visualFx.value.shelfShowFavorites ? makeCollection('favorite', t('music.myFavorites'), t('music.libraryTracksCount', { count: favs.value.length }), favs.value) : null
  const recentCard = visualFx.value.shelfShowRecents ? makeCollection('recent', t('music.recentlyPlayed'), t('music.libraryTracksCount', { count: recents.value.length }), recents.value) : null
  const podcastCard = visualFx.value.shelfShowPodcasts ? makeCollection('podcast', t('music.podcastQueue'), t('music.episodesCount', { count: shelfPodcastTracks.value.length }), shelfPodcastTracks.value) : null
  const localPlaylistCards = localPlaylists.value.map((list) => makeCollection(`local:${list.id}`, list.name, t('music.localPlaylistTracksCount', { count: list.tracks.length }), list.tracks)).filter(Boolean) as ShelfCard[]
  const albumCards = shelfAlbumCollections.value.map(([name, tracks]) => makeCollection(`album:${name}`, name, t('music.albumCollectionTracksCount', { count: tracks.length }), tracks)).filter(Boolean) as ShelfCard[]
  const artistCards = shelfArtistCollections.value.map(([name, tracks]) => makeCollection(`artist:${name}`, name, t('music.artistCollectionTracksCount', { count: tracks.length }), tracks)).filter(Boolean) as ShelfCard[]
  const primaryCollections = [queueCard, ...localPlaylistCards, ...albumCards, ...artistCards].filter(Boolean) as ShelfCard[]
  const secondaryCollections = [favoriteCard, recentCard, podcastCard].filter(Boolean) as ShelfCard[]
  if (visualFx.value.shelfMergeCollections) return [...primaryCollections, ...secondaryCollections]
  if (shelfCollectionPane.value === 'secondary' && secondaryCollections.length) return secondaryCollections.map((card) => ({ ...card, subtitle: t('music.secondaryCollection', { subtitle: card.subtitle }) }))
  return primaryCollections.length ? primaryCollections.map((card) => ({ ...card, subtitle: t('music.primaryCollection', { subtitle: card.subtitle }) })) : secondaryCollections
})

function stripExt(n: string) {
  const i = n.lastIndexOf('.')
  return i > 0 ? n.slice(0, i) : n
}
function normalizeTrackDurationSec(track: IPageMusicTrack | undefined | null): number {
  const raw = Number(track?.duration_ms || (track as any)?.duration || 0)
  if (!Number.isFinite(raw) || raw <= 0) return 0
  return raw > 10000 ? Math.round(raw / 1000) : Math.round(raw)
}
function fmtTime(s: number) {
  s = Math.max(0, Math.floor(s))
  const m = Math.floor(s / 60)
  const sec = s % 60
  return `${m}:${sec.toString().padStart(2, '0')}`
}
function loadJson<T>(k: string, fb: T): T {
  try {
    const s = localStorage.getItem(k)
    return s ? JSON.parse(s) ?? fb : fb
  } catch {
    return fb
  }
}
function saveJson(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)) } catch {}
}
function saveFavs() { saveMusicTrackList('pm.favs', favs.value) }
function saveRecs() { saveMusicTrackList('pm.recs', recents.value) }
function setShelfCameraMode(mode: 'static' | 'dynamic') {
  visualFx.value.shelfCameraMode = mode
  visualFx.value.shelfAngleY = mode === 'static' ? -15 : 0
}

async function sampleCoverPalette() {
  const url = coverUrl.value
  if (!url) {
    message.warning(t('music.noCoverForColor'))
    return
  }
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.decoding = 'async'
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error(t('music.coverLoadFailed')))
    img.src = url
  }).catch((err) => {
    message.error(err?.message || t('music.coverLoadFailed'))
  })
  if (!img.complete || !img.naturalWidth) return
  const palette = extractCoverPalette(img)
  if (!palette) {
    message.warning(t('music.coverColorFailed'))
    return
  }
  coverPalette.value = palette
  applyCoverPalette(palette.primary)
}

function applyCoverPalette(color: string) {
  visualFx.value.visualTintMode = 'custom'
  visualFx.value.visualTintColor = color
  visualFx.value.uiAccentColor = color
  visualFx.value.shelfAccentColor = color
  visualFx.value.lyricGlowColor = color
  visualFx.value.lyricPrimaryColor = coverPalette.value?.secondary || visualFx.value.lyricPrimaryColor
  visualFx.value.lyricActiveColor = coverPalette.value?.highlight || visualFx.value.lyricActiveColor
}

function scheduleBeatChipHide(delay = 4200) {
  if (beatChipTimer) window.clearTimeout(beatChipTimer)
  beatChipTimer = window.setTimeout(() => {
    beatChipVisible.value = false
    beatChipTimer = null
  }, delay)
}

function beatAnalysisTimeoutMs(mode: 'mr' | 'dj', duration: number) {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0
  const base = mode === 'dj' ? 90000 : 75000
  const max = mode === 'dj' ? 150000 : 120000
  return Math.round(Math.min(max, Math.max(base, dur * 320)))
}

async function loadCachedBeatMapForCurrent() {
  const track = curTrack.value
  if (!track || !effectiveDur.value) {
    beatMap.value = null
    return
  }
  const trackKey = musicTrackKey(track)
  const cached = (await getCachedBeatMap(track, 'mr', effectiveDur.value)) || (await getCachedBeatMap(track, 'dj', effectiveDur.value))
  if (!cached || !curTrack.value || musicTrackKey(curTrack.value) !== trackKey) return
  beatMap.value = cached
  beatInfo.value = { mode: cached.mode, bpm: cached.bpm, peaks: cached.peaks, updatedAt: cached.updatedAt }
}

function cancelBeatAnalysis(notify = true) {
  const controller = beatAnalysisController
  beatAnalysisController = null
  controller?.abort()
  beatAnalyzing.value = false
  beatAnalyzingMode.value = null
  beatChipVisible.value = false
  beatDialogFailed.value = false
  beatDialogStatus.value = notify ? t('music.beatCancelled') : ''
}
function closeBeatDialog() {
  if (beatAnalyzing.value) cancelBeatAnalysis()
  showBeatModal.value = false
}
async function analyzeCurrentBeat(mode: 'mr' | 'dj') {
  const track=curTrack.value
  if (!track||!musicPlaybackSource(track)||beatAnalyzing.value) return
  const generation=musicLoadGeneration,trackKey=musicTrackKey(track),duration=effectiveDur.value
  const controller = new AbortController()
  beatAnalysisController=controller
  const timeoutMs = beatAnalysisTimeoutMs(mode, duration)
  const timeout = window.setTimeout(() => {
    if (beatAnalysisController !== controller) return
    cancelBeatAnalysis(false)
    beatDialogFailed.value = true
    beatDialogStatus.value = t('music.beatAnalysisTimeout', { seconds: Math.round(timeoutMs / 1000) })
  }, timeoutMs)
  beatAnalyzing.value = true
  beatAnalyzingMode.value = mode
  beatDialogFailed.value = false
  beatDialogStatus.value = t('music.beatWorking')
  beatChipVisible.value = true
  if (beatChipTimer) {
    window.clearTimeout(beatChipTimer)
    beatChipTimer = null
  }
  try {
    const source=await resolveUrl(curIdx.value)
    if(controller.signal.aborted||musicDisposed||generation!==musicLoadGeneration)return
    const result = await analyzeAudioSourceBeat(source, track, mode, duration, controller.signal)
    if(controller.signal.aborted||musicDisposed||generation!==musicLoadGeneration||!curTrack.value||musicTrackKey(curTrack.value)!==trackKey)return
    beatInfo.value = { mode, bpm: result.bpm, peaks: result.peaks, updatedAt: result.updatedAt }
    beatMap.value = { mode: result.mode, bpm: result.bpm, peaks: result.peaks, peakTimes: result.peakTimes, duration: result.duration, updatedAt: result.updatedAt }
    beatDialogStatus.value = t('music.beatAnalysisDone', { cached: result.cacheHit ? t('music.cached') : '', bpm: result.bpm ? ` ${result.bpm} BPM` : '' })
  } catch (err: any) {
    if(musicDisposed||generation!==musicLoadGeneration||beatAnalysisController!==controller)return
    beatDialogFailed.value = true
    beatDialogStatus.value = t('music.beatAnalysisFailed')
  } finally {
    window.clearTimeout(timeout)
    if(beatAnalysisController===controller){beatAnalysisController=null;beatAnalyzing.value=false;beatAnalyzingMode.value=null;scheduleBeatChipHide()}
  }
}

function markControlsVisible(e?: MouseEvent) {
  controlsVisible.value = true
  if (controlsTimer) window.clearTimeout(controlsTimer)
  if (!immersiveMode.value && !autoHideControls.value) return
  controlsTimer = window.setTimeout(() => {
    if (showFxPanel.value) return
    controlsVisible.value = false
    showFxPanel.value = false
    showQueue.value = false
  }, 2200)
}

async function toggleMusicFullscreen() {
  try { const win = getCurrentWindow(); await win.setFullscreen(!(await win.isFullscreen())) }
  catch { message.error(t('music.playbackError')) }
}

function toggleImmersiveMode() {
  immersiveMode.value = !immersiveMode.value
  controlsVisible.value = true
  if (!immersiveMode.value && controlsTimer) {
    window.clearTimeout(controlsTimer)
    controlsTimer = null
  } else {
    markControlsVisible()
  }
}

function syncDesktopLyricsWindow() {
  if (!desktopLyricsOn.value) return
  window.WebSendLyric?.({
    presentation: lyricPresentation.value,
    flowingColors: { ...flowingColors.value },
    text: desktopLyricText.value,
    next: desktopLyricNext.value,
    title: title.value || curTrack.value?.file_name || '',
    artist: artist.value,
    playing: playing.value,
    clickThrough: desktopLyricsClickThrough.value,
    locked: desktopLyricsLocked.value,
    fps: desktopLyricFps.value,
    fontSize: desktopLyricFontSize.value,
    fontWeight: visualFx.value.lyricWeight,
    letterSpacing: visualFx.value.lyricLetterSpacing,
    lineHeight: visualFx.value.lyricLineHeight,
    lyricScale: visualFx.value.lyricSize,
    primaryColor: desktopLyricPrimaryColor.value,
    secondaryColor: desktopLyricSecondaryColor.value,
    opacity: desktopLyricOpacity.value,
    y: desktopLyricY.value,
    backgroundOpacity: desktopLyricBgOpacity.value,
    shake: desktopLyricShake.value,
    fontFamily: desktopLyricFontFamily.value,
    highlightFollow: desktopLyricHighlightFollow.value
  })
}

function toggleDesktopLyrics() {
  desktopLyricsOn.value = !desktopLyricsOn.value
}

function toggleDesktopLyricsClickThrough() {
  desktopLyricsClickThrough.value = !desktopLyricsClickThrough.value
  saveJson('pm.desktopLyricsClickThrough', desktopLyricsClickThrough.value)
  syncDesktopLyricsWindow()
}

function toggleDesktopLyricsLock() {
  desktopLyricsLocked.value = !desktopLyricsLocked.value
  saveJson('pm.desktopLyricsLocked', desktopLyricsLocked.value)
  syncDesktopLyricsWindow()
}

function hotkeyActionForId(id: string) {
  if (id === 'toggle') return 'toggle'
  if (id === 'prev') return 'prev'
  if (id === 'next') return 'next'
  if (id === 'seekBack') return 'seekBack'
  if (id === 'seekForward') return 'seekForward'
  if (id === 'volUp') return 'volUp'
  if (id === 'volDown') return 'volDown'
  if (id === 'immersiveExit') return 'immersiveExit'
  if (id === 'fullscreen') return 'fullscreen'
  if (id === 'desktopLyrics') return 'desktopLyrics'
  return ''
}

function runHotkeyAction(action: string) {
  if (action === 'toggle') togglePlay()
  else if (action === 'prev') playPrev()
  else if (action === 'next') playNext(false)
  else if (action === 'seekBack') seekRel(-5)
  else if (action === 'seekForward') seekRel(5)
  else if (action === 'volUp') setVol(Math.min(1, vol.value + 0.05))
  else if (action === 'volDown') setVol(Math.max(0, vol.value - 0.05))
  else if (action === 'fullscreen') { void toggleMusicFullscreen() }
  else if (action === 'desktopLyrics') { toggleDesktopLyrics() }
  else if (action === 'immersiveExit') {
    immersiveMode.value = false
    controlsVisible.value = true
  } else {
    return false
  }
  return true
}

function configureGlobalHotkeys():Promise<void> {
  const version=++hotkeyRegistrationVersion,enabled=globalHotkeysEnabled.value
  const items=globalHotkeyItems.value.map(item=>({...item}))
  const bindings=enabled?items.filter(item=>item.value&&!hasHotkeyConflict(items,item)).map(item=>({action:hotkeyActionForId(item.id),accelerator:hotkeyAccelerator(item.value),enabled:true})):[]
  globalHotkeyResults.value={}
  globalHotkeyStatus.value=enabled?t('music.hotkeyRegistering'):t('music.globalHotkeysOff')
  const run=async()=>{
    if(musicDisposed)return
    try{
      if(!window.WebConfigureGlobalHotkeys)throw Error('Unavailable')
      const result=await window.WebConfigureGlobalHotkeys(bindings)
      if(version!==hotkeyRegistrationVersion||musicDisposed)return
      const registered=new Set<string>(Array.isArray(result?.registered)?result.registered:[])
      const failed=new Set<string>(Array.isArray(result?.failed)?result.failed:[])
      globalHotkeyResults.value=Object.fromEntries(bindings.map(binding=>[binding.accelerator,registered.has(binding.accelerator)&&!failed.has(binding.accelerator)?'registered':'failed']))
      globalHotkeyStatus.value=enabled?`${t('music.registered')} ${bindings.filter(binding=>globalHotkeyResults.value[binding.accelerator]==='registered').length}，${t('music.failed')} ${bindings.filter(binding=>globalHotkeyResults.value[binding.accelerator]==='failed').length}`:t('music.globalHotkeysOff')
    }catch{if(version===hotkeyRegistrationVersion&&!musicDisposed)globalHotkeyStatus.value=t('music.hotkeyRegisterFailed')}
  }
  hotkeyRegistrationQueue=hotkeyRegistrationQueue.then(run,run)
  return hotkeyRegistrationQueue
}
function toggleGlobalHotkeys(){
 if(hotkeyConfigReadFailed.value)return
 try{const next=!globalHotkeysEnabled.value;localStorage.setItem('pm.globalHotkeysEnabled',JSON.stringify(next));globalHotkeysEnabled.value=next;hotkeySaveError.value='';void configureGlobalHotkeys()}
 catch{hotkeySaveError.value=t('music.hotkeySaveFailed')}
}
function reloadHotkeySettings(){
 try{hotkeySettingsSnapshot=loadHotkeySettings();hotkeyItems.value=scopedHotkeyItems(hotkeySettingsSnapshot,'local');globalHotkeyItems.value=scopedHotkeyItems(hotkeySettingsSnapshot,'global');hotkeyConfigReadFailed.value=false;hotkeySaveError.value='';hotkeyCaptureId.value=''}
 catch{hotkeyConfigReadFailed.value=true;hotkeySaveError.value=t('music.hotkeyReadFailed')}
}
function hotkeyStatusFor(item:MineradioHotkey):string{
 if(hasHotkeyConflict(activeHotkeyItems.value,item))return t('music.hotkeyConflict')
 if(!item.value)return t('music.hotkeyUnset')
 if(hotkeyScope.value==='local')return t('music.hotkeyReady')
 if(!globalHotkeysEnabled.value)return t('music.globalHotkeysOff')
 const status=globalHotkeyResults.value[hotkeyAccelerator(item.value)]
 return status==='registered'?t('music.hotkeyRegistered'):status==='failed'?t('music.hotkeyUnavailable'):globalHotkeyStatus.value||t('music.hotkeyRegistering')
}

function handleCustomHotkey(e: KeyboardEvent) {
  const keys = [hotkeyFromEvent(e),hotkeyFromEvent(e,false)]
  const matches = hotkeyItems.value.filter(hotkey=>!!hotkey.value&&keys.includes(hotkey.value))
  if (!matches.length) return false
  e.preventDefault()
  const item=matches[0]
  if (matches.length===1 && !hasHotkeyConflict(hotkeyItems.value,item) && (!e.repeat || ['volUp','volDown'].includes(item.id))) runHotkeyAction(hotkeyActionForId(item.id))
  return true
}

function commitHotkeys(next:MineradioHotkey[]) {
  if(hotkeyConfigReadFailed.value)return false
  try {
    const settings=updateHotkeyScope(hotkeySettingsSnapshot,hotkeyScope.value,next)
    saveHotkeySettings(settings)
    hotkeySettingsSnapshot=settings
    if(hotkeyScope.value==='local')hotkeyItems.value=next;else globalHotkeyItems.value=next
    hotkeySaveError.value='';hotkeyCaptureId.value=''
    if(hotkeyScope.value==='global')void configureGlobalHotkeys()
    return true
  } catch { hotkeySaveError.value=t('music.hotkeySaveFailed');return false }
}
function captureHotkey(e: KeyboardEvent, item: MineradioHotkey) {
  if(hotkeyConfigReadFailed.value||hotkeyCaptureId.value!==item.id)return
  e.preventDefault();e.stopPropagation()
  if(e.key==='Escape'){hotkeyCaptureId.value='';return}
  if(['Control','Shift','Alt','Meta'].includes(e.key)||e.repeat)return
  const value=['Backspace','Delete'].includes(e.key)?'':hotkeyFromEvent(e)
  commitHotkeys(activeHotkeyItems.value.map(row=>row.id===item.id?{...row,value}:{...row}))
}
function resetHotkey(item:MineradioHotkey){
 const value=defaultScopedHotkeys(hotkeyScope.value).find(row=>row.id===item.id)?.value??''
 commitHotkeys(activeHotkeyItems.value.map(row=>row.id===item.id?{...row,value}:{...row}))
}

function persistPlaylistIntent(update:(current:LocalPlaylist[])=>LocalPlaylist[]){
  try{localPlaylists.value=mutatePlaylists(update);localPlaylistError.value='';return true}
  catch{localPlaylistError.value='歌单暂时无法保存，原数据已保留。请重试。';return false}
}
function createEmptyPlaylist(name: string) { return persistPlaylistIntent(current=>[createPlaylist(name),...current]) }
function reloadLocalPlaylists() {
  const state=readPlaylistState();localPlaylistError.value=state.error
  if(!state.error)localPlaylists.value=state.playlists
}
function renameLocalPlaylist(id:string,name:string){return persistPlaylistIntent(current=>{if(!current.some(p=>p.id===id))throw Error('歌单已移除');return current.map(p=>p.id===id?{...p,name:name.trim(),updatedAt:Date.now()}:p)})}
function deleteLocalPlaylist(id:string){return persistPlaylistIntent(current=>current.filter(p=>p.id!==id))}
function removeLocalPlaylistTrack(id:string,track:IPageMusicTrack){return persistPlaylistIntent(current=>{if(!current.some(p=>p.id===id))throw Error('歌单已移除');return current.map(p=>p.id===id?{...p,tracks:p.tracks.filter(t=>musicTrackKey(t)!==musicTrackKey(track)),updatedAt:Date.now()}:p)})}
function playCollection(tracks:IPageMusicTrack[],target:IPageMusicTrack){
  const owned=tracks.filter(track=>!!musicPlaybackSource(track))
  const index=owned.findIndex(track=>musicTrackKey(track)===musicTrackKey(target))
  if(index<0)return
  playlist.value=owned.map(track=>({...track}));shuffleHist.value=[];originalQueue=null;queueShuffled.value=false
  loadIdx(index,true)
}

function openCollectModal(track: IPageMusicTrack | undefined | null = curTrack.value) {
  collectTargetTrack.value = track ? { ...track } : null
  showCollectModal.value = true
}

function collectCurrentToPlaylist(list: LocalPlaylist) {
  const track=collectTargetTrack.value||curTrack.value
  if(!track)return false
  const saved=persistPlaylistIntent(current=>{if(!current.some(p=>p.id===list.id))throw Error('歌单已移除');return current.map(p=>p.id===list.id?addTracksToList(p,[track]):p)})
  if(saved)message.success(t('music.collected'))
  return saved
}
function collectCurrentToNewPlaylist() {
  const track=collectTargetTrack.value||curTrack.value
  if(!track)return
  const name=collectNewPlaylistName.value.trim()||`${t('music.playlist')} ${localPlaylists.value.length+1}`
  if(persistPlaylistIntent(current=>[createPlaylist(name,[track]),...current])){
    collectNewPlaylistName.value='';message.success(t('music.newPlaylistCollected'))
  }
}

function toggleGestureControl() {
  visualFx.value.gestureControlEnabled = !visualFx.value.gestureControlEnabled
  gestureHudVisible.value = visualFx.value.gestureControlEnabled
  gestureHudText.value = visualFx.value.gestureControlEnabled ? t('music.gestureEnabled') : t('music.gestureDisabled')
  if (!visualFx.value.gestureControlEnabled) window.setTimeout(() => gestureHudVisible.value = false, 1100)
}

function customLyricStorageKey(track: IPageMusicTrack | undefined | null = curTrack.value) {
  return track ? `pm.customLyric.${musicTrackKey(track)}` : ''
}
function lyricSyncStorageKey(track: IPageMusicTrack | undefined | null = curTrack.value) {
  return track ? `pm.lyricTimeOffset.${musicTrackKey(track)}` : ''
}
function customCoverStorageKey(track: IPageMusicTrack | undefined | null = curTrack.value) {
  return track ? `pm.customCover.${musicTrackKey(track)}` : ''
}

function loadLyricTimeOffsetForTrack(track: IPageMusicTrack | undefined | null = curTrack.value) {
  const key = lyricSyncStorageKey(track)
  lyricTimingError.value = ''
  try { lyricTimeOffsetSec.value = key ? readLyricOffset(localStorage, key) : 0 }
  catch { lyricTimeOffsetSec.value = 0; lyricTimingError.value = t('music.lyricTimingReadFailed') }
}

function updateLyricTimeOffset(delta: number | 'reset') {
  const key = lyricSyncStorageKey()
  if (!key) return
  try {
    lyricTimeOffsetSec.value = writeLyricOffset(localStorage, key, delta)
    lyricTimingError.value = ''
  } catch { lyricTimingError.value = t('music.lyricTimingSaveFailed') }
}

function adjustLyricTimeOffset(delta: number) {
  updateLyricTimeOffset(delta)
}

function resetLyricTimeOffset() {
  updateLyricTimeOffset('reset')
}

function syncLyricTiming(event: StorageEvent) {
  if (event.key === null || event.key === lyricSyncStorageKey()) loadLyricTimeOffsetForTrack()
}
onMounted(() => window.addEventListener('storage', syncLyricTiming))
onBeforeUnmount(() => window.removeEventListener('storage', syncLyricTiming))

async function applyCustomLyric(text: string, persist = true) {
  const track = curTrack.value
  if (!track) return false
  const key=customLyricStorageKey(track),generation=musicLoadGeneration
  if(persist)await saveCustomLyrics(key,text)
  if(musicDisposed||generation!==musicLoadGeneration||key!==customLyricStorageKey())return false
  const lines = parseLrc(text, dur.value || undefined)
  const lyricLineSource = /\[\d{1,2}:\d{1,2}(?:[\.:]\d{1,3})?\]|\[\d{1,8}(?:,\d{1,8})?\]/.test(text) ? 'timed' : lines.length ? 'plain' : 'empty'
  metaTok++
  customReadError.value=''
  customLyricAppliedKey = key
  meta.value = {
    ...(meta.value || {
      title: track.title || stripExt(track.file_name || ''),
      artist: track.artist || '',
      album: track.album || '',
      cover: track.thumbnail || '',
      lrc: '',
      lines: []
    }),
    lrc: text,
    lines,
    metadataSources: Array.from(new Set([...(meta.value?.metadataSources || ['filename']), 'custom:lyrics'])),
    debug: {
      query: {
        filename: track.file_name,
        artist: meta.value?.artist || '',
        title: meta.value?.title || stripExt(track.file_name || ''),
        album: meta.value?.album || '',
        durationSec: dur.value || undefined
      },
      lyricProvider: 'custom',
      lrcLength: text.length,
      parsedLineCount: lines.length,
      lyricLineSource,
      reason: lines.length ? t('music.customLyricApplied', { count: lines.length }) : t('music.customLyricEmpty')
    }
  }
  showLyrics.value = true
  return true
}

async function deleteCustomLyric() {
  const key = customLyricStorageKey()
  if(!key)return false
  const generation=musicLoadGeneration
  await removeCustomLyrics(key)
  if(musicDisposed||generation!==musicLoadGeneration||key!==customLyricStorageKey())return false
  customLyricAppliedKey = ''
  customReadError.value=''
  visualFx.value.lyricSourceMode='original'
  lastMetaQueryKey = ''
  await loadMeta()
  return true
}

async function loadCustomLyricForTrack(track: IPageMusicTrack | undefined | null = curTrack.value) {
  const key = customLyricStorageKey(track)
  if (!key) return false
  const generation=musicLoadGeneration,serial=lyricSourceSerial
  let text:string,source:'custom'|'original'
  try{[text,source]=await Promise.all([readCustomLyrics(key),readLyricSourcePreference(key)])}catch{
    if(generation===musicLoadGeneration&&key===customLyricStorageKey())customReadError.value=t('music.lyricEditorReadFailed')
    return true
  }
  if(musicDisposed||generation!==musicLoadGeneration||serial!==lyricSourceSerial||key!==customLyricStorageKey())return true
  if (!text||source==='original'){visualFx.value.lyricSourceMode='original';return false}
  await applyCustomLyric(text, false)
  visualFx.value.lyricSourceMode='custom'
  return true
}

async function selectOriginalLyrics(){
  if(lyricSourceBusy.value||!curTrack.value)return
  const key=customLyricStorageKey(),generation=musicLoadGeneration,serial=++lyricSourceSerial
  lyricSourceBusy.value=true;customReadError.value=''
  try{
    await saveLyricSourcePreference(key,'original')
    if(musicDisposed||generation!==musicLoadGeneration||serial!==lyricSourceSerial||key!==customLyricStorageKey())return
    visualFx.value.lyricSourceMode='original';customLyricAppliedKey='';lastMetaQueryKey=''
    metaTok++;if(meta.value)meta.value={...meta.value,lrc:'',lines:[]}
    await loadMeta()
  }catch{if(serial===lyricSourceSerial)customReadError.value=t('music.lyricSourceSaveFailed')}
  finally{if(serial===lyricSourceSerial)lyricSourceBusy.value=false}
}
async function selectCustomLyrics(){
  if(lyricSourceBusy.value||!curTrack.value)return
  const key=customLyricStorageKey(),generation=musicLoadGeneration,serial=++lyricSourceSerial
  const current=()=>!musicDisposed&&generation===musicLoadGeneration&&serial===lyricSourceSerial&&key===customLyricStorageKey()
  lyricSourceBusy.value=true;customReadError.value=''
  try{
    const text=await readCustomLyrics(key)
    if(!current())return
    if(text){
      await saveLyricSourcePreference(key,'custom')
      if(!current())return
      await applyCustomLyric(text,false);visualFx.value.lyricSourceMode='custom'
    }
    if(current())await openCustomLyricEditor()
  }catch{if(current())customReadError.value=t('music.lyricSourceSaveFailed')}
  finally{if(serial===lyricSourceSerial)lyricSourceBusy.value=false}
}

function closeCustomLyricEditor(force=false){
  if(customEditorBusy.value&&!force)return
  customEditorSerial++;showCustomLyric.value=false;customEditorBusy.value=false;customEditorLoading.value=false
}
async function openCustomLyricEditor(){
  if(!curTrack.value)return
  const key=customLyricStorageKey(),serial=++customEditorSerial
  showCustomLyric.value=true;customEditorLoading.value=true;customEditorBusy.value=false
  customEditorText.value='';customEditorError.value='';customEditorReadFailed.value=false
  try{
    const text=await readCustomLyrics(key)
    if(serial===customEditorSerial&&key===customLyricStorageKey())customEditorText.value=text
  }catch{
    if(serial===customEditorSerial){customEditorReadFailed.value=true;customEditorError.value=t('music.lyricEditorReadFailed')}
  }finally{if(serial===customEditorSerial)customEditorLoading.value=false}
}
async function commitCustomLyricEditor(text?:string){
  if(customEditorBusy.value||customEditorLoading.value||customEditorReadFailed.value)return
  const key=customLyricStorageKey(),serial=customEditorSerial
  if(!key)return
  customEditorBusy.value=true;customEditorError.value=''
  try{
    const applied=text===undefined?await deleteCustomLyric():await applyCustomLyric(text)
    if(serial===customEditorSerial&&key===customLyricStorageKey()&&applied){
      if(text!==undefined)visualFx.value.lyricSourceMode='custom'
      customEditorBusy.value=false;closeCustomLyricEditor()
    }
  }catch{if(serial===customEditorSerial)customEditorError.value=t('music.lyricEditorSaveFailed')}
  finally{if(serial===customEditorSerial)customEditorBusy.value=false}
}
watch(()=>customLyricStorageKey(),()=>{closeCustomLyricEditor(true);customReadError.value='';lyricSourceSerial++;lyricSourceBusy.value=false})

async function loadCustomCoverForTrack(track: IPageMusicTrack | undefined | null = curTrack.value) {
  const key = customCoverStorageKey(track)
  if (!key) return
  const stored = await getMineradioValue<{ blob: Blob }>(key).catch(() => null)
  if (!stored?.blob) return
  if (customCoverUrl.value) URL.revokeObjectURL(customCoverUrl.value)
  customCoverUrl.value = URL.createObjectURL(stored.blob)
}

async function commitCoverCrop(blob: Blob) {
  if (customCoverUrl.value) URL.revokeObjectURL(customCoverUrl.value)
  customCoverUrl.value = URL.createObjectURL(blob)
  const key = customCoverStorageKey()
  if (key) await setMineradioValue(key, { blob, updatedAt: Date.now(), source: 'cover-crop' })
}

async function clearCustomCover() {
  const key = customCoverStorageKey()
  if (key) await deleteMineradioValue(key)
  if (customCoverUrl.value) URL.revokeObjectURL(customCoverUrl.value)
  customCoverUrl.value = ''
}

function formatLyricDebugTitle(data: MusicMetadata | null) {
  const debug = data?.debug
  if (!debug) return ''
  const lines = [
    `Lyric API: BoxPlayer shared music service`,
    `Metadata sources: ${(data?.metadataSources || []).join(', ') || 'filename'}`,
    `Query: ${debug.query.artist ? `${debug.query.artist} - ` : ''}${debug.query.title}`,
    `File: ${debug.query.filename}`,
    `Result: ${debug.reason}`,
    `LRC chars: ${debug.lrcLength}`,
    `Parsed lines: ${debug.parsedLineCount}`
  ]
  if (debug.lyric?.matched) lines.push(`Matched track: ${debug.lyric.matched.source} ${debug.lyric.matched.name} / ${debug.lyric.matched.singer}`)
  for (const step of debug.lyric?.steps || []) lines.push(`${step.source}: ${step.status} ${step.message}${step.lyricLength !== undefined ? ` lyric=${step.lyricLength}` : ''}`)
  return lines.join('\n')
}

function toggleFav(track: IPageMusicTrack | undefined | null = curTrack.value) {
  if (!track) return
  favs.value = loadMusicTrackList('pm.favs', { legacyKeys: ['pageMusic.favorites'] })
  const k = musicTrackKey(track)
  const i = favs.value.findIndex((f) => musicTrackKey(f) === k)
  if (i >= 0) favs.value.splice(i, 1)
  else favs.value.unshift({ ...track })
  saveFavs()
}
function removeFav(t: IPageMusicTrack) {
  favs.value = loadMusicTrackList('pm.favs').filter((f) => musicTrackKey(f) !== musicTrackKey(t))
  saveFavs()
}
function pushRec(t: IPageMusicTrack | undefined | null) {
  if (!t) return
  const k = musicTrackKey(t)
  const i = recents.value.findIndex((r) => musicTrackKey(r) === k)
  if (i >= 0) recents.value.splice(i, 1)
  recents.value.unshift({ ...t })
  if (recents.value.length > 80) recents.value.length = 80
  saveRecs()
}

async function resolveUrl(idx: number, restoring = false) {
  const track = playlist.value[idx]
  if (!track) return { url: '', headers: {} }
  const sourceKind = musicPlaybackSource(track, localMusicSourceIds.value)
  if (!sourceKind) throw new Error(t('music.ownSourcesOnly'))
  if (track.local_url) return { url: track.local_url, headers: {} }
  // Registered local folders retain their native source/file grant; no cloud account hydration.
  if (sourceKind === 'local') return { url: await resolveMediaURL(track.user_id, track.file_id), headers: {} }
  // Missing/expired local locators must never fall through to a cloud account.
  if (track.user_id === 'local' || track.drive_id === 'local') throw new Error(t('music.getUrlFailed'))
  if (track.media_server_id && track.media_server_item_id) {
    mediaServerRegistry.ensureLoaded()
    const config = mediaServerRegistry.servers.find((server) => server.id === track.media_server_id)
    if (!config) throw new Error(t('music.serverConfigMissing'))
    const playback = await getMediaServerPlaybackInfo(config, track.media_server_item_id, track.media_server_source_id)
    return { url: playback.url, headers: playback.headers || {} }
  }
  // Library tracks may belong to an account other than the active drive account.
  // Hydrate that exact account before provider routing; never guess Aliyun.
  await UserDAL.GetUserTokenFromDB(track.user_id)
  const token = UserDAL.GetUserToken(track.user_id)
  if (restoring && !track.encType) {
    return { url: await resolveMediaURL(track.user_id, track.file_id, true), headers: {} }
  }
  const provider = token.tokenfrom !== 'unknown' ? token.tokenfrom : track.tokenfrom
  const d = await getRawUrl(track.user_id, track.drive_id, track.file_id, track.encType || '', track.password || '', false, 'audio', '', '', provider)
  if (typeof d === 'string') throw new Error(d || t('music.getUrlFailed'))
  return { url: d.url || '', headers: d.headers || {} }
}

type MusicResume = {position:number;volume:number;mode:PlayMode;speed:number}
let retryResume: {trackKey: string; auto: boolean; checkpoint: MusicResume} | undefined

function retryMusicPlayback() {
  const pending = retryResume
  if (pending?.trackKey === musicTrackKey(curTrack.value)) {
    return loadIdx(curIdx.value, pending.auto, pending.checkpoint)
  }
  return loadIdx(curIdx.value, true)
}

async function loadIdx(idx: number, auto = true, resume?: MusicResume, enrichHead = true) {
  cancelMusicTransition()
  if (!playlist.value.length) return
  void mpvMusicControl('pause')
  playing.value = false
  const generation = advanceMusicLoadGeneration()
  musicEndAdvanceEnabled = false
  const auditKind = resume ? 'restore' : enrichHead ? 'start' : 'advance'
  let phase: RestorePhase = 'source'
  const audit = (next: RestorePhase, failed = false) => {
    phase = next
    if (restoreAuditEnabled && generation === musicLoadGeneration) {
      restoreAudit.value = generation + ' ' + auditKind + ' ' + phase + (failed ? ' failed' : '')
    }
  }
  if (restoreAuditEnabled) restoreAudit.value = ''
  cancelBeatAnalysis(false)
  musicSourceReady = false
  musicEnded = false
  idx = Math.max(0, Math.min(idx, playlist.value.length - 1))
  curIdx.value = idx
  retryResume = resume ? {trackKey: musicTrackKey(playlist.value[idx]), auto, checkpoint: resume} : undefined
  loadLyricTimeOffsetForTrack(playlist.value[idx])
  errMsg.value = ''
  dur.value = 0
  curTime.value = 0
  beatMap.value = null
  beatInfo.value = null
  beatChipVisible.value = false
  lastMetaQueryKey = ''
  customLyricAppliedKey = ''
  metaTok++;meta.value=null;metaLoad.value=false
  if (customCoverUrl.value) URL.revokeObjectURL(customCoverUrl.value)
  customCoverUrl.value = ''
  const a = audioRef.value
  if (!a) return
  musicLoadPending = generation
  try {
    loading.value = true
    audit('source')
    const { url, headers } = await resolveUrl(idx, !!resume)
    if (musicDisposed || generation !== musicLoadGeneration) return
    if (!url) throw new Error(t('music.noPlaybackUrl'))
    a.pause()
    musicSessionId = crypto.randomUUID()
    musicSpectrumSession.value = musicSessionId
    audit('capability')
    const capability = await window.WebMusicAudioCapability?.()
    if (musicDisposed || generation !== musicLoadGeneration) return
    musicAudioCapable.value = capability?.available === true
    usingAudioDecks = musicAudioCapable.value
    const load = usingAudioDecks ? window.WebMusicAudioLoad : window.WebMpvEmbeddedLoad
    audit('load')
    const loaded = await load?.({ sessionId: musicSessionId, url, headers, audioOnly: true, title: title.value })
    if (musicDisposed || generation !== musicLoadGeneration) return
    if (!loaded?.ok) throw new Error(loaded?.error || t('music.playbackError'))
    musicSourceReady = true
    if (resume) { vol.value = Math.max(0, Math.min(1, resume.volume)); mode.value = resume.mode; effectSettings.pitchShifter.playbackRate = resume.speed }
    audit('volume')
    await mpvMusicControl('setVolume', muted.value ? 0 : vol.value * 100)
    if (musicDisposed || generation !== musicLoadGeneration || !musicSourceReady) return
    audit('effects')
    await applyMpvMusicEffects()
    if (musicDisposed || generation !== musicLoadGeneration || !musicSourceReady) return
    if (resume && resume.position > 0) {
      const session=musicSessionId
      const current=()=>!musicDisposed&&generation===musicLoadGeneration&&session===musicSessionId&&musicSourceReady
      const read=usingAudioDecks?window.WebMusicAudioStatus:window.WebMpvEmbeddedStatus
      audit('timeline')
      if (!read) throw Error('Music status unavailable')
      if (!await waitForMusicTimeline(session, read, current)) return
      audit('seek')
      await mpvMusicControl('seek', Math.max(0, resume.position))
      if (!current()) return
      curTime.value = Math.max(0, resume.position)
    }
    if (musicDisposed || generation !== musicLoadGeneration || !musicSourceReady) return
    audit('transport')
    if (auto) await setPlayback(true)
    else await mpvMusicControl('pause')
    if (musicDisposed || generation !== musicLoadGeneration || !musicSourceReady) return
    audit('ready')
    retryResume = undefined
    if (!auto) playing.value = false
    if (auto && enrichHead && !resume) enrichPlayingTrack(playlist.value[idx], { url, headers })
  } catch (e: any) {
    if (musicDisposed || generation !== musicLoadGeneration) return
    audit(phase, true)
    failMusicPlayback()
  } finally {
    if (musicLoadPending === generation) musicLoadPending = undefined
    if (generation === musicLoadGeneration) loading.value = false
  }
  if (musicDisposed || generation !== musicLoadGeneration) return
  if (musicSourceReady && !musicPollingStarted) { musicPollingStarted = true; void pollMusicStatus() }
  await loadCustomCoverForTrack(curTrack.value)
  if (musicDisposed || generation !== musicLoadGeneration) return
  const hasCustomLyric = await loadCustomLyricForTrack()
  if (musicDisposed || generation !== musicLoadGeneration) return
  if (!hasCustomLyric) loadMeta()
  pushRec(curTrack.value)
}

async function loadMeta() {
  const t = curTrack.value
  metaTok++
  const tok = metaTok
  if (!t) {
    meta.value = null
    return
  }
  const duration = Number.isFinite(effectiveDur.value) && effectiveDur.value > 0 ? Math.round(effectiveDur.value) : 0
  const queryKey = `${musicTrackKey(t)}|${duration}`
  if (queryKey === lastMetaQueryKey && meta.value) return
  lastMetaQueryKey = queryKey
  metaLoad.value = true
  try {
    const d = await fetchMusicMetadata({ filename: t.file_name, durationSec: duration || undefined, titleHint: t.title, artistHint: t.artist, albumHint: t.album, coverHint: originalArtwork(t.thumbnail), lyricHint: t.lyric_text, preserveHints: !!(t.title && t.artist) || t.metadata_source === 'embedded' || t.metadata_source === 'manual' || !!t.media_server_id, sourceHint: t.media_server_id ? 'server' : t.metadata_source })
    if (tok !== metaTok) return
    meta.value = d
  } catch {
    if (tok === metaTok) meta.value = null
  } finally {
    if (tok === metaTok) metaLoad.value = false
  }
}

async function setPlayback(play: boolean) {
  musicEndAdvanceEnabled = play
  const revision = ++transportRevision
  transportIntent = play
  playing.value = play
  const result = await mpvMusicControl(play ? 'fadePlay' : 'fadePause', play ? fadeInMs.value : fadeOutMs.value)
  if (revision !== transportRevision) return
  transportIntent = null
  if (result?.ok === false) playing.value = false
}
function togglePlay() {
  if (musicLoadPending === musicLoadGeneration) return
  if (!musicSourceReady) return retryMusicPlayback()
  void setPlayback(!(transportIntent ?? playing.value))
}

function playPrev() {
  if (!playlist.value.length) return
  if (mode.value === 'shuffle') {
    if (shuffleHist.value.length > 1) {
      shuffleHist.value.pop()
      return loadIdx(shuffleHist.value[shuffleHist.value.length - 1], true)
    }
    return loadIdx(pickShuffle(), true)
  }
  loadIdx(curIdx.value <= 0 ? playlist.value.length - 1 : curIdx.value - 1, true)
}
async function playNext(auto = false) {
  if (!playlist.value.length) return
  const owner = musicSessionId, key = currentKey.value
  if (mode.value === 'loop-one' && auto) return loadIdx(curIdx.value, true, undefined, !auto)
  if (auto && automaticContinuation.value && curIdx.value === playlist.value.length - 1) {
    try { await appendContinuation() } catch { /* Retain the selected repeat policy when the library is unavailable. */ }
    if (musicDisposed || owner !== musicSessionId || key !== currentKey.value) return
  }
  if (mode.value === 'shuffle') return loadIdx(pickShuffle(), true, undefined, !auto)
  let n = curIdx.value + 1
  if (n >= playlist.value.length) {
    if (mode.value === 'list' && auto) {
      playing.value = false
      return
    }
    n = 0
  }
  loadIdx(n, true, undefined, !auto)
}
function pickShuffle() {
  if (playlist.value.length <= 1) return 0
  let n = curIdx.value
  let tries = 0
  while (n === curIdx.value && tries++ < 32) n = Math.floor(Math.random() * playlist.value.length)
  shuffleHist.value.push(n)
  if (shuffleHist.value.length > 100) shuffleHist.value.shift()
  return n
}
function playFrom(t: IPageMusicTrack) {
  if (!musicPlaybackSource(t)) return
  const k = musicTrackKey(t)
  let i = playlist.value.findIndex((p) => musicTrackKey(p) === k)
  if (i < 0) {
    playlist.value.push({ ...t })
    i = playlist.value.length - 1
  }
  loadIdx(i, true)
}
function removeQueueAt(index: number) {
  cancelMusicTransition()
  if (index < 0 || index >= playlist.value.length) return
  const wasCurrent = index === curIdx.value
  playlist.value.splice(index, 1)
  if (!playlist.value.length) {
    cancelBeatAnalysis(false)
    curIdx.value = 0
    curTime.value = 0
    dur.value = 0
    playing.value = false
    showQueue.value = false
    void mpvMusicControl('stop')
    musicSourceReady = false
    try {
      if (audioRef.value) {
        audioRef.value.pause()
        audioRef.value.removeAttribute('src')
        audioRef.value.load()
      }
    } catch {}
    return
  }
  if (index < curIdx.value) curIdx.value -= 1
  else if (wasCurrent) loadIdx(Math.min(curIdx.value, playlist.value.length - 1), true)
}
function moveQueueNext(index: number) {
  if (index < 0 || index >= playlist.value.length) return
  if (index === curIdx.value || index === curIdx.value + 1) return
  const [track] = playlist.value.splice(index, 1)
  const nextIndex = Math.min(curIdx.value + 1, playlist.value.length)
  playlist.value.splice(nextIndex, 0, track)
  if (index < curIdx.value) curIdx.value -= 1
}
function insertQueueNext(tracks: IPageMusicTrack[]) {
  if (!tracks.length) return
  if (!playlist.value.length) {
    loadPageMusic({ ...tracks[0], playlist: tracks })
    return
  }
  const selected = currentKey.value
  const incomingKeys = new Set(tracks.map(musicTrackKey))
  const incoming = tracks.filter(track => musicTrackKey(track) !== selected)
  const rest = playlist.value.filter(track => musicTrackKey(track) === selected || !incomingKeys.has(musicTrackKey(track)))
  const index = Math.max(0, rest.findIndex(track => musicTrackKey(track) === selected))
  rest.splice(index + 1, 0, ...incoming)
  playlist.value = rest
  curIdx.value = index
}
function playShelfCard(card: ShelfCard) {
  const track = card.data?.track || card.data?.tracks?.[0] || card.data
  playShelfTrack(track)
}
function playShelfTrack(track: IPageMusicTrack | undefined | null) {
  if (!track) return
  const key = musicTrackKey(track)
  const index = playlist.value.findIndex((item) => musicTrackKey(item) === key)
  if (index >= 0) loadIdx(index, true)
  else playFrom(track)
}
function queueShelfTrackNext(track: IPageMusicTrack | undefined | null) {
  if (!track) return
  const key = musicTrackKey(track)
  let index = playlist.value.findIndex((item) => musicTrackKey(item) === key)
  if (index < 0) {
    playlist.value.push({ ...track })
    index = playlist.value.length - 1
  }
  moveQueueNext(index)
}
function collectShelfTrack(track: IPageMusicTrack | undefined | null) {
  if (!track) return
  openCollectModal(track)
}
function handleShelfBoundaryScroll(direction: -1 | 1) {
  if (visualFx.value.shelfMergeCollections) return false
  if (direction > 0 && shelfCollectionPane.value === 'primary') {
    shelfCollectionPane.value = 'secondary'
    return true
  }
  if (direction < 0 && shelfCollectionPane.value === 'secondary') {
    shelfCollectionPane.value = 'primary'
    return true
  }
  return false
}
function seekRel(d: number) {
  if (musicSourceReady && dur.value) {
    const next = Math.max(0, Math.min(dur.value, curTime.value + d))
    void mpvMusicControl('seek', next)
    curTime.value = next
    syncAudioClock()
  }
}
function seekTo(time: number) {
  cancelMusicTransition()
  const next = Math.max(0, Math.min(effectiveDur.value || time, time - lyricTimeOffsetSec.value))
  void mpvMusicControl('seek', next)
  curTime.value = next
  syncAudioClock()
}
function setVol(v: number) {
  vol.value = Math.max(0, Math.min(1, v))
  if (vol.value > 0) muted.value = false
  void mpvMusicControl('setVolume', muted.value ? 0 : vol.value * 100)
  if (audioRef.value) {
    audioRef.value.volume = vol.value
    if (vol.value > 0 && muted.value) {
      muted.value = false
      audioRef.value.muted = false
    }
  }
  saveJson('pm.vol', vol.value)
}
function toggleMute() {
  muted.value = !muted.value
  void mpvMusicControl('setVolume', muted.value ? 0 : vol.value * 100)
  if (audioRef.value) audioRef.value.muted = muted.value
}
function cycleMode() { toggleQueueRepeat() }

function toggleLyrics() {
  showLyrics.value = !showLyrics.value
  nextTick(() => {
    const msg = `[PageMusic] lyrics toggle show=${showLyrics.value} sidePanel=${!!props.sidePanel} hasLyrics=${hasLyrics.value} lines=${lyricLines.value.length}`
    console.info(msg)
  })
}
function onProgDown(e: MouseEvent) {
  if (e.button !== 0) return
  cancelProgressDrag?.()
  const bar = e.currentTarget as HTMLElement
  const generation = musicLoadGeneration
  const session = musicSessionId
  const current = () => !musicDisposed && musicSourceReady && session === musicSessionId
    && generation === musicLoadGeneration && musicLoadPending !== generation && effectiveDur.value > 0
  if (!bar || !session || !current()) return
  const rect = bar.getBoundingClientRect()
  if (rect.width <= 0) return
  const positionAt = (x: number) => Math.max(0, Math.min(1, (x - rect.left) / rect.width)) * effectiveDur.value
  const cancel = () => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', release)
    window.removeEventListener('blur', cancel)
    seekPreview.value = null
    cancelProgressDrag = undefined
  }
  const move = (event: MouseEvent) => {
    if (current()) seekPreview.value = positionAt(event.clientX)
    else cancel()
  }
  const release = (event: MouseEvent) => {
    if (event.button !== 0) return
    const target = current() ? positionAt(event.clientX) : null
    cancel()
    if (target == null) return
    void mpvMusicControl('seek', target)
    curTime.value = target
    syncAudioClock()
  }
  cancelProgressDrag = cancel
  seekPreview.value = positionAt(e.clientX)
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', release)
  window.addEventListener('blur', cancel)
}
function onVolDown(e: MouseEvent) {
  const bar = e.currentTarget as HTMLElement
  if (!bar) return
  const rect = bar.getBoundingClientRect()
  const upd = (cx: number) => setVol(Math.max(0, Math.min(rect.width, cx - rect.left)) / rect.width)
  upd(e.clientX)
  const mv = (ev: MouseEvent) => upd(ev.clientX)
  const up = () => {
    window.removeEventListener('mousemove', mv)
    window.removeEventListener('mouseup', up)
  }
  window.addEventListener('mousemove', mv)
  window.addEventListener('mouseup', up)
}
function handleHide() {
  if (props.sidePanel) { musicPlayerStore.hidePanel(); return }
  try { audioRef.value?.pause() } catch {}
  void mpvMusicControl('stop')
  window.WebToWindow?.({ cmd: 'close' })
  if (!window.WebToWindow) window.close()
}
function handleMin() { window.WebToWindow?.({ cmd: 'minsize' }) }
function handleMax() { window.WebToWindow?.({ cmd: 'maxsize' }) }
function handleRootDblClick(e: MouseEvent) {
  if (shouldHandleMusicPlayerDblClick(e)) handleMax()
}
function syncAudioClock() {
  if (musicSessionId) return
  const a = audioRef.value
  if (!a) return
  const nextTime = Number.isFinite(a.currentTime) ? a.currentTime : 0
  const nextDur = Number.isFinite(a.duration) ? a.duration : 0
  if (Math.abs(curTime.value - nextTime) > 0.015) curTime.value = nextTime
  if (Math.abs(dur.value - nextDur) > 0.05) dur.value = nextDur
}
function startClockLoop() {
  if (clockRaf) return
  const tick = () => {
    syncAudioClock()
    clockRaf = requestAnimationFrame(tick)
  }
  clockRaf = requestAnimationFrame(tick)
}
function stopClockLoop() {
  if (!clockRaf) return
  cancelAnimationFrame(clockRaf)
  clockRaf = 0
}
function onLoaded() {
  syncAudioClock()
  if (effectiveDur.value > 0 && customLyricAppliedKey !== customLyricStorageKey()) loadMeta()
  loadCachedBeatMapForCurrent()
  if (playing.value || !audioRef.value?.paused) startClockLoop()
  fadeTo(1, 460)
}
function onTime() { syncAudioClock() }
function sampleListening(){listeningRecorder.observe({sessionId:musicSessionId,track:curTrack.value?{...curTrack.value,title:title.value,artist:artist.value}:undefined,playing:playing.value,loading:loading.value,position:curTime.value,duration:dur.value,speed:effectSettings.pitchShifter.playbackRate,now:Date.now()})}
function onEnded() {
  if (!musicEndAdvanceEnabled || musicLoadPending === musicLoadGeneration) return
  stopClockLoop()
  syncAudioClock()
  sampleListening();listeningRecorder.complete(musicSessionId)
  fadeTo(0.0001, 420)
  playNext(true)
}
function onErr() {
  if (!audioRef.value?.src) return
  failMusicPlayback()
}
function onPlay() { playing.value = true; syncAudioClock(); startClockLoop() }
function onPause() { playing.value = false; syncAudioClock(); stopClockLoop() }
function emitState() {
  emit('state-change', {
    nextQueued:nextQueued.value,queueCount:playlist.value.length,
    lyricPresentation:lyricPresentation.value,
    lyricOffset: lyricTimeOffsetSec.value, lyricTimingError: lyricTimingError.value,
    trackKey: curTrack.value ? musicTrackKey(curTrack.value) : undefined,
    title: title.value || curTrack.value?.file_name || '',
    artist: artist.value,
    album: album.value,
    coverUrl: coverUrl.value,
    isPlaying: playing.value,
    isLoading: loading.value,
    currentTime: displayTimeSec.value,
    duration: dur.value,
    progressPercent: progPct.value,
    hasTrack: !!curTrack.value,
    showLyrics: showLyrics.value, showFxPanel: showFxPanel.value, autoHideControls: autoHideControls.value, immersive: immersiveMode.value,
    volume: muted.value ? 0 : vol.value,
    fadeInMs: fadeInMs.value, fadeOutMs: fadeOutMs.value,
    mode: mode.value
  })
}

function loadPageMusic(d: any) {
  const incoming: IPageMusicTrack[] = d.playlist?.length ? d.playlist : [d]
  const owned = incoming.filter(track => !!musicPlaybackSource(track))
  const idx = selectedMusicTrackIndex(d, owned)
  if (idx < 0) { errMsg.value = t('music.ownSourcesOnly'); return }
  playlist.value = owned
  void loadIdx(idx, d.resume?.playing !== false, d.resume)
}

onMounted(() => {
  void window.WebMusicAudioCapability?.().then(result => { musicAudioCapable.value = result?.available === true }).catch(() => {})
  const root = playerRoot.value
  const console = root?.querySelector<HTMLElement>('.bottom-bar')
  if (root && console) {
    const updateQueueBounds = () => {
      const bottom = root.getBoundingClientRect().bottom - console.getBoundingClientRect().top + 12
      root.style.setProperty('--music-queue-bottom', `${Math.max(12, bottom)}px`)
    }
    queueBoundsObserver = new ResizeObserver(updateQueueBounds)
    queueBoundsObserver.observe(root)
    queueBoundsObserver.observe(console)
    updateQueueBounds()
  }
  window.addEventListener('keydown', onKeyDown, true)
  vol.value = loadJson('pm.vol', 0.8)
  mode.value = (loadJson('pm.mode', 'loop-list') as PlayMode) || 'loop-list'
  showLyrics.value = loadJson('pm.lyrics', false)
  visualFx.value = normalizeMusicFxConfig(loadJson('pm.visualFx', DEFAULT_MUSIC_FX))
  reloadHotkeySettings()
  desktopLyricsOn.value = loadJson('pm.desktopLyricsOn', false)
  desktopLyricsClickThrough.value = loadJson('pm.desktopLyricsClickThrough', false)
  desktopLyricsLocked.value = loadJson('pm.desktopLyricsLocked', false)
  desktopLyricFps.value = loadJson('pm.desktopLyricFps', 60)
  desktopLyricFontSize.value = loadJson('pm.desktopLyricFontSize', 40)
  desktopLyricPrimaryColor.value = loadJson('pm.desktopLyricPrimaryColor', '#fff9e8')
  desktopLyricSecondaryColor.value = loadJson('pm.desktopLyricSecondaryColor', '#d3e5ec')
  desktopLyricOpacity.value = loadJson('pm.desktopLyricOpacity', 1)
  desktopLyricY.value = loadJson('pm.desktopLyricY', 0.5)
  desktopLyricBgOpacity.value = loadJson('pm.desktopLyricBgOpacity', 0.42)
  desktopLyricShake.value = loadJson('pm.desktopLyricShake', 0.16)
  desktopLyricFontFamily.value = loadJson('pm.desktopLyricFontFamily', 'system')
  desktopLyricHighlightFollow.value = loadJson('pm.desktopLyricHighlightFollow', true)
  if (desktopLyricsOn.value) {
    window.WebOpenLyric?.()
    setTimeout(syncDesktopLyricsWindow, 180)
  }
  diySimpleMode.value = loadJson('pm.diySimpleMode', false)
  globalHotkeysEnabled.value = loadJson('pm.globalHotkeysEnabled', false)
  reloadLocalPlaylists()
  offGlobalHotkey = window.WebOnGlobalHotkey?.((data: any) => runHotkeyAction(String(data?.action || ''))) || null
  if (globalHotkeysEnabled.value && !hotkeyConfigReadFailed.value) void configureGlobalHotkeys()
  const tab = loadJson('pm.tab', 'queue')
  if (['queue', 'fav', 'recent', 'playlists', 'podcasts'].includes(String(tab))) panelTab.value = tab as PanelTab
  favs.value = loadMusicTrackList('pm.favs', { legacyKeys: ['pageMusic.favorites'] })
  recents.value = loadMusicTrackList('pm.recs')
  if (audioRef.value) {
    audioRef.value.volume = vol.value
    audioRef.value.crossOrigin = 'anonymous'
    bindAudio(audioRef.value)
    initAudioEngine()
  }
  if (props.sidePanel) {
    if (musicPlayerStore.pendingLoad) loadPageMusic(musicPlayerStore.pendingLoad)
    return
  }
  if (visualFx.value.splashEnabled) {
    showSplash.value = true
    window.setTimeout(() => showSplash.value = false, 2100)
  }
  const d = appStore.pageMusic
  if (!d) return
  document.title = d.file_name || t('music.playerTitle')
  loadPageMusic(d)
})

watch(curTrack, (t) => { if (t && !props.sidePanel) document.title = t.file_name })
watch(() => [appStore.appTab, appStore.mediaLibrarySection], () => {
  if (props.sidePanel && (appStore.appTab !== 'media' || appStore.mediaLibrarySection !== 'music')) showQueue.value = false
})
watch([lyricPresentation,nextQueued,()=>playlist.value.length,lyricTimeOffsetSec, lyricTimingError, fadeInMs, fadeOutMs, muted, curTrack, playing, loading, curTime, dur, coverUrl, artist, album, progPct, displayTimeSec, vol, mode, showLyrics, showFxPanel, autoHideControls, immersiveMode], emitState, { immediate: true })
watch([curTrack,curTime,dur,playing,loading,title,artist],sampleListening)
watch(() => musicPlayerStore.commandSeq, () => {
  if (musicPlayerStore.command === 'toggle') togglePlay()
  else if (musicPlayerStore.command === 'prev') playPrev()
  else if (musicPlayerStore.command === 'next') playNext(false)
  else if (musicPlayerStore.command === 'play-queued') {
    const index=musicPlayerStore.commandValue,track=playlist.value[index]
    if(Number.isInteger(index)&&track&&musicPlaybackSource(track)&&musicTrackKey(track)===musicPlayerStore.commandTrackKey)void loadIdx(index,true)
    else errMsg.value=t('music.home.queueChanged')
  }
  else if (musicPlayerStore.command === 'seek') seekTo(musicPlayerStore.commandValue)
  else if (musicPlayerStore.command === 'fade-in') setFade('in', musicPlayerStore.commandValue)
  else if (musicPlayerStore.command === 'fade-out') setFade('out', musicPlayerStore.commandValue)
  else if (musicPlayerStore.command === 'lyric-offset') adjustLyricTimeOffset(musicPlayerStore.commandValue)
  else if (musicPlayerStore.command === 'reset-lyric-offset') resetLyricTimeOffset()
  else if (musicPlayerStore.command === 'mute') toggleMute()
  else if (musicPlayerStore.command === 'volume') setVol(musicPlayerStore.commandValue)
  else if (musicPlayerStore.command === 'mode') cycleMode()
  else if (musicPlayerStore.command === 'visual') { markControlsVisible(); showFxPanel.value = true }
  else if (musicPlayerStore.command === 'lyrics') toggleLyrics()
  else if (musicPlayerStore.command === 'lyric-presentation') {lyricPresentation.value=musicPlayerStore.commandValue===1?'flowing':'standard';showLyrics.value=true}
  else if (musicPlayerStore.command === 'immersive') toggleImmersiveMode()
  else if (musicPlayerStore.command === 'auto-hide') { autoHideControls.value = !autoHideControls.value; markControlsVisible() }
  else if (musicPlayerStore.command === 'queue') showQueue.value = !showQueue.value
})
watch(() => musicPlayerStore.nextSeq, () => {
  insertQueueNext(musicPlayerStore.pendingNext)
})
watch(() => musicPlayerStore.loadSeq, () => {
  const d = musicPlayerStore.pendingLoad
  if (!d) return
  loadPageMusic(d)
})
watch(showLyrics, (v) => saveJson('pm.lyrics', v))
watch(panelTab, (v) => {
  saveJson('pm.tab', v)
  listFilter.value = ''
})
watch(() => visualFx.value.skullPresetEnabled, on => { if (on) visualFx.value.visualPreset = 6; else if (visualFx.value.visualPreset === 6) visualFx.value.visualPreset = 0 })
watch(visualFx, (v) => saveJson('pm.visualFx', v), { deep: true })
watch(desktopLyricsOn, (v) => {
  saveJson('pm.desktopLyricsOn', v)
  if (v) {
    window.WebOpenLyric?.()
    setTimeout(syncDesktopLyricsWindow, 120)
  } else {
    window.WebCloseLyric?.()
  }
})
watch([lyricPresentation, flowingColors, desktopLyricText, desktopLyricNext, title, artist, playing, desktopLyricFontSize, desktopLyricPrimaryColor, desktopLyricSecondaryColor, desktopLyricOpacity, desktopLyricY, desktopLyricBgOpacity, desktopLyricShake, desktopLyricFontFamily, desktopLyricHighlightFollow, visualFx], syncDesktopLyricsWindow, { deep: true })
watch([desktopLyricsClickThrough, desktopLyricsLocked, desktopLyricFps], syncDesktopLyricsWindow)
watch(desktopLyricFontSize, (v) => saveJson('pm.desktopLyricFontSize', v))
watch(desktopLyricFps, (v) => saveJson('pm.desktopLyricFps', v))
watch(desktopLyricPrimaryColor, (v) => saveJson('pm.desktopLyricPrimaryColor', v))
watch(desktopLyricSecondaryColor, (v) => saveJson('pm.desktopLyricSecondaryColor', v))
watch(desktopLyricOpacity, (v) => saveJson('pm.desktopLyricOpacity', v))
watch(desktopLyricY, (v) => saveJson('pm.desktopLyricY', v))
watch(desktopLyricBgOpacity, (v) => saveJson('pm.desktopLyricBgOpacity', v))
watch(desktopLyricShake, (v) => saveJson('pm.desktopLyricShake', v))
watch(desktopLyricFontFamily, (v) => saveJson('pm.desktopLyricFontFamily', v))
watch(desktopLyricHighlightFollow, (v) => saveJson('pm.desktopLyricHighlightFollow', v))
watch(diySimpleMode, (v) => saveJson('pm.diySimpleMode', v))
watch(() => visualFx.value.gestureControlEnabled, (v) => {
  gestureHudVisible.value = !!v
  if (v) gestureHudText.value = t('music.gestureHudFallback')
})
watch(() => visualFx.value.liveBackgroundKeep, () => {
  if (visualFx.value.liveBackgroundKeep && visualFx.value.renderQuality === 'release') visualFx.value.renderQuality = 'keep'
})

onBeforeUnmount(() => {
  beatAnalysisController?.abort();beatAnalysisController=null
  listeningRecorder.finish()
  cancelMusicTransition()
  queueBoundsObserver?.disconnect()
  void mpvMusicControl('stop')
  musicDisposed = true
  advanceMusicLoadGeneration()
  if (musicStatusTimer) clearTimeout(musicStatusTimer)
  window.removeEventListener('keydown', onKeyDown, true)
  stopClockLoop()
  if (beatChipTimer) window.clearTimeout(beatChipTimer)
  if (offGlobalHotkey) offGlobalHotkey()
  hotkeyRegistrationVersion++
  void hotkeyRegistrationQueue.then(()=>window.WebConfigureGlobalHotkeys?.([])).catch(()=>{})
  try { audioRef.value?.pause() } catch {}
  if (customCoverUrl.value) URL.revokeObjectURL(customCoverUrl.value)
  if (desktopLyricsOn.value) window.WebCloseLyric?.()
})

function syncHotkeySettings(event:StorageEvent){
 if(event.key!==null&&event.key!==HOTKEY_SETTINGS_KEY&&event.key!=='pm.globalHotkeysEnabled')return
 hotkeyCaptureId.value='';reloadHotkeySettings()
 globalHotkeysEnabled.value=loadJson('pm.globalHotkeysEnabled',false)
 if(!hotkeyConfigReadFailed.value)void configureGlobalHotkeys()
}
onMounted(()=>window.addEventListener('storage',syncHotkeySettings))
onBeforeUnmount(()=>window.removeEventListener('storage',syncHotkeySettings))

function syncMusicTrackLists(event: Event) {
  const key = event instanceof StorageEvent ? event.key : (event as CustomEvent<{key:string}>).detail?.key
  if (!key || key === 'pm.favs') favs.value = loadMusicTrackList('pm.favs')
  if (!key || key === 'pm.recs') recents.value = loadMusicTrackList('pm.recs')
}
onMounted(() => { window.addEventListener(LOCAL_PLAYLISTS_CHANGED, reloadLocalPlaylists); window.addEventListener('storage', reloadLocalPlaylists); window.addEventListener(MUSIC_TRACK_LIST_CHANGED, syncMusicTrackLists); window.addEventListener('storage', syncMusicTrackLists) })
onBeforeUnmount(() => { window.removeEventListener(LOCAL_PLAYLISTS_CHANGED, reloadLocalPlaylists); window.removeEventListener('storage', reloadLocalPlaylists); window.removeEventListener(MUSIC_TRACK_LIST_CHANGED, syncMusicTrackLists); window.removeEventListener('storage', syncMusicTrackLists) })

function snapshotPlayback() {
  if (!curTrack.value || loading.value) return null
  return { track: {...curTrack.value}, playlist: playlist.value.map(track=>({...track})), resume: {position:curTime.value,playing:playing.value,volume:vol.value,mode:mode.value,speed:effectSettings.pitchShifter.playbackRate} }
}
async function suspendPlayback() {
  cancelMusicTransition(); advanceMusicLoadGeneration()
  const result = await mpvMusicControl('stop')
  if (result && !result.ok) throw new Error(result.error || t('music.playbackError'))
  listeningRecorder.finish()
  musicSessionId = ''; musicSourceReady = false; playing.value = false
  musicSpectrumSession.value = ''
  if (musicStatusTimer) clearTimeout(musicStatusTimer)
  stopClockLoop()
}
defineExpose({ togglePlay, playPrev, playNext, seekRel, snapshotPlayback, suspendPlayback })
</script>

<template>
  <div
    ref="playerRoot"
    :class="['mineradio-player', props.embedded ? 'embedded' : '', props.sidePanel && !props.fullPage ? 'side-panel' : '', immersiveMode ? 'immersive' : '', diySimpleMode ? 'simple-mode' : '', controlsVisible ? 'controls-visible' : 'controls-hidden']"
    @dblclick="handleRootDblClick"
    @mousemove="markControlsVisible"
  >

    <div v-if="!props.embedded && !props.nativeWindow" class="mineradio-titlebar q-electron-drag">
      <button class="win-dot close" @click.stop="handleHide"></button>
      <button class="win-dot min" @click.stop="handleMin"></button>
      <button class="win-dot max" @click.stop="handleMax"></button>
    </div>
    <output v-if="restoreAuditEnabled && restoreAudit" class="sr-only" aria-label="音乐恢复诊断">{{ restoreAudit }}</output>
    <MusicFlowingLyrics
      v-if="flowingLyricsVisible"
      :text="lyricLines[activeLine]?.text || lyricLines[0]?.text || title"
      :playing="playing" :colors="flowingColors"
      @exit="showLyrics = false" @standard="lyricPresentation = 'standard'" @settings="markControlsVisible(); showFxPanel = true"
    />
    <MusicImmersiveStage
      :key="visualFx.playerInterface"
      ref="stageRef"
      @stage-frame="bottomConsoleRef?.renderStageGlass($event, visualFx.glassChromaticOffset)"
      @view-zoom="sceneZoomPercent = $event"
      :active="props.active !== false"
      v-else
      :active-line="activeLine"
      :artist="artist"
      :cover-url="coverUrl"
      :current-time="lyricClockSec"
      :has-lyrics="hasLyrics"
      :lyric-debug-text="lyricDebugText"
      :lyric-debug-title="lyricDebugTitle"
      :lyric-lines="lyricLines"
      :meta-load="metaLoad"
      :audio-el="null"
      :audio-session-id="musicSpectrumSession"
      :beat-map="beatMap"
      :playing="playing"
      :show-lyrics="showLyrics"
      :title="title"
      :visual-fx="visualFx"
      :shelf-cards="shelfCards"
      :on-shelf-boundary-scroll="handleShelfBoundaryScroll"
      :queue-focus="queueFocusActive"
      @seek-lyric="seekTo"
      @shelf-card-click="playShelfCard"
      @shelf-track-collect="collectShelfTrack"
      @shelf-track-click="playShelfTrack"
      @shelf-track-next="queueShelfTrackNext"
    />

    <div v-if="desktopLyricsOn && curTrack" :class="['desktop-lyric-preview', playing ? 'visible' : '']" @dblclick.stop="showTrackDetail = true">
      <div class="desktop-lyric-line active" :title="desktopLyricText">{{ desktopLyricText }}</div>
      <div class="desktop-lyric-line next" :title="desktopLyricNext">{{ desktopLyricNext }}</div>
      <div class="desktop-lyric-tools">
        <button type="button" :title="desktopLyricsClickThrough ? t('music.disableClickThrough') : t('music.enableClickThrough')" @click.stop="toggleDesktopLyricsClickThrough">{{ desktopLyricsClickThrough ? t('music.unlock') : t('music.clickThrough') }}</button>
        <button type="button" :title="desktopLyricsLocked ? t('music.unlockDesktopLyrics') : t('music.lockDesktopLyrics')" @click.stop="toggleDesktopLyricsLock">{{ desktopLyricsLocked ? t('music.locked') : t('music.draggable') }}</button>
        <button type="button" :title="t('music.trackDetails')" @click.stop="showTrackDetail = true">{{ t('music.details') }}</button>
        <button type="button" :title="t('music.closeDesktopLyrics')" @click.stop="desktopLyricsOn = false">{{ t('common.close') }}</button>
      </div>
    </div>

    <div v-if="showSplash" class="mineradio-splash">
      <div class="mineradio-splash-noise"></div>
      <div class="mineradio-splash-wordmark">
        <span class="splash-word-mine">BoxPlayer</span>
        <span class="splash-word-radio">Radio</span>
      </div>
      <div class="mineradio-splash-line"></div>
      <div class="mineradio-splash-enter">CLICK / ENTER</div>
    </div>
    <div v-if="beatChipVisible && (beatAnalyzing || beatInfo)" class="music-beat-chip">
      <span>{{ beatAnalyzing ? t('music.analyzing') : `${beatInfo?.bpm || '--'} BPM` }}</span>
      <small>{{ (beatAnalyzing ? beatAnalyzingMode : beatInfo?.mode) === 'dj' ? 'DJ Beat' : 'BP Beat' }}</small>
    </div>
    <div v-if="gestureHudVisible" class="gesture-hud show">
      <b>GESTURE HUD</b>
      <span>{{ gestureHudText }}</span>
    </div>

    <MineradioVisualConsole v-model="visualFx" :visible="showFxPanel" :read-sonic-audio="()=>stageRef?.captureSonicAudio()||null" @close="showFxPanel = false" @hotkeys="showHotkeyModal = true">
      <template #presets="{commit}"><MineradioPresets :value="visualFx.visualPreset" :player-interface="visualFx.playerInterface" @fresh="commit({...visualFx, playerInterface:'fresh'},t('music.cleanPlaybackInterface'))" @change="commit({...visualFx, playerInterface:'particleStage', visualPreset:$event, skullPresetEnabled:$event===6},'视觉预设')"/></template>
      <template #view-controls>
        <p class="music-view-hint">{{t('music.view.hint')}}</p>
        <div class="music-fx-actions" role="group" :aria-label="t('music.view.controls')">
          <button class="music-fx-action" :disabled="!stageRef?.canInteract" @click="stageRef?.zoomView(-150)">{{t('music.view.closer')}}</button>
          <button class="music-fx-action" :disabled="!stageRef?.canInteract" @click="stageRef?.zoomView(150)">{{t('music.view.farther')}}</button>
          <button class="music-fx-action" :disabled="!stageRef?.canInteract" @click="stageRef?.resetView()">{{t('music.view.reset')}}</button>
          <output :aria-label="t('music.view.zoom')">{{sceneZoomPercent}}%</output>
        </div>
      </template>
      <template #archives="{commit}"><MineradioArchives :config="visualFx" @apply="config=>commit(config,'应用存档')"/></template>
      <template #reset="{commit}">
<button class="music-fx-action" @click="commit({...DEFAULT_MUSIC_FX},t('music.resetDefault'))">{{ t('music.resetDefault') }}</button>
      </template>
      <template #palette>
<button class="music-fx-action" @click="sampleCoverPalette">{{ t('music.pickCoverColor') }}</button>
      </template>
      <template #interface>
<div class="music-fx-actions"><button @click="toggleImmersiveMode">{{ immersiveMode ? t('music.exitImmersive') : t('music.immersiveMode') }}</button><button @click="diySimpleMode = !diySimpleMode">{{ diySimpleMode ? t('music.fullVersion') : t('music.simpleMode') }}</button></div>
      </template>
      <template #desktop>
<button class="music-fx-action" @click="toggleDesktopLyrics">{{ desktopLyricsOn ? t('music.closeDesktopLyric') : t('music.desktopLyric') }}</button>      <div v-if="desktopLyricsOn" class="music-fx-color-row">
        <label>
          <span>{{ t('music.primaryLyric') }}</span>
          <input v-model="desktopLyricPrimaryColor" type="color" />
        </label>
        <label>
          <span>{{ t('music.nextLine') }}</span>
          <input v-model="desktopLyricSecondaryColor" type="color" />
        </label>
      </div>
      <label v-if="desktopLyricsOn" class="music-fx-slider">
        <span>{{ t('music.desktopFontSize') }} <b>{{ desktopLyricFontSize }}</b></span>
        <input v-model.number="desktopLyricFontSize" max="72" min="24" step="1" type="range" />
      </label>
      <label v-if="desktopLyricsOn" class="music-fx-slider">
        <span>{{ t('music.desktopOpacity') }} <b>{{ desktopLyricOpacity.toFixed(2) }}</b></span>
        <input v-model.number="desktopLyricOpacity" max="1" min="0.28" step="0.01" type="range" />
      </label>
      <label v-if="desktopLyricsOn" class="music-fx-slider">
        <span>{{ t('music.desktopHeight') }} <b>{{ desktopLyricY.toFixed(2) }}</b></span>
        <input v-model.number="desktopLyricY" max="0.92" min="0.08" step="0.01" type="range" />
      </label>
      <label v-if="desktopLyricsOn" class="music-fx-slider">
        <span>{{ t('music.backgroundOpacity') }} <b>{{ desktopLyricBgOpacity.toFixed(2) }}</b></span>
        <input v-model.number="desktopLyricBgOpacity" max="0.9" min="0" step="0.01" type="range" />
      </label>
      <label v-if="desktopLyricsOn" class="music-fx-slider">
        <span>{{ t('music.cinemaShake') }} <b>{{ desktopLyricShake.toFixed(2) }}</b></span>
        <input v-model.number="desktopLyricShake" max="1" min="0" step="0.01" type="range" />
      </label>
      <div v-if="desktopLyricsOn" class="music-fx-seg">
        <button :class="{ on: desktopLyricFps === 24 }" @click="desktopLyricFps = 24">24</button>
        <button :class="{ on: desktopLyricFps === 30 }" @click="desktopLyricFps = 30">30</button>
        <button :class="{ on: desktopLyricFps === 60 }" @click="desktopLyricFps = 60">60</button>
        <button :class="{ on: desktopLyricFps === 120 }" @click="desktopLyricFps = 120">120</button>
        <button :class="{ on: desktopLyricFps === 0 }" @click="desktopLyricFps = 0">{{ t('music.unlimited') }}</button>
      </div>
      <div v-if="desktopLyricsOn" class="music-fx-seg">
        <button :class="{ on: desktopLyricFontFamily === 'system' }" @click="desktopLyricFontFamily = 'system'">{{ t('music.system') }}</button>
        <button :class="{ on: desktopLyricFontFamily === 'serif' }" @click="desktopLyricFontFamily = 'serif'">{{ t('music.serif') }}</button>
        <button :class="{ on: desktopLyricFontFamily === 'gothic' }" @click="desktopLyricFontFamily = 'gothic'">{{ t('music.gothic') }}</button>
      </div>
      <div v-if="desktopLyricsOn" class="music-fx-toggle-grid">
        <button :class="['music-fx-toggle', desktopLyricHighlightFollow ? 'on' : '']" @click="desktopLyricHighlightFollow = !desktopLyricHighlightFollow">{{ t('music.highlightFollow') }}</button>
        <button :class="['music-fx-toggle', desktopLyricsLocked ? 'on' : '']" @click="toggleDesktopLyricsLock">{{ desktopLyricsLocked ? t('music.windowLocked') : t('music.windowDraggable') }}</button>
        <button :class="['music-fx-toggle', desktopLyricsClickThrough ? 'on' : '']" @click="toggleDesktopLyricsClickThrough">{{ desktopLyricsClickThrough ? t('music.clickThroughOn') : t('music.clickThrough') }}</button>
      </div>

      </template>
      <template #lyric-display>
      <div class="music-fx-seg">
        <button :class="{ on: visualFx.lyricSourceMode === 'original' }" :disabled="lyricSourceBusy || !curTrack" @click="selectOriginalLyrics">{{ t('music.originalLyric') }}</button>
        <button :class="{ on: visualFx.lyricSourceMode === 'custom' }" :disabled="lyricSourceBusy || !curTrack" @click="selectCustomLyrics">{{ t('music.custom') }}</button>
      </div>
      <div v-if="customReadError" class="music-fx-note" role="status">{{customReadError}}</div>
      <div class="music-fx-subsection">{{ t('music.lyricSync') }}</div>
      <div class="music-fx-stepper">
        <button type="button" :title="t('music.lyricSlower')" @click="adjustLyricTimeOffset(-0.1)">-</button>
        <span>{{ t('music.lyricCalibration') }} <b>{{ lyricTimeOffsetSec.toFixed(1) }}s</b></span>
        <button type="button" :title="t('music.lyricFaster')" @click="adjustLyricTimeOffset(0.1)">+</button>
        <button type="button" :title="t('music.resetLyricSync')" @click="resetLyricTimeOffset">{{ t('sound.reset') }}</button>
      </div>
      <div v-if="lyricTimingError" role="status">{{ lyricTimingError }}</div>

      </template>
      <template #lyric-color>
      <div class="music-fx-color-row">
        <label><span>{{ t('music.flowingText') }}</span><input v-model="flowingColors.text" type="color" /></label>
        <label><span>{{ t('music.flowingLight') }}</span><input v-model="flowingColors.light" type="color" /></label>
        <label><span>{{ t('music.flowingBackground') }}</span><input v-model="flowingColors.background" type="color" /></label>
      </div>

      </template>
      <template #lyric-animation>
      </template>
      <template #shelf-display>
      <div class="music-fx-seg">
        <button :class="{ on: visualFx.shelfMode === 'off' }" @click="visualFx.shelfMode = 'off'">{{ t('music.off') }}</button>
        <button :class="{ on: visualFx.shelfMode === 'side' }" @click="visualFx.shelfMode = 'side'">{{ t('music.sidebar') }}</button>
        <button :class="{ on: visualFx.shelfMode === 'stage' }" @click="visualFx.shelfMode = 'stage'">{{ t('music.stage') }}</button>
      </div>
      <div class="music-fx-seg">
        <button :class="{ on: visualFx.shelfCameraMode === 'static' }" @click="setShelfCameraMode('static')">{{ t('music.staticCamera') }}</button>
        <button :class="{ on: visualFx.shelfCameraMode === 'dynamic' }" @click="setShelfCameraMode('dynamic')">{{ t('music.dynamicCamera') }}</button>
      </div>
      <div class="music-fx-seg">
        <button :class="{ on: visualFx.shelfPresence === 'auto' }" @click="visualFx.shelfPresence = 'auto'">{{ t('music.autoHide') }}</button>
        <button :class="{ on: visualFx.shelfPresence === 'always' }" @click="visualFx.shelfPresence = 'always'">{{ t('music.alwaysOn') }}</button>
      </div>

      </template>
      <template #gestures>
<button class="music-fx-action" :aria-pressed="visualFx.gestureControlEnabled" @click="toggleGestureControl">{{ t('music.gestureHud') }}</button>
      </template>
      <template #performance>
      <div class="music-fx-seg">
        <button :class="{ on: visualFx.renderQuality === 'auto' }" @click="visualFx.renderQuality = 'auto'">{{ t('music.auto') }}</button>
        <button :class="{ on: visualFx.renderQuality === 'keep' }" @click="visualFx.renderQuality = 'keep'">{{ t('music.keep') }}</button>
        <button :class="{ on: visualFx.renderQuality === 'release' }" @click="visualFx.renderQuality = 'release'">{{ t('music.release') }}</button>
      </div>
      <div class="music-fx-subnote">{{ visualFx.liveBackgroundKeep ? t('music.liveBackgroundKeepOn') : t('music.backgroundAutoRelease') }}</div>

      </template>
      <template #playback>
<div class="music-fx-actions"><button :disabled="!curTrack" @click="showTrackDetail = true">{{ t('music.trackDetail') }}</button><button :disabled="!coverUrl" @click="showCoverCrop = true">{{ t('music.cropCover') }}</button><button :disabled="!customCoverUrl" @click="clearCustomCover">{{ t('music.clearCover') }}</button><button :disabled="!curTrack" @click="openCollectModal(curTrack)">{{ t('music.collectToPlaylist') }}</button></div>
      </template>
      <template #help>
<div class="music-fx-actions"><button :disabled="beatAnalyzing || !curTrack" @click="showBeatModal = true">{{ t('music.beatAnalyze') }}</button><button @click="visualGuideIndex = 0; showVisualGuide = true">{{ t('music.visualGuide') }}</button><button @click="showHotkeyModal = true">{{ t('music.hotkeys') }}</button></div>
      </template>
    </MineradioVisualConsole>

    <button class="mineradio-library-fab" :aria-expanded="showPanel" aria-label="歌单与队列" @click="showPanel = !showPanel; showQueue = false">歌单 / 队列</button>
    <MusicQueuePanel
      @pointerenter="queueFocusHovered=true" @pointerleave="queueFocusHovered=false"
      :local-playlists="localPlaylists"
      :playlist-error="localPlaylistError"
      @play-collection="playCollection"
      @rename-playlist="renameLocalPlaylist"
      @delete-playlist="deleteLocalPlaylist"
      @remove-playlist-track="removeLocalPlaylistTrack"
      :podcasts="shelfPodcastTracks"
      @create-playlist="createEmptyPlaylist"
      @refresh-playlists="reloadLocalPlaylists"
      :automatic-continuation="automaticContinuation"
      :crossfade="crossfadeEnabled && musicAudioCapable"
      :crossfade-available="musicAudioCapable"
      @automatic-continuation="toggleAutomaticContinuation"
      @crossfade="toggleMusicCrossfade"
      :shuffled="queueShuffled"
      :repeat-one="mode === 'loop-one'"
      @shuffle="toggleQueueShuffle"
      @repeat="toggleQueueRepeat"
      v-model:filter="listFilter"
      v-model:panel-tab="panelTab"
      :current-key="currentKey"
      :fav-keys="favKeys"
      :favs="favs"
      :playlist="playlist"
      :recents="recents"
      :visible="showPanel"
      @clear-recents="recents = []; saveRecs()"
      @close="showPanel = false"
      @next-play="moveQueueNext"
      @play="playFrom"
      @remove-queue="removeQueueAt"
      @remove-fav="removeFav"
      @toggle-fav="toggleFav"
    />

    <Teleport to="body" :disabled="!props.sidePanel || musicPlayerStore.panelVisible">
    <MusicMiniQueue
      @pointerenter="queueFocusHovered=true" @pointerleave="queueFocusHovered=false"
      :shuffled="queueShuffled"
      :repeat-one="mode === 'loop-one'"
      :automatic-continuation="automaticContinuation"
      :crossfade="crossfadeEnabled"
      :crossfade-available="musicAudioCapable"
      @shuffle="toggleQueueShuffle"
      @repeat="toggleQueueRepeat"
      @automatic-continuation="toggleAutomaticContinuation"
      @crossfade="toggleMusicCrossfade"
      :class="{ 'library-queue-drawer': props.sidePanel && !musicPlayerStore.panelVisible }"
      :current-index="curIdx"
      :tracks="playlist"
      :visible="showQueue"
      @close="showQueue = false"
      @play="(idx) => { showQueue = false; loadIdx(idx, true); if (props.sidePanel) musicPlayerStore.showPanel() }"
      @remove="removeQueueAt"
    />
    </Teleport>

    <MusicBottomConsole
      ref="bottomConsoleRef"
      :lyric-presentation="lyricPresentation"
      @lyric-presentation="lyricPresentation=$event;showLyrics=true"
      :auto-hide="autoHideControls"
      :immersive="immersiveMode"
      @auto-hide="autoHideControls = !autoHideControls; markControlsVisible()"
      @reveal="markControlsVisible()"
      @immersive="toggleImmersiveMode"
      @fullscreen="toggleMusicFullscreen"
      @detail="openTrackDetail"
      @collect="openCollectModal(curTrack)"
      :album="album"
      :artist="artist"
      :cover-url="coverUrl"
      :display-time="dispTime"
      :duration-text="fmtTime(effectiveDur)"
      :err-msg="errMsg"
      @retry="retryMusicPlayback"
      :ext="ext"
      :index="curIdx"
      :is-fav="isFav"
      :loading="loading"
      :lyric-debug-text="lyricDebugText"
      :lyric-debug-title="lyricDebugTitle"
      :lyric-offset="lyricTimeOffsetSec"
      :lyric-timing-error="lyricTimingError"
      @lyric-offset="adjustLyricTimeOffset"
      @reset-lyric-offset="resetLyricTimeOffset"
      :meta-load="metaLoad"
      :mode="mode"
      :mode-label="modeLbl"
      :mode-on="modeOn"
      :muted="muted"
      :playing="playing"
      :progress-percent="progPct"
      :show-lyrics="showLyrics"
      :download-track="curTrack || undefined"
      :show-fx-panel="showFxPanel"
      :show-panel="showQueue"
      :title="title"
      :total="playlist.length"
      :vol="vol"
      :fade-in-ms="fadeInMs"
      :fade-out-ms="fadeOutMs"
      @volume="setVol"
      @fade-in="setFade('in', $event)"
      @fade-out="setFade('out', $event)"
      @cycle-mode="cycleMode"
      @next="playNext(false)"
      @prev="playPrev"
      @progress-down="onProgDown"
      @toggle-fav="toggleFav(curTrack)"
      @toggle-fx="showFxPanel = !showFxPanel"
      @toggle-lyrics="toggleLyrics"
      @toggle-mute="toggleMute"
      @toggle-panel="showQueue = !showQueue; showPanel = false"
      @toggle-play="togglePlay"
      @volume-down="onVolDown"
    >
      <template #window-control><slot name="window-control" /></template>
    </MusicBottomConsole>

    <CustomLyricModal
      :track-title="title"
      :visible="showCustomLyric"
      :track-key="customLyricStorageKey()"
      :initial-text="customEditorText"
      :busy="customEditorBusy"
      :loading="customEditorLoading"
      :read-failed="customEditorReadFailed"
      :error="customEditorError"
      @close="closeCustomLyricEditor()"
      @retry="openCustomLyricEditor"
      @delete="commitCustomLyricEditor()"
      @save="commitCustomLyricEditor"
    />

    <CoverCropModal
      :image-url="coverUrl"
      :visible="showCoverCrop"
      @close="showCoverCrop = false"
      @commit="commitCoverCrop"
    />

    <div v-if="showVisualGuide" class="visual-guide-mask spotlight-guide-mask" :data-guide-step="visualGuideCurrent.spot" @click.self="showVisualGuide = false">
      <div :class="['visual-guide-spotlight', visualGuideCurrent.spot]"></div>
      <div class="visual-guide-card">
        <div class="visual-guide-head">
          <span>VISUAL GUIDE · {{ String(visualGuideIndex + 1).padStart(2, '0') }}/{{ String(visualGuideItems.length).padStart(2, '0') }}</span>
          <button type="button" @click="showVisualGuide = false"><X :size="16" :stroke-width="1.75" /></button>
        </div>
        <div class="visual-guide-list staged">
          <div class="visual-guide-item active">
            <b>{{ String(visualGuideIndex + 1).padStart(2, '0') }}</b>
            <div>
              <strong>{{ visualGuideCurrent.title() }}</strong>
              <small>{{ visualGuideCurrent.text() }}</small>
            </div>
          </div>
        </div>
        <div class="visual-guide-actions">
          <button type="button" :disabled="visualGuideIndex <= 0" @click="visualGuideIndex = Math.max(0, visualGuideIndex - 1)">{{ t('music.previousItem') }}</button>
          <button type="button" @click="visualGuideIndex >= visualGuideItems.length - 1 ? showVisualGuide = false : visualGuideIndex += 1">
            {{ visualGuideIndex >= visualGuideItems.length - 1 ? t('music.done') : t('music.nextItem') }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="showHotkeyModal" class="hotkey-modal-mask" @click.self="showHotkeyModal = false" @keydown.stop="hotkeyModalKeydown">
      <div ref="hotkeyPanel" class="hotkey-modal original-hotkey-dialog" role="dialog" aria-modal="true" :aria-label="t('music.hotkeys')">
        <div class="hotkey-modal-head">
          <div><strong>{{t('music.hotkeys')}}</strong><p>{{t('music.hotkeyDefaultInfo')}}</p></div>
          <button type="button" :aria-label="t('common.close')" @click="showHotkeyModal = false"><X :size="16" :stroke-width="1.75" /></button>
        </div>
        <div class="hotkey-toolbar">
          <div class="hotkey-tabs" role="tablist" :aria-label="t('music.hotkeys')">
            <button v-for="scope in (['local','global'] as const)" :key="scope" type="button" role="tab" :aria-selected="hotkeyScope===scope" @click="hotkeyScope=scope">{{t(scope==='local'?'music.hotkeyLocal':'music.hotkeyGlobal')}}</button>
          </div>
          <span>{{t('music.hotkeyCaptureHint')}}</span>
        </div>
        <div v-if="hotkeyScope==='global'" class="hotkey-global-state">
          <button type="button" :disabled="hotkeyConfigReadFailed" :aria-pressed="globalHotkeysEnabled" @click="toggleGlobalHotkeys">{{t(globalHotkeysEnabled?'music.globalHotkeysOn':'music.enableGlobalHotkeys')}}</button>
          <span role="status">{{globalHotkeyStatus || t('music.globalHotkeysOff')}}</span>
        </div>
        <p v-if="hotkeySaveError" class="hotkey-save-error" role="status">{{hotkeySaveError}} <button v-if="hotkeyConfigReadFailed" @click="reloadHotkeySettings(); !hotkeyConfigReadFailed && globalHotkeysEnabled && configureGlobalHotkeys()">{{t('music.hotkeyRetry')}}</button></p>
        <div class="hotkey-list">
          <section v-for="group in hotkeyGroups" :key="group.id" class="hotkey-group">
            <h3>{{hotkeyCategoryLabel(group.id)}}</h3>
            <div v-for="item in group.items" :key="item.id" class="hotkey-row" :class="{conflict:hasHotkeyConflict(activeHotkeyItems,item)}">
              <span class="hotkey-name">{{item.label}}</span>
              <button class="hotkey-capture" type="button" :disabled="hotkeyConfigReadFailed" @keydown="captureHotkey($event,item)" :aria-pressed="hotkeyCaptureId===item.id" :aria-label="`${item.label} · ${hotkeyCaptureId===item.id ? t('music.pressHotkey') : item.value || t('music.hotkeyUnset')}`" @click="hotkeyCaptureId=item.id;hotkeySaveError=''">{{hotkeyCaptureId===item.id ? t('music.pressHotkey') : item.value || t('music.hotkeyUnset')}}</button>
              <button type="button" class="hotkey-reset" :disabled="hotkeyConfigReadFailed" :aria-label="`${t('music.resetDefault')} · ${item.label}`" @click="resetHotkey(item)">{{t('music.hotkeyDefault')}}</button>
              <span class="hotkey-status" :class="{conflict:hasHotkeyConflict(activeHotkeyItems,item),ok:item.value && !hasHotkeyConflict(activeHotkeyItems,item) && (hotkeyScope==='local'||globalHotkeyResults[hotkeyAccelerator(item.value)]==='registered')}">{{hotkeyConfigReadFailed?'—':hotkeyStatusFor(item)}}</span>
            </div>
          </section>
        </div>
      </div>
    </div>

    <div v-if="showCollectModal" class="collect-modal-mask" @click.self="showCollectModal = false">
      <div class="collect-modal">
        <div class="collect-modal-head">
          <div>
            <span>COLLECT TO PLAYLIST</span>
            <small>{{ collectTargetTitle }}</small>
          </div>
          <button type="button" @click="showCollectModal = false"><X :size="16" :stroke-width="1.75" /></button>
        </div>
        <div class="collect-new-row">
          <input v-model="collectNewPlaylistName" :placeholder="t('music.playlistNamePlaceholder')" @keydown.enter="collectCurrentToNewPlaylist" />
          <button type="button" @click="collectCurrentToNewPlaylist">{{ t('music.createAndCollect') }}</button>
        </div>
        <div class="collect-list">
          <button v-for="list in localPlaylists" :key="list.id" type="button" @click="collectCurrentToPlaylist(list) && (showCollectModal = false)">
            <span>{{ list.name }}</span>
            <small>{{ list.tracks.length }} {{ t('music.songsUnit') }}</small>
          </button>
          <p v-if="localPlaylistError" role="status">{{localPlaylistError}}</p>
          <div v-if="!localPlaylists.length" class="collect-empty">{{ t('music.noPlaylists') }}</div>
        </div>
      </div>
    </div>

    <MineradioBeatDialog v-if="showBeatModal" :title="title" :disabled="!curTrack" :analyzing="beatAnalyzing" :active-mode="beatAnalyzingMode" :failed="beatDialogFailed" :status="beatDialogStatus || (beatInfo ? `${t('music.recentResult')}：${beatInfo.mode === 'dj' ? 'DJ' : 'MR'} · ${beatInfo.bpm} BPM · ${beatInfo.peaks} peaks` : '')" @close="closeBeatDialog" @cancel="cancelBeatAnalysis()" @start="analyzeCurrentBeat" />

    <MineradioDetails v-if="showTrackDetail && curTrack" theme="stage" :heading="detailHeading" :title="detailTitle" :subtitle="artist || t('music.unknownArtist')" :cover="trackDetailKind === 'artist' ? '' : coverUrl" :avatar="trackDetailKind === 'artist'" :rows="detailRows" :status="trackDetailKind === 'song' ? undefined : detailLoading ? t('common.loading') : detailLoadError" :chips="detailChips" :tracks="detailCollection" :section-title="trackDetailKind === 'song' ? undefined : t('music.detail.libraryTracks')" :current-key="musicTrackKey(curTrack)" @close="showTrackDetail = false" @play="(tracks,target)=>{showTrackDetail=false;playCollection(tracks,target)}" @collect="track=>{showTrackDetail=false;openCollectModal(track)}" @next="track=>insertQueueNext([track])">
      <template #actions><button class="detail-action-toggle" :disabled="!detailCollection.length" @click="detailCollection[0] && (showTrackDetail=false,playCollection(detailCollection,detailCollection[0]))">{{ t('music.play') }}</button></template>
    </MineradioDetails>

    <audio
      ref="audioRef"
      preload="auto"
      style="display:none"
      @durationchange="onLoaded"
      @ended="onEnded"
      @error="onErr"
      @loadedmetadata="onLoaded"
      @pause="onPause"
      @play="onPlay"
      @timeupdate="onTime"
    />
  </div>
</template>

<style scoped lang="less">
.mineradio-player {
  position: relative;
  width: 100%;
  height: 100vh;
  overflow: hidden;
  --music-stage-bg: #050608;
  --music-stage-text: #fff;
  --music-stage-muted: rgba(255,255,255,.56);
  --music-stage-subtle: rgba(255,255,255,.28);
  --music-lyric-idle: rgba(255,255,255,.26);
  --music-lyric-hover: rgba(255,255,255,.72);
  --music-lyric-active: #fff9e8;
  --music-lyric-past: rgba(255,255,255,.14);
  --music-stage-base: #08090b;
  --music-stage-bg-filter: blur(120px) brightness(.18) saturate(1.5);
  --music-stage-bg-opacity: .92;
  --music-particle-blend: screen;
  --music-particle-filter: drop-shadow(0 0 22px rgba(143,245,234,.34));
  --music-stage-aura:
    radial-gradient(circle at 50% 36%, rgba(0,245,212,.18), transparent 30%),
    radial-gradient(circle at 72% 22%, rgba(244,210,138,.13), transparent 24%),
    radial-gradient(circle at 18% 70%, rgba(36,66,255,.15), transparent 32%);
  --music-stage-vignette:
    radial-gradient(circle at 50% 34%, rgba(255,255,255,.06), transparent 30%),
    linear-gradient(180deg, rgba(8,9,11,.06), rgba(8,9,11,.24) 56%, rgba(8,9,11,.74)),
    linear-gradient(90deg, rgba(8,9,11,.48), transparent 22%, transparent 78%, rgba(8,9,11,.48));
  --music-console-bg: rgba(4,7,10,.34);
  --music-console-border: rgba(255,255,255,.24);
  --music-console-shadow:
    inset 0 1px 0 rgba(255,255,255,.24),
    inset 0 0 0 1px rgba(255,255,255,.10),
    0 20px 60px rgba(0,0,0,.24);
  --music-console-hover: rgba(255,255,255,.12);
  --music-console-tag-bg: rgba(255,255,255,.075);
  --music-console-track: rgba(255,255,255,.16);
  --music-console-sleep-text: rgba(255,255,255,.78);
  color: var(--music-stage-text);
  background: var(--music-stage-bg);
  user-select: none;
  -webkit-font-smoothing: antialiased;
}


/* The WebGL stage stays cinematic in either app theme. Light panels below
   own their palette; they must not wash out the canvas or its captions. */

.mineradio-player.embedded {
  height: 100%;
}
.mineradio-player.side-panel :deep(.bottom-bar) {
  width: calc(100% - 22px);
  bottom: 10px;
  padding: 8px 10px 10px;
  border-radius: var(--bp-radius-lg);
}
.mineradio-player.side-panel :deep(.controls) {
  grid-template-columns: 1fr;
  gap: 7px;
}
.mineradio-player.side-panel :deep(.control-track),
.mineradio-player.side-panel :deep(.control-cluster.modes) {
  justify-content: center;
}
.mineradio-player.side-panel :deep(.volume-control),
.mineradio-player.side-panel :deep(.source-control),
.mineradio-player.side-panel :deep(.control-status) {
  display: none;
}
.mineradio-player.side-panel :deep(.control-title) {
  max-width: 220px;
}
.mineradio-player.side-panel :deep(.music-cover-shell) {
  width: min(188px, 54vw, 34vh);
}
.mineradio-player.side-panel :deep(.music-cover-wrap) {
  padding-bottom: 176px;
}
.mineradio-player.side-panel :deep(.music-lyric-stage) {
  padding: 24px 18px 176px;
}
.mineradio-player.side-panel :deep(.music-lyric-line) {
  font-size: 18px;
}
.mineradio-player.controls-hidden :deep(.bottom-bar),
.mineradio-player.controls-hidden :deep(.bottom-handle) {
  opacity: 0;
  transform: translateX(-50%) translateY(88px) scale(.972);
  pointer-events: none;
}
.mineradio-player.immersive.controls-hidden .music-fx-panel,
.mineradio-player.immersive.controls-hidden .mineradio-titlebar {
  opacity: 0;
  pointer-events: none;
}
.mineradio-player.immersive :deep(.music-stage-copy) {
  opacity: .72;
}
.mineradio-player.simple-mode .music-fx-panel {
  width: min(380px, calc(100vw - 48px));
}
.mineradio-player.simple-mode .music-fx-presets,
.mineradio-player.simple-mode .music-fx-user-slots {
  display: none;
}
.mineradio-player.simple-mode :deep(.bottom-bar) {
  width: min(780px, calc(100vw - 42px));
}
.desktop-lyric-preview {
  position: absolute;
  z-index: 6;
  left: 50%;
  bottom: 132px;
  width: min(720px, calc(100vw - 160px));
  min-height: 78px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "active tools"
    "next tools";
  gap: 3px 18px;
  align-items: center;
  padding: 13px 16px 13px 20px;
  border: 1px solid rgba(255,255,255,.08);
  border-radius: var(--bp-radius-sheet);
  color: rgba(255,255,255,.92);
  background:
    radial-gradient(circle at 0 0, rgba(0,245,212,.12), transparent 36%),
    linear-gradient(145deg, rgba(9,11,15,.46), rgba(7,8,12,.66));
  box-shadow: 0 22px 70px rgba(0,0,0,.32), inset 0 1px 0 rgba(255,255,255,.08);
  backdrop-filter: blur(26px) saturate(1.18);
  opacity: 0;
  pointer-events: none;
  transform: translateX(-50%) translateY(10px);
  transition: opacity .8s ease, transform .8s cubic-bezier(.16,1,.3,1);
}
.desktop-lyric-preview.visible {
  opacity: 1;
  pointer-events: auto;
  transform: translateX(-50%) translateY(0);
}
.desktop-lyric-line {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.desktop-lyric-line.active {
  grid-area: active;
  color: #fff9e8;
  font-size: clamp(20px, 2.5vw, 34px);
  font-weight: 840;
  letter-spacing: .02em;
  text-shadow: 0 0 18px rgba(244,210,138,.20), 0 0 42px rgba(0,245,212,.14), 0 16px 44px rgba(0,0,0,.55);
}
.desktop-lyric-line.next {
  grid-area: next;
  color: rgba(255,255,255,.38);
  font-size: 13px;
  font-weight: 680;
}
.desktop-lyric-tools {
  grid-area: tools;
  display: grid;
  gap: 7px;
}
.desktop-lyric-tools button {
  height: 26px;
  padding: 0 10px;
  border: 1px solid rgba(255,255,255,.08);
  border-radius: 999px;
  color: rgba(255,255,255,.62);
  background: rgba(255,255,255,.045);
  font-size: 10px;
  font-weight: 760;
  cursor: pointer;
}
.desktop-lyric-tools button:hover {
  border-color: rgba(0,245,212,.26);
  color: #fff;
  background: rgba(0,245,212,.08);
}
.mineradio-player.controls-visible .desktop-lyric-preview,
.mineradio-player.side-panel .desktop-lyric-preview {
  opacity: 0;
  pointer-events: none;
  transform: translateX(-50%) translateY(12px);
}
.mineradio-splash {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  background:
    linear-gradient(115deg, transparent 0%, rgba(255,83,103,.055) 24%, transparent 42%, rgba(244,210,138,.052) 62%, transparent 82%),
    repeating-linear-gradient(90deg, rgba(255,255,255,.030) 0 1px, transparent 1px 54px),
    repeating-linear-gradient(0deg, rgba(255,255,255,.020) 0 1px, transparent 1px 46px),
    radial-gradient(circle at 50% 48%, rgba(0,245,212,.16), transparent 30%),
    linear-gradient(180deg, #020606 0%, #050607 42%, #000 100%);
  pointer-events: none;
  animation: mineradioSplashFade 2.1s ease forwards;
  overflow: hidden;
}
.mineradio-splash::after {
  content: '';
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, rgba(0,0,0,.82), transparent 21%, transparent 79%, rgba(0,0,0,.82)),
    linear-gradient(180deg, rgba(0,0,0,.68), transparent 32%, transparent 64%, rgba(0,0,0,.74));
}
.mineradio-splash-noise {
  position: absolute;
  inset: 0;
  opacity: .04;
  background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.55'/%3E%3C/svg%3E");
  background-size: 180px 180px;
  mix-blend-mode: screen;
}
.mineradio-splash-wordmark {
  position: relative;
  z-index: 2;
  width: min(940px, 82vw);
  height: clamp(70px, 12vw, 136px);
  font-size: clamp(38px, 7vw, 104px);
  font-weight: 760;
  letter-spacing: -.045em;
  text-shadow: 0 0 28px rgba(0,245,212,.22), 0 22px 78px rgba(0,0,0,.56);
  animation: mineradioSplashWord 1.7s cubic-bezier(.16,1,.3,1) forwards;
}
.splash-word-mine,
.splash-word-radio {
  position: absolute;
  top: 50%;
  left: 50%;
  white-space: nowrap;
  transform: translate(-50%, -50%);
}
.splash-word-mine {
  color: #f8f8f2;
  animation: mineradioSplashMine 1.9s cubic-bezier(.16,1,.3,1) forwards;
}
.splash-word-radio {
  background: linear-gradient(94deg, rgba(255,255,255,.06), #fff 26%, rgba(244,210,138,.98) 48%, rgba(122,215,194,.90) 68%, rgba(255,255,255,.82));
  background-size: 300% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  -webkit-text-fill-color: transparent;
  animation: mineradioSplashRadio 1.9s cubic-bezier(.16,1,.3,1) forwards;
}
.mineradio-splash-line {
  position: absolute;
  z-index: 2;
  left: 50%;
  top: calc(50% + 78px);
  width: min(520px, 58vw);
  height: 2px;
  background: linear-gradient(90deg, transparent, rgba(0,245,212,.88), rgba(244,210,138,.78), transparent);
  box-shadow: 0 0 18px rgba(244,210,138,.24), 0 0 34px rgba(122,215,194,.10);
  transform: translateX(-50%) scaleX(.2);
  transform-origin: center;
  animation: mineradioSplashLine 1.8s cubic-bezier(.16,1,.3,1) forwards;
}
.mineradio-splash-enter {
  position: absolute;
  z-index: 2;
  left: 50%;
  top: calc(50% + 106px);
  color: rgba(255,255,255,.62);
  font-size: 11px;
  font-weight: 780;
  letter-spacing: .24em;
  transform: translateX(-50%);
  text-shadow: 0 0 18px rgba(244,210,138,.24), 0 0 34px rgba(122,215,194,.12);
  animation: mineradioSplashEnter 1.8s ease-in-out infinite alternate;
}
@keyframes mineradioSplashFade {
  0%, 72% { opacity: 1; }
  100% { opacity: 0; }
}
@keyframes mineradioSplashWord {
  0% { opacity: 0; transform: translateY(18px) scale(.96); filter: blur(16px); }
  32% { opacity: 1; filter: blur(0); }
  100% { opacity: .86; transform: translateY(0) scale(1); }
}
@keyframes mineradioSplashMine {
  0% { opacity: 0; clip-path: inset(48% 0 49% 0); transform: translate(calc(-50% - 10px), -42%) skewX(-10deg) scaleX(1.08); letter-spacing: .055em; }
  46% { opacity: 1; clip-path: inset(0); transform: translate(-50%, -50%) skewX(0) scaleX(1); letter-spacing: -.038em; }
  100% { opacity: 1; transform: translate(calc(-50% - clamp(62px, 9vw, 128px)), -50%) scale(.998); }
}
@keyframes mineradioSplashRadio {
  0%, 28% { opacity: 0; clip-path: inset(52% 0 44% 0); transform: translate(calc(-50% + clamp(70px, 11vw, 130px)), -50%) skewX(9deg) scaleX(1.06); background-position: 0 0; }
  58% { opacity: .9; clip-path: inset(20% 0 18% 0); background-position: 52% 0; }
  100% { opacity: 1; clip-path: inset(0); transform: translate(calc(-50% + clamp(190px, 23vw, 286px)), -50%) scale(1); background-position: 100% 0; }
}
@keyframes mineradioSplashLine {
  0% { opacity: 0; transform: translateX(-50%) scaleX(.08); }
  38% { opacity: 1; }
  100% { opacity: .38; transform: translateX(-50%) scaleX(1); }
}
@keyframes mineradioSplashEnter {
  from { opacity: .34; transform: translateX(-50%) translateY(4px); }
  to { opacity: .78; transform: translateX(-50%) translateY(0); }
}
.music-beat-chip {
  position: fixed;
  top: 58px;
  right: 24px;
  z-index: 24;
  display: grid;
  gap: 2px;
  min-width: 92px;
  padding: 9px 12px;
  border: 1px solid rgba(0,245,212,.22);
  border-radius: 999px;
  color: var(--music-stage-text);
  background: linear-gradient(145deg, rgba(10,18,22,.58), rgba(3,5,8,.72));
  box-shadow: 0 16px 44px rgba(0,0,0,.25), inset 0 1px 0 rgba(255,255,255,.10);
  backdrop-filter: blur(22px) saturate(1.2);
  pointer-events: none;
}
.music-beat-chip span {
  font-size: 12px;
  font-weight: 860;
}
.music-beat-chip small {
  color: var(--music-stage-muted);
  font-size: 9px;
  font-weight: 820;
  letter-spacing: .14em;
  text-transform: uppercase;
}
.music-fx-panel {
  position: absolute;
  z-index: 18;
  right: -460px;
  top: 64px;
  bottom: 132px;
  width: min(444px, calc(100vw - 48px));
  max-height: none;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 18px 18px 20px;
  border: 1px solid rgba(0,245,212,.16);
  border-radius: 20px;
  color: var(--music-stage-text);
  background: rgba(8,11,15,.48);
  box-shadow: 0 24px 80px rgba(0,0,0,.38), inset 0 1px 0 rgba(255,255,255,.12);
  backdrop-filter: blur(44px) saturate(1.34);
  opacity: 0;
  pointer-events: none;
  transform: translateY(16px) scale(.97);
  transition: right .55s cubic-bezier(.16,1,.3,1), opacity .45s cubic-bezier(.16,1,.3,1), transform .55s cubic-bezier(.16,1,.3,1);
  scrollbar-width: thin;
  scrollbar-color: rgba(0,245,212,.28) transparent;
}
.music-fx-panel.show {
  right: 24px;
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0) scale(1);
}
.music-fx-panel::-webkit-scrollbar {
  width: 3px;
}
.music-fx-panel::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: rgba(0,245,212,.28);
}
.music-fx-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.music-fx-title {
  font-size: 18px;
  font-weight: 840;
}
.music-fx-sub {
  margin-top: 4px;
  color: var(--music-stage-muted);
  font-size: 10px;
  font-weight: 760;
  letter-spacing: .12em;
}
.music-fx-presets {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 16px;
}
.music-fx-preset {
  min-height: 40px;
  border: 1px solid rgba(255,255,255,.09);
  border-radius: 12px;
  color: var(--music-stage-text);
  background:
    radial-gradient(circle at 18% 12%, rgba(0,245,212,.10), transparent 42%),
    rgba(255,255,255,.04);
  font-size: 12px;
  font-weight: 760;
  cursor: pointer;
  transition: transform .18s, border-color .18s, background .18s, box-shadow .18s;
}
.music-fx-preset:hover {
  transform: translateY(-1px);
  border-color: rgba(244,210,138,.28);
  background:
    radial-gradient(circle at 18% 12%, rgba(244,210,138,.14), transparent 42%),
    rgba(255,255,255,.065);
  box-shadow: 0 14px 32px rgba(0,0,0,.18);
}
.music-fx-user-slots {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 8px;
}
.music-fx-slot {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 48px;
  gap: 6px;
  min-width: 0;
}
.music-fx-slot button {
  min-width: 0;
  min-height: 38px;
  border: 1px solid rgba(255,255,255,.085);
  border-radius: 12px;
  color: var(--music-stage-muted);
  background: rgba(255,255,255,.035);
  font-size: 11px;
  font-weight: 760;
  cursor: pointer;
  transition: color .18s, background .18s, border-color .18s, transform .18s;
}
.music-fx-slot button:first-child {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  padding: 6px 10px;
}
.music-fx-slot button span,
.music-fx-slot button small {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.music-fx-slot button small {
  color: var(--music-stage-subtle);
  font-size: 10px;
}
.music-fx-slot button:hover {
  color: var(--music-stage-text);
  border-color: rgba(0,245,212,.28);
  background: rgba(0,245,212,.075);
  transform: translateY(-1px);
}
.music-fx-reset {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(255,255,255,.13);
  border-radius: 12px;
  color: var(--music-stage-muted);
  background: rgba(255,255,255,.055);
  cursor: pointer;
}
.music-fx-reset:hover {
  color: var(--music-stage-text);
  border-color: rgba(0,245,212,.32);
  background: rgba(0,245,212,.08);
}
.music-fx-section {
  margin: 18px 0 10px;
  color: var(--music-stage-muted);
  font-size: 11px;
  font-weight: 820;
  letter-spacing: .08em;
}
.music-fx-subsection {
  margin: 10px 0 6px;
  color: rgba(244,210,138,.68);
  font-size: 10px;
  font-weight: 780;
  letter-spacing: .08em;
}
.music-view-hint{font-size:11px;line-height:1.7;color:var(--music-stage-muted);margin:4px 0 12px}
.music-fx-actions output{display:flex;align-items:center;justify-content:center;font-size:12px;font-variant-numeric:tabular-nums;color:var(--music-stage-muted)}
.music-fx-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 8px;
}
.music-fx-action {
  height: 34px;
  border: 1px solid rgba(255,255,255,.11);
  border-radius: var(--bp-radius-md);
  color: var(--music-stage-muted);
  background: rgba(255,255,255,.045);
  font-size: 12px;
  font-weight: 720;
  cursor: pointer;
  transition: background .18s, border-color .18s, color .18s, transform .18s;
}
.music-fx-action:hover {
  color: var(--music-stage-text);
  border-color: rgba(0,245,212,.30);
  background: rgba(0,245,212,.08);
  transform: translateY(-1px);
}
.music-fx-action.on {
  color: #eafffb;
  border-color: rgba(0,245,212,.34);
  background: rgba(0,245,212,.10);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.08), 0 10px 28px rgba(0,245,212,.06);
}
.music-fx-action:disabled {
  opacity: .36;
  cursor: default;
  transform: none;
}
.music-fx-toggle-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 8px 0;
}
.music-fx-toggle {
  height: 36px;
  border: 1px solid rgba(255,255,255,.09);
  border-radius: 12px;
  color: var(--music-stage-muted);
  background: rgba(255,255,255,.038);
  font-size: 12px;
  font-weight: 760;
  cursor: pointer;
  transition: color .18s, background .18s, border-color .18s, box-shadow .18s, transform .18s;
}
.music-fx-toggle:hover {
  color: var(--music-stage-text);
  transform: translateY(-1px);
}
.music-fx-toggle.on {
  color: var(--music-stage-text);
  border-color: rgba(0,245,212,.32);
  background: rgba(0,245,212,.11);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.12), 0 10px 28px rgba(0,245,212,.07);
}
.music-fx-color-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 8px 0 4px;
}
.music-fx-color-row label {
  display: flex;
  min-width: 0;
  height: 42px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 8px 0 11px;
  border: 1px solid rgba(255,255,255,.09);
  border-radius: 12px;
  color: var(--music-stage-muted);
  background: rgba(255,255,255,.038);
  font-size: 11px;
  font-weight: 760;
}
.music-fx-color-row input[type='color'] {
  width: 24px;
  height: 24px;
  flex: 0 0 auto;
  padding: 0;
  border: 1px solid rgba(255,255,255,.22);
  border-radius: 50%;
  overflow: hidden;
  background: transparent;
  cursor: pointer;
}
.music-fx-color-row input[type='color']::-webkit-color-swatch-wrapper {
  padding: 0;
}
.music-fx-color-row input[type='color']::-webkit-color-swatch {
  border: 0;
  border-radius: 50%;
}
.music-fx-color-pick {
  height: 42px;
  border: 1px solid rgba(244,210,138,.18);
  border-radius: 12px;
  color: rgba(244,210,138,.88);
  background: rgba(244,210,138,.07);
  font-size: 11px;
  font-weight: 820;
  cursor: pointer;
}
.music-fx-color-pick:hover {
  color: #fff0bf;
  border-color: rgba(244,210,138,.36);
  background: rgba(244,210,138,.12);
}
.music-fx-swatches {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 7px;
  margin: 7px 0 2px;
}
.music-fx-swatches button {
  height: 24px;
  border: 1px solid rgba(255,255,255,.16);
  border-radius: 8px;
  background: var(--swatch, #9db8cf);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.22), 0 8px 18px rgba(0,0,0,.18);
  cursor: pointer;
}
.music-fx-swatches button:hover {
  transform: translateY(-1px);
}
.music-fx-color-lab {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 7px;
  margin: 8px 0 4px;
}
.music-fx-color-lab button {
  min-height: 32px;
  border: 1px solid color-mix(in srgb, var(--lab-color, #00f5d4) 28%, rgba(255,255,255,.09));
  border-radius: 10px;
  color: rgba(255,255,255,.72);
  background: linear-gradient(135deg, color-mix(in srgb, var(--lab-color, #00f5d4) 18%, transparent), rgba(255,255,255,.035));
  font-size: 11px;
  font-weight: 780;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.14);
  cursor: pointer;
}
.music-fx-color-lab button:hover {
  border-color: color-mix(in srgb, var(--lab-color, #00f5d4) 56%, rgba(255,255,255,.18));
  color: #eafffb;
  background: linear-gradient(135deg, color-mix(in srgb, var(--lab-color, #00f5d4) 30%, transparent), rgba(255,255,255,.055));
}
.music-fx-subnote {
  margin: -2px 0 10px;
  padding: 8px 10px;
  border: 1px solid rgba(255,255,255,.07);
  border-radius: 12px;
  color: rgba(255,255,255,.42);
  background: rgba(255,255,255,.025);
  font-size: 10.5px;
  line-height: 1.45;
}
.visual-guide-mask,
.hotkey-modal-mask,
.beat-modal-mask,
.collect-modal-mask {
  position: fixed;
  inset: 0;
  z-index: 42;
  display: grid;
  place-items: center;
  padding: 28px;
  background: rgba(0,0,0,.36);
  backdrop-filter: blur(8px);
}
.spotlight-guide-mask {
  background:
    radial-gradient(circle at var(--spot-x, 50%) var(--spot-y, 50%), transparent 0 82px, rgba(0,0,0,.18) 118px, rgba(0,0,0,.58) 100%),
    rgba(0,0,0,.18);
  backdrop-filter: blur(4px);
}
.visual-guide-spotlight {
  position: fixed;
  z-index: -1;
  width: 168px;
  height: 168px;
  border: 1px solid rgba(0,245,212,.28);
  border-radius: 50%;
  box-shadow: 0 0 0 9999px rgba(0,0,0,.18), 0 0 42px rgba(0,245,212,.12), inset 0 0 30px rgba(0,245,212,.08);
  pointer-events: none;
}
.visual-guide-spotlight.one {
  left: 22px;
  bottom: 86px;
}
.visual-guide-spotlight.two {
  right: 10px;
  bottom: 92px;
}
.visual-guide-spotlight.three {
  right: 286px;
  top: 72px;
}
.visual-guide-spotlight.stage {
  left: 50%;
  top: 38%;
  width: 260px;
  height: 260px;
  transform: translate(-50%, -50%);
}
.visual-guide-spotlight.bottom {
  left: 50%;
  bottom: 42px;
  width: min(900px, calc(100vw - 80px));
  height: 128px;
  border-radius: 42px;
  transform: translateX(-50%);
}
.visual-guide-spotlight.shelf {
  right: 40px;
  top: 170px;
  width: 270px;
  height: 430px;
  border-radius: 38px;
}
.visual-guide-spotlight.fx {
  right: 12px;
  bottom: 96px;
  width: 420px;
  height: 520px;
  border-radius: 32px;
}
.visual-guide-card,
.hotkey-modal,
.beat-modal,
.collect-modal {
  width: min(460px, calc(100vw - 42px));
  border: 1px solid rgba(0,245,212,.18);
  border-radius: var(--bp-radius-sheet);
  background: radial-gradient(ellipse at 10% 0%, rgba(101,58,51,.28), transparent 65%), linear-gradient(135deg,rgba(27,23,27,.96),rgba(7,8,9,.98));
  --music-stage-text: #eee;
  --music-stage-muted: rgba(255,255,255,.62);
  backdrop-filter: blur(24px);
  box-shadow: 0 34px 110px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.10);
  color: var(--music-stage-text);
  overflow: hidden;
}
.visual-guide-head,
.hotkey-modal-head,
.beat-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 18px;
  border-bottom: 1px solid rgba(255,255,255,.08);
  color: rgba(255,255,255,.72);
  font-size: 11px;
  font-weight: 860;
  letter-spacing: .18em;
}
.visual-guide-head button,
.hotkey-modal-head button,
.beat-modal-head button {
  width: 28px;
  height: 28px;
  border: 1px solid rgba(255,255,255,.10);
  border-radius: 50%;
  color: rgba(255,255,255,.62);
  background: rgba(255,255,255,.045);
  cursor: pointer;
}
.hotkey-list {
  display: grid;
  gap: 8px;
  padding: 16px;
}
.hotkey-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px 0;
}
.hotkey-toolbar .music-fx-toggle {
  min-width: 128px;
}
.hotkey-toolbar span {
  color: rgba(255,255,255,.45);
  font-size: 11px;
  line-height: 1.5;
}
.hotkey-row {
  display: grid;
  grid-template-columns: 128px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid rgba(255,255,255,.08);
  border-radius: var(--bp-radius-md);
  background: rgba(255,255,255,.04);
}
.hotkey-row.conflict {
  border-color: rgba(255,94,130,.42);
  background: rgba(255,94,130,.075);
}
.hotkey-row kbd {
  display: inline-flex;
  min-height: 28px;
  align-items: center;
  justify-content: center;
  padding: 0 9px;
  border: 1px solid rgba(0,245,212,.20);
  border-radius: var(--bp-radius-sm);
  color: rgba(0,245,212,.88);
  background: rgba(0,245,212,.065);
  font-family: var(--bp-font-mono);
  font-size: 11px;
  font-weight: 700;
}
.hotkey-capture {
  display: inline-flex;
  min-height: 28px;
  align-items: center;
  justify-content: center;
  padding: 0 9px;
  border: 1px solid rgba(0,245,212,.20);
  border-radius: var(--bp-radius-sm);
  color: rgba(0,245,212,.88);
  background: rgba(0,245,212,.065);
  font-family: var(--bp-font-mono);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.hotkey-capture:focus {
  outline: 0;
  border-color: rgba(244,210,138,.48);
  color: #fff0c7;
  background: rgba(244,210,138,.10);
}
.hotkey-row span {
  color: var(--music-stage-muted);
  font-size: 12px;
}
.beat-modal {
  width: min(520px, calc(100vw - 42px));
}
.beat-modal-copy {
  margin: 0;
  padding: 14px 18px 4px;
  color: rgba(255,255,255,.52);
  font-size: 12px;
  line-height: 1.65;
}
.beat-modal-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 14px 18px;
}
.beat-modal-grid button {
  min-height: 112px;
  padding: 14px;
  border: 1px solid rgba(255,255,255,.09);
  border-radius: 16px;
  background: rgba(255,255,255,.045);
  color: rgba(255,255,255,.86);
  text-align: left;
  cursor: pointer;
}
.beat-modal-grid button:hover:not(:disabled) {
  border-color: rgba(0,245,212,.32);
  background: rgba(0,245,212,.08);
}
.beat-modal-grid button:disabled {
  cursor: not-allowed;
  opacity: .52;
}
.beat-modal-grid b {
  display: block;
  margin-bottom: 7px;
  color: #eafffb;
  font-size: 14px;
}
.beat-modal-grid span {
  display: block;
  color: rgba(255,255,255,.48);
  font-size: 11px;
  line-height: 1.55;
}
.beat-modal-status {
  margin: 0 18px 18px;
  padding: 9px 10px;
  border: 1px solid rgba(244,210,138,.18);
  border-radius: 12px;
  color: rgba(244,210,138,.82);
  background: rgba(244,210,138,.055);
  font-size: 11px;
  font-weight: 760;
}
.collect-modal {
  width: min(430px, calc(100vw - 42px));
}
.collect-modal-head {
  display: flex;
  justify-content: space-between;
  gap: 14px;
  padding: 18px;
  border-bottom: 1px solid rgba(255,255,255,.08);
}
.collect-modal-head span {
  display: block;
  color: rgba(255,255,255,.88);
  font-size: 12px;
  font-weight: 860;
  letter-spacing: .14em;
}
.collect-modal-head small {
  display: block;
  margin-top: 6px;
  color: rgba(255,255,255,.45);
  font-size: 11px;
}
.collect-modal-head button {
  width: 30px;
  height: 30px;
  border: 1px solid rgba(255,255,255,.1);
  border-radius: 50%;
  color: rgba(255,255,255,.62);
  background: rgba(255,255,255,.045);
  cursor: pointer;
}
.collect-new-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  padding: 14px 18px 8px;
}
.collect-new-row input {
  min-width: 0;
  height: 34px;
  padding: 0 11px;
  border: 1px solid rgba(255,255,255,.1);
  border-radius: 12px;
  color: rgba(255,255,255,.84);
  background: rgba(0,0,0,.20);
  outline: none;
}
.collect-new-row button,
.collect-list button {
  border: 1px solid rgba(0,245,212,.2);
  border-radius: 12px;
  color: rgba(234,255,251,.9);
  background: rgba(0,245,212,.075);
  cursor: pointer;
}
.collect-new-row button {
  padding: 0 12px;
  font-size: 12px;
  font-weight: 760;
}
.collect-list {
  display: grid;
  gap: 8px;
  max-height: 280px;
  overflow: auto;
  padding: 10px 18px 18px;
}
.collect-list button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 40px;
  padding: 0 12px;
  text-align: left;
}
.collect-list button span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.collect-list button small {
  color: rgba(244,210,138,.72);
}
.collect-empty {
  padding: 14px;
  border: 1px dashed rgba(255,255,255,.12);
  border-radius: var(--bp-radius-md);
  color: rgba(255,255,255,.42);
  text-align: center;
  font-size: 12px;
}
.gesture-hud {
  position: fixed;
  left: 50%;
  bottom: 116px;
  z-index: 31;
  display: grid;
  gap: 4px;
  width: min(440px, calc(100vw - 44px));
  padding: 12px 16px;
  border: 1px solid rgba(255,255,255,.10);
  border-radius: 16px;
  color: rgba(255,255,255,.78);
  background: rgba(10,10,16,.42);
  box-shadow: 0 18px 60px rgba(0,0,0,.4);
  backdrop-filter: blur(28px) saturate(1.4);
  pointer-events: none;
  opacity: 0;
  transform: translate(-50%, 8px);
  transition: all .2s;
}
.gesture-hud.show {
  opacity: 1;
  transform: translate(-50%, 0);
}
.gesture-hud b {
  color: var(--app-mineradio-champagne, #f4d28a);
  font-size: 11px;
  letter-spacing: .16em;
}
.gesture-hud span {
  font-size: 12px;
  line-height: 1.45;
}
.visual-guide-list {
  display: grid;
  gap: 10px;
  padding: 16px;
}
.visual-guide-list.staged {
  padding-bottom: 8px;
}
.visual-guide-item {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  gap: 12px;
  padding: 12px;
  border: 1px solid rgba(255,255,255,.08);
  border-radius: var(--bp-radius-md);
  background: rgba(255,255,255,.04);
}
.visual-guide-item b {
  color: rgba(0,245,212,.82);
  font-size: 12px;
  font-weight: 900;
}
.visual-guide-item strong,
.visual-guide-item small {
  display: block;
}
.visual-guide-item strong {
  margin-bottom: 4px;
  font-size: 13px;
}
.visual-guide-item small {
  color: var(--music-stage-muted);
  font-size: 12px;
  line-height: 1.45;
}
.visual-guide-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 0 16px 16px;
}
.visual-guide-actions button {
  height: 30px;
  padding: 0 12px;
  border: 1px solid rgba(255,255,255,.10);
  border-radius: 999px;
  color: rgba(255,255,255,.68);
  background: rgba(255,255,255,.045);
  font-size: 11px;
  font-weight: 780;
  cursor: pointer;
}
.visual-guide-actions button:not(:disabled):hover {
  color: #fff;
  border-color: rgba(0,245,212,.30);
  background: rgba(0,245,212,.085);
}
.visual-guide-actions button:disabled {
  opacity: .38;
  cursor: default;
}
.music-fx-seg {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 6px;
  margin: 8px 0;
  padding: 4px;
  border: 1px solid rgba(255,255,255,.075);
  border-radius: var(--bp-radius-md);
  background: rgba(255,255,255,.035);
}
.music-fx-seg button {
  height: 30px;
  border: 0;
  border-radius: 10px;
  color: var(--music-stage-muted);
  background: transparent;
  font-size: 11px;
  font-weight: 760;
  cursor: pointer;
  transition: color .18s, background .18s, box-shadow .18s;
}
.music-fx-seg button:hover,
.music-fx-seg button.on {
  color: var(--music-stage-text);
  background: rgba(0,245,212,.10);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.12);
}
.music-fx-stepper {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) 34px 58px;
  align-items: center;
  gap: 6px;
  margin: 8px 0 10px;
  padding: 4px;
  border: 1px solid rgba(255,255,255,.075);
  border-radius: var(--bp-radius-md);
  background: rgba(255,255,255,.035);
}
.music-fx-stepper span {
  min-width: 0;
  color: var(--music-stage-text);
  font-size: 12px;
  font-weight: 720;
  text-align: center;
}
.music-fx-stepper b {
  color: #00f5d4;
  font-variant-numeric: tabular-nums;
}
.music-fx-stepper button {
  height: 30px;
  border: 0;
  border-radius: 10px;
  color: var(--music-stage-muted);
  background: transparent;
  font-size: 11px;
  font-weight: 780;
  cursor: pointer;
  transition: color .18s, background .18s, box-shadow .18s;
}
.music-fx-stepper button:hover {
  color: var(--music-stage-text);
  background: rgba(0,245,212,.10);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.12);
}
.music-fx-slider {
  display: block;
  padding: 10px 0;
  border-top: 1px solid rgba(255,255,255,.075);
}
.music-fx-slider span {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  color: var(--music-stage-text);
  font-size: 13px;
  font-weight: 680;
}
.music-fx-slider b {
  color: var(--music-stage-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.music-fx-slider input {
  width: 100%;
  accent-color: #00f5d4;
}
@media (max-height: 760px) {
  .music-fx-panel {
    top: 56px;
    bottom: 116px;
    width: min(410px, calc(100vw - 48px));
    padding: 14px;
  }
}
@media (max-height: 520px) {
  .mineradio-titlebar {
    height: 30px;
  }
  .music-fx-panel {
    top: 34px;
    bottom: 64px;
    right: -360px;
    width: min(340px, calc(100vw - 36px));
    padding: 12px;
  }
  .music-fx-panel.show {
    right: 12px;
  }
  .music-beat-chip {
    top: 34px;
    right: 12px;
    min-width: 76px;
    padding: 7px 10px;
  }
}
@media (max-width: 980px) {
  .music-fx-panel {
    left: 18px;
    right: 18px;
    width: auto;
    top: 62px;
    bottom: 132px;
  }
  .music-fx-panel.show {
    right: 18px;
  }
}
.mineradio-titlebar {
  position: absolute;
  z-index: 20;
  top: 0;
  left: 0;
  right: 0;
  height: 42px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 16px;
}
.win-dot {
  width: 13px;
  height: 13px;
  border: 0;
  border-radius: 50%;
  cursor: pointer;
}
.win-dot.close { background: #ff5f57; }
.win-dot.min { background: #febc2e; }
.win-dot.max { background: #28c840; }
</style>

<style scoped>.mineradio-player{container-type:inline-size;container-name:music-player}.mineradio-player.controls-hidden :deep(.mineradio-fx-fab){opacity:0;pointer-events:none}</style>

<style scoped>.mineradio-library-fab{position:absolute;left:22px;bottom:132px;z-index:18;border:1px solid #ffffff30;border-radius:24px;background:#14171b9c;backdrop-filter:blur(20px);color:#d5dde7;font-size:11px;padding:12px 16px;cursor:pointer}</style>

<style scoped>.hotkey-save-error{color:#ffb8ad;font-size:12px}.hotkey-capture-hint{color:var(--music-stage-muted);font-size:11px;margin:8px 0 12px}</style>

<style scoped>
.original-hotkey-dialog.hotkey-modal{width:min(760px,calc(100vw - 36px));max-height:min(720px,calc(100vh - 44px));box-sizing:border-box;overflow:auto;padding:18px;border-radius:var(--bp-radius-lg);border:1px solid #ffffff1f;background:linear-gradient(180deg,rgba(14,15,20,.96),rgba(5,6,8,.96));box-shadow:0 32px 110px #0009,inset 0 1px 0 #ffffff14;color:#fff}
.original-hotkey-dialog .hotkey-modal-head{align-items:flex-start;gap:16px;padding:0 0 14px;letter-spacing:normal}.original-hotkey-dialog .hotkey-modal-head strong{font-size:16px;font-weight:800;letter-spacing:.04em}.original-hotkey-dialog .hotkey-modal-head p{margin:5px 0 0;font-size:11.5px;line-height:1.5;font-weight:400;color:#ffffff7a}.original-hotkey-dialog .hotkey-modal-head>button{flex:none;width:30px;height:30px;border-radius:10px;font-size:18px}
.original-hotkey-dialog .hotkey-toolbar{justify-content:space-between;gap:12px;margin:14px 0}.hotkey-tabs{display:flex;gap:8px;flex:none}.hotkey-tabs button,.hotkey-global-state button{height:30px;border-radius:10px;border:1px solid #ffffff1a;background:#ffffff04;color:#ffffff8c;padding:0 12px;font-family:inherit;font-size:11.5px;font-weight:700;line-height:1;cursor:pointer}.hotkey-tabs button[aria-selected=true]{color:#fff;background:#ffffff1a;border-color:#ffffff40;box-shadow:inset 0 0 1px #fff5}.original-hotkey-dialog .hotkey-toolbar>span{font-size:10.5px;color:#ffffff70}.hotkey-global-state{display:flex;align-items:center;gap:12px;font-size:11px;color:#ffffff8c;margin:10px 0}.hotkey-global-state button[aria-pressed=true]{border-color:#ffffff50;color:#fff}
.original-hotkey-dialog .hotkey-list{display:block;padding:0}.hotkey-group h3{font-size:11.5px;font-weight:800;letter-spacing:.02em;margin:14px 0 7px;color:#ffffffa6}.original-hotkey-dialog .hotkey-row{display:grid;grid-template-columns:minmax(112px,1fr) 180px 86px minmax(126px,1.15fr);gap:9px;align-items:center;min-height:46px;box-sizing:border-box;margin:6px 0;padding:9px;border-radius:12px;border:1px solid #ffffff11;background:#ffffff07}.original-hotkey-dialog .hotkey-name{min-width:0;font-size:12.5px;font-weight:760;color:#ffffffe0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.original-hotkey-dialog .hotkey-capture,.original-hotkey-dialog .hotkey-reset{display:block;min-height:0;height:30px;min-width:0;border-radius:var(--bp-radius-sm);padding:0 10px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-family:inherit;font-size:11.5px;font-weight:760;cursor:pointer}.original-hotkey-dialog .hotkey-capture{border:1px solid #ffffff1c;background:#0004;color:#fff}.original-hotkey-dialog .hotkey-capture[aria-pressed=true],.original-hotkey-dialog .hotkey-capture:hover{border-color:#ffffff6b;background:#ffffff1a}.original-hotkey-dialog .hotkey-reset{border:1px solid #ffffff14;background:#ffffff09;color:#ffffff8c;font-size:11px}.original-hotkey-dialog .hotkey-status{font-size:11px;min-width:0;color:#ffffff75;white-space:normal;line-height:1.5}.original-hotkey-dialog .hotkey-status.ok{color:#7ee2a8c7}.original-hotkey-dialog .hotkey-status.conflict{color:#ffce70db}.original-hotkey-dialog button:focus-visible{outline:2px solid #b7d7e9;outline-offset:2px}.original-hotkey-dialog button:disabled{opacity:.4;cursor:default}
@media(max-width:760px){.original-hotkey-dialog .hotkey-row{grid-template-columns:minmax(80px,1fr) minmax(110px,1fr) 60px}.original-hotkey-dialog .hotkey-status{grid-column:2 / -1}.original-hotkey-dialog .hotkey-toolbar{align-items:flex-start;flex-direction:column}}
</style>
