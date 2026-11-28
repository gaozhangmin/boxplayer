<script setup lang="ts">
import '@/features/music/mineradio/fonts.css'
import {LyricFontLoader} from '@/features/music/mineradio/LyricFontLoader'
import {personalVisualsEnabled} from '@/features/music/mineradio/personalVisuals'
import {PresetCamera} from '@/features/music/mineradio/PresetCamera'
import {SceneOrbit,sceneWheelPixels} from '@/features/music/mineradio/SceneOrbit'
import {lyricBackdropCoverStrength} from '@/features/music/mineradio/lyric-rows-upstream'
import {SceneTrackTitle,stabilizeSceneOverlay} from '@/features/music/mineradio/SceneOverlay'
import {blocksMusicSceneInput} from '@/features/music/mineradio/sceneInput'
import {syncVisualTint} from '@/features/music/mineradio/visualTint'
import type {createSonicTopography} from '@/features/music/mineradio/sonic-upstream'
import {nativeFetch as fetch} from '@/features/media/nativeHttp'
import { nextTick, computed, onBeforeUnmount, onMounted, ref, watch, shallowRef } from 'vue'
import { FileText, Music2 } from 'lucide-vue-next'
import * as THREE from 'three'
import {normalizeBuiltinLyricFont} from '@/features/music/mineradio/lyric-display-upstream'
import {createLyricFontRuntime} from '@/features/music/mineradio/customLyricFonts'
import {useCustomLyricFonts} from '@/features/music/mineradio/useCustomLyricFonts'
import { type RealtimeBeatState } from '../../utils/radio'
import {OriginalRealtimeBeatEngine} from '@/features/music/mineradio/OriginalRealtimeBeatEngine'
import type {VisualAudioFrame} from '@/features/music/mineradio/audio-visual-upstream'
import type {ScheduledBeatInput} from '@/features/music/mineradio/cover-upstream'
import {createLyricLayout} from '@/features/music/mineradio/lyric-layout-upstream'
import {createLyricStarRiver} from '@/features/music/mineradio/lyric-river-upstream'
import {lyricColor} from '@/features/music/mineradio/lyricMaterial'
import {createLyricGlowRuntime} from '@/features/music/mineradio/lyric-glow-upstream'
import { CinemaCamera } from '../../utils/radio/CinemaCamera'
import { extractCoverPalette } from '../../utils/radio/CoverColorExtractor'
import { ShelfManager, type ShelfCard } from '../../utils/radio/ShelfManager'
import { FreeCamera } from '../../utils/radio/FreeCamera'
import { StageLyricRows } from '@/features/music/mineradio/StageLyricRows'
import { normalizeMusicFxConfig, type MusicFxConfig } from '../../utils/radio/FxConfig'
import { createBeatCamera, createShelfFocus, createCoverTransition, createCoverGeometry, createCoverUniforms, createCoverDotTexture, coverVertexShader, coverFragmentShader, coverBloomVertexShader, coverBloomFragmentShader, createSkullLayer, skullAssetPath } from '@/features/music/mineradio/cover-upstream'
import { getParticleDensityScale, getRenderPixelRatio } from '../../utils/radio/RenderPerformanceManager'
import type { LyricLine } from '../../utils/musicMetadata'
import { getPlayingAudioAnalyser } from '../../module/audioplayer'
import {NativeSpectrumReader} from '@/features/music/mineradio/NativeSpectrum'
import { t as tt } from '../../i18n'

type OfflineBeatMap = {
  mode: 'mr' | 'dj'
  bpm: number
  peaks: number
  peakTimes: number[]
  beats?: OfflineBeatEvent[]
  pulseBeats?: OfflineBeatEvent[]
  kicks?: OfflineBeatEvent[]
  tempoSource?: string
  partialUntilSec?: number
  cameraBeats?: OfflineBeatEvent[]
  duration: number
  updatedAt: number
}

type OfflineBeatEvent = {
  time: number
  strength?: number
  confidence?: number
  impact?: number
  combo?: 'downbeat' | 'push' | 'drop' | 'rebound' | 'accent'
  low?: number
  body?: number
  snap?: number
  mass?: number
  sharpness?: number
  pulse?: boolean
  camera?: boolean
  primary?: boolean
  index?: number
}

const props = defineProps<{
  coverUrl: string
  title: string
  artist: string
  active?: boolean
  playing: boolean
  showLyrics: boolean
  hasLyrics: boolean
  metaLoad: boolean
  lyricLines: LyricLine[]
  activeLine: number
  currentTime: number
  lyricDebugText: string
  lyricDebugTitle: string
  audioEl?: HTMLAudioElement | null
  audioSessionId?: string
  beatMap?: OfflineBeatMap | null
  queueFocus?: boolean
  visualFx?: Partial<MusicFxConfig>
  shelfCards?: ShelfCard[]
  onShelfBoundaryScroll?: (direction: -1 | 1) => boolean
}>()


const beatEngine = new OriginalRealtimeBeatEngine()
const lyricGlowRuntime=createLyricGlowRuntime()
const emptySpectrum = new Uint8Array(0)
const cinemaCam = new CinemaCamera()
const mappedBeatCamera=createBeatCamera()
const cameraBeatMap=computed(()=>{
  const map=props.beatMap
  if(!map)return null
  const events=map.cameraBeats?.length?map.cameraBeats:map.beats?.length?map.beats:map.kicks?.length?map.kicks:map.pulseBeats?.length?map.pulseBeats:map.peakTimes||[]
  return {...map,cameraBeats:events.filter(event=>typeof event==='number'||event.camera!==false)}
})
const stageLyrics = new StageLyricRows()
stageLyrics.group.name='lyric-rows-root'
const lyricLayout=createLyricLayout(THREE,stageLyrics.group)
const lyricRiverRoot=new THREE.Group()
lyricRiverRoot.name='lyric-star-river-root'
let lyricRiver:ReturnType<typeof createLyricStarRiver>|null=null
const trackTitle = new SceneTrackTitle()
trackTitle.group.name='track-title-root'
const titleLayout=createLyricLayout(THREE,trackTitle.group)
const fontRevision=ref(0)
useCustomLyricFonts(()=>{fontRevision.value++})
const lyricFontLoader=new LyricFontLoader(document.fonts,()=>{fontRevision.value++})
const shelfLayoutCamera = new THREE.PerspectiveCamera(58,1,.1,90)
const graphicsAvailable = ref(false)
let contextLost = false
// Frame diagnostics are useful to the Vite test/dev loop, but are not player UI.
// Keep the explicit flag for those callers and prevent it leaking into a packaged
// Tauri build even when a shell happens to export the same environment variable.
const visualAuditEnabled=import.meta.env.DEV&&import.meta.env.VITE_MINERADIO_VISUAL_AUDIT==='1'
const visualAudit=ref('waiting')
let framePhase='init'
function recordVisualAudit(status:string,error?:unknown){
  if(!visualAuditEnabled)return
  const name=error instanceof Error&&/^(Error|TypeError|ReferenceError|RangeError|SecurityError|InvalidStateError)$/.test(error.name)?error.name:'unknown'
  const positions=error instanceof Error?[...String(error.stack||'').matchAll(/([A-Za-z0-9_-]+\.js):(\d+):(\d+)/g)].slice(0,2).map(match=>`${match[1]}:${match[2]}:${match[3]}`):[]
  visualAudit.value=JSON.stringify({status,phase:framePhase,...(error?{error:name,positions}:{})})
}
let lastFrameTime = 0
let stageElapsed = 0
let coverTransition = createCoverTransition(THREE)
let previousVisualPreset: number | null = null
let coverTransitionFrame = {scatter:0,point:1,burst:0,rippleCount:0}
const freeCam = new FreeCamera()
const sceneOrbit=new SceneOrbit()
const presetCamera=new PresetCamera()
const shelfFocusCamera=createShelfFocus(THREE)
let shelfFocusWanted:import('@/features/music/mineradio/cover-upstream').ShelfFocusType=null
const orbitDragging=ref(false),freeCameraActive=ref(false)
let freeZoomBaseline=58
const shelfMgr = new ShelfManager()
shelfMgr.onCardClick = (card) => emit('shelf-card-click', card)
shelfMgr.onTrackClick = (track) => emit('shelf-track-click', track)
shelfMgr.onTrackNext = (track) => emit('shelf-track-next', track)
shelfMgr.onTrackCollect = (track) => emit('shelf-track-collect', track)
shelfMgr.onBoundaryScroll = (direction) => props.onShelfBoundaryScroll?.(direction) || false
let beatState: RealtimeBeatState = { pulse: 0, rawOnset: 0, bass: 0, body: 0, snap: 0, hitCount: 0, msSinceLastHit: 9999, justHit: false, hitStrength: 0, cam: { thetaKick: 0, phiKick: 0, radiusKick: 0, rollKick: 0 } }

const emit = defineEmits<{
  (e: 'stage-frame', canvas: HTMLCanvasElement | null): void
  (e: 'view-zoom', percent: number): void
  (e: 'seek-lyric', time: number): void
  (e: 'shelf-card-click', card: ShelfCard): void
  (e: 'shelf-track-click', track: any): void
  (e: 'shelf-track-next', track: any): void
  (e: 'shelf-track-collect', track: any): void
}>()

const canvasRef = shallowRef<HTMLCanvasElement | null>(null)
const lyricRef = shallowRef<HTMLElement | null>(null)
const shelfContentVisible = ref(false)
const shelfCueVisible = ref(false)
let raf = 0
let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let coverParticles: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null
let bloomParticles: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null
let backCoverParticles: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null
let edgeParticles: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null
let particleField: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null = null
let dustField: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null = null
let glowField: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null = null
let nearField: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null = null
let skullField: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null
let sonicRuntime: ReturnType<typeof createSonicTopography> | null = null
const sonicPalette:{coverPalette:ReturnType<typeof extractCoverPalette>}={coverPalette:null}
let sonicPointerDown:{x:number;y:number;at:number}|null=null
let sonicLoading=false
let sonicLoadFailed=false
let sonicLoadToken=0
const sonicCameraPosition=new THREE.Vector3()
async function ensureSonicRuntime(){
  if(!personalVisualsEnabled||sonicRuntime||sonicLoading||sonicLoadFailed)return
  sonicLoading=true
  const token=++sonicLoadToken
  try {
    const {createSonicTopography}=await import('@/features/music/mineradio/sonic-upstream')
    if(token!==sonicLoadToken||!scene)return
    sonicRuntime=createSonicTopography(THREE,sonicPalette)
  }catch(error){sonicLoadFailed=true;console.warn('[MusicVisual] Sonic unavailable',error)}
  finally{if(token===sonicLoadToken)sonicLoading=false}
}
let skullRuntime: ReturnType<typeof createSkullLayer> | null = null
let skullUniforms: Record<string, THREE.IUniform> | null = null
let skullContainer: THREE.Group | null = null
let skullLoading = false
let skullAssetFailed = false
let coverTexture: THREE.Texture | null = null
let previousCoverTexture: THREE.Texture | null = null
let neutralTexture: THREE.DataTexture | null = null
let hasCoverTexture = false
let coverTransitionStart = 0
let resizeObserver: ResizeObserver | null = null
let analyser: AnalyserNode | null = null
let frequencyData: Uint8Array<ArrayBuffer> | null = null
let timeDomainData:Uint8Array<ArrayBuffer>|null=null
const nativeSpectrumReader = new NativeSpectrumReader(()=>window.WebMusicAudioSpectrum?.()??Promise.resolve(null))
let nativeSpectrum:ReturnType<NativeSpectrumReader['read']> = null
let reducedMotion = false
let stageViewportWidth=0
let lastParticleWidth = 0
let lastParticleHeight = 0
let smoothedEnergy = 0
let lastEnergy = 0
let beatPulse = 0
let visualAudio:VisualAudioFrame|null=null

let coverLoadToken = 0
let lastScrolledLyric = -1
const selectedLyric = ref(-1)
const lyricBrowseIndex = ref<number | null>(null)
let lyricWheelDelta = 0
let lyricBrowseUntil = 0
let lyricBrowseTimer = 0
let lyricSelectionTimer = 0
function browseLyrics() {
  lyricBrowseUntil = Date.now() + 6000
  window.clearTimeout(lyricBrowseTimer)
  lyricBrowseTimer = window.setTimeout(() => { lyricBrowseIndex.value = null; lyricWheelDelta = 0; scrollActiveLine(true) }, 6100)
}
function selectLyric(index: number, time: number) {
  selectedLyric.value = index
  window.clearTimeout(lyricSelectionTimer)
  lyricSelectionTimer = window.setTimeout(() => { selectedLyric.value = -1 }, 1500)
  browseLyrics()
  emit('seek-lyric', time)
}
let shelfDetailLyricMix = 0
let dotTexture: THREE.CanvasTexture | null = null
let skullAssetLoaded = false
const pointer = new THREE.Vector2(0, 0)
const pointerTarget = new THREE.Vector2(0, 0)
const shelfRaycaster = new THREE.Raycaster()
const coverScaleTarget = new THREE.Vector3(1, 1, 1)
const cameraLookTarget = new THREE.Vector3(0, 0, 0)
let dragActive = false

const stageStyle = computed(() => {
  const image = props.coverUrl
  return {
    backgroundColor: fx.value.backgroundColor,
    ...(image ? { backgroundImage: `url(${image})` } : {})
  }
})
const fx = computed(() => normalizeMusicFxConfig(props.visualFx))
const canvasPresentation = computed(() => graphicsAvailable.value && fx.value.playerInterface !== 'fresh')

const lyricStageStyle = computed(() => {
  const visual = fx.value
  void fontRevision.value
  const font=createLyricFontRuntime(visual.lyricFont,visual.lyricWeight)
  return {
    '--music-lyric-size': `${visual.lyricSize}`,
    '--music-lyric-line-height': `${visual.lyricLineHeight}`,
    '--music-lyric-letter-spacing': `${visual.lyricLetterSpacing}em`,
    '--music-lyric-weight': `${font.weight()}`,
    '--music-lyric-font': font.stack(),
    '--music-lyric-idle': visual.lyricPrimaryColor,
    '--music-lyric-active': visual.lyricActiveColor,
    '--music-lyric-glow': visual.lyricGlowColor
  }
})

const stageBgFilter = computed(() => `blur(120px) brightness(${Math.max(0.12, 0.78 - fx.value.bgFade * 0.52).toFixed(2)}) saturate(${(1.2 + fx.value.colorTension * 0.32).toFixed(2)})`)

function syncStageLyricConfig() {
  const visual = fx.value
  stageLyrics.presentation = visual
  stageLyrics.config.fontSize = 42
  const font=createLyricFontRuntime(visual.lyricFont,visual.lyricWeight)
  const sample=[props.title,props.artist,...props.lyricLines.slice(Math.max(0,props.activeLine-5),props.activeLine+6).flatMap(line=>[line.text,line.translation||''])].join(' ')
  lyricFontLoader.request(`${font.weight()} 128px ${font.stack()}`,sample)
  stageLyrics.config.fontRevision = fontRevision.value
  stageLyrics.config.fontKey = normalizeBuiltinLyricFont(visual.lyricFont)
  stageLyrics.config.fontFamily = font.stack()
  stageLyrics.config.fontWeight = String(font.weight())
  stageLyrics.config.primaryColor = visual.lyricPrimaryColor
  stageLyrics.config.highlightColor = visual.lyricActiveColor
  stageLyrics.config.glowColor = visual.lyricGlowColor
  stageLyrics.config.sparkColor = visual.lyricActiveColor
  stageLyrics.config.lineHeightFactor = visual.lyricLineHeight
  stageLyrics.config.letterSpacing = visual.lyricLetterSpacing
  stageLyrics.config.glowStrength = visual.lyricGlowEnabled ? Math.max(0.02, visual.lyricGlowStrength) : 0
  stageLyrics.config.beatGlowEnabled = visual.lyricGlowEnabled && visual.beatGlowEnabled
  stageLyrics.config.verticalFloat = visual.lyricVerticalFloat
  stageLyrics.config.singleLine = visual.lyricDisplayMode==='single'&&visual.lyricTranslationMode==='off'
  stageLyrics.config.glowParticles = visual.lyricGlowEnabled && visual.lyricGlowParticlesEnabled && visual.renderQuality !== 'release'
}

function createDotTexture() { return createCoverDotTexture(THREE, document) }

function createParticleField(width: number, height: number, density: number, spread: { x: number; y: number; z: number }, color: number, size: number, opacity: number) {
  const densityScale = fx.value.performanceManagerEnabled ? getParticleDensityScale(fx.value.renderQuality, fx.value.liveBackgroundKeep ? false : document.hidden) : 1
  const count = Math.max(160, Math.floor((width * height) / (density * densityScale)))
  const positions = new Float32Array(count * 3)
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = (Math.random() - 0.5) * spread.x
    positions[i * 3 + 1] = (Math.random() - 0.5) * spread.y
    positions[i * 3 + 2] = -2 - Math.random() * spread.z
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  const material = new THREE.PointsMaterial({
    color,
    size,
    sizeAttenuation: true,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  })
  return new THREE.Points(geometry, material)
}

function ensureCoverTextures() {
  if (!dotTexture) dotTexture = createDotTexture()
  if (!neutralTexture) { neutralTexture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); neutralTexture.needsUpdate = true }
}
function makeCoverUniforms() {
  ensureCoverTextures()
  return createCoverUniforms(THREE, {coverTex:coverTexture || neutralTexture!,prevCoverTex:previousCoverTexture || coverTexture || neutralTexture!,coverEdgeTex:neutralTexture!,rippleTex:coverTransition.texture,dotTexture:dotTexture!}, Math.min(window.devicePixelRatio || 1, 2))
}
function createCoverMaterial(bloom = false) {
  const uniforms = makeCoverUniforms()
  uniforms.uHasCover.value = hasCoverTexture ? 1 : 0
  uniforms.uAlpha.value = .98
  return new THREE.ShaderMaterial({uniforms,vertexShader:bloom?coverBloomVertexShader:coverVertexShader,fragmentShader:bloom?coverBloomFragmentShader:coverFragmentShader,transparent:true,depthWrite:false,depthTest:!bloom,blending:bloom?THREE.AdditiveBlending:THREE.NormalBlending})
}

function disposeCoverParticles() {
  if (coverParticles) {
    scene?.remove(coverParticles)
    coverParticles.geometry.dispose()
    coverParticles.material.dispose()
    coverParticles = null
  }
  if (bloomParticles) {
    scene?.remove(bloomParticles)
    bloomParticles.geometry.dispose()
    bloomParticles.material.dispose()
    bloomParticles = null
  }
  if (backCoverParticles) {
    scene?.remove(backCoverParticles)
    backCoverParticles.geometry.dispose()
    backCoverParticles.material.dispose()
    backCoverParticles = null
  }
  if (edgeParticles) {
    scene?.remove(edgeParticles)
    edgeParticles.geometry.dispose()
    edgeParticles.material.dispose()
    edgeParticles = null
  }
}

function installCoverParticles(coverCanvas: HTMLCanvasElement | null) {
  if (!scene) return
  const geometry = createCoverGeometry(THREE, 118 * (reducedMotion ? .75 : fx.value.coverResolution))
  disposeCoverParticles()
  previousCoverTexture?.dispose()
  previousCoverTexture = coverTexture
  coverTexture = coverCanvas ? new THREE.CanvasTexture(coverCanvas) : null
  hasCoverTexture = !!coverCanvas
  sonicPalette.coverPalette=coverCanvas?extractCoverPalette(coverCanvas):null
  coverTransitionStart = Date.now() * .001
  if (coverTexture) { coverTexture.minFilter = THREE.LinearFilter; coverTexture.magFilter = THREE.LinearFilter }
  backCoverParticles = new THREE.Points(geometry.clone(), createCoverMaterial(false))
  bloomParticles = new THREE.Points(geometry.clone(), createCoverMaterial(true))
  edgeParticles = new THREE.Points(geometry.clone(), createCoverMaterial(true))
  coverParticles = new THREE.Points(geometry, createCoverMaterial(false))
  backCoverParticles.frustumCulled = false
  bloomParticles.frustumCulled = false
  edgeParticles.frustumCulled = false
  coverParticles.frustumCulled = false
  backCoverParticles.renderOrder = 0
  bloomParticles.renderOrder = 1
  coverParticles.renderOrder = 2
  edgeParticles.renderOrder = 3
  backCoverParticles.visible = false
  edgeParticles.visible = false
  scene.add(backCoverParticles, bloomParticles, coverParticles, edgeParticles)
}

function drawImageToCoverCanvas(img: HTMLImageElement) {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.clearRect(0, 0, size, size)
  const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height)
  const sx = Math.max(0, ((img.naturalWidth || img.width) - side) / 2)
  const sy = Math.max(0, ((img.naturalHeight || img.height) - side) / 2)
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)
  return canvas
}

function loadCoverParticleSource(url: string) {
  const token = ++coverLoadToken
  if (!url) {
    installCoverParticles(null)
    return
  }
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.decoding = 'async'
  img.onload = () => {
    if (token !== coverLoadToken) return
    installCoverParticles(drawImageToCoverCanvas(img))
  }
  img.onerror = () => {
    if (token !== coverLoadToken) return
    installCoverParticles(null)
  }
  img.src = url
}

function disposeParticle(field: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null) {
  if (!field) return
  scene?.remove(field)
  field.geometry.dispose()
  field.material.dispose()
}

function rebuildParticles(width: number, height: number) {
  disposeParticle(particleField)
  disposeParticle(dustField)
  disposeParticle(glowField)
  disposeParticle(nearField)
  particleField = createParticleField(width, height, 760, { x: 48, y: 30, z: 32 }, 0x8ff5ea, 0.20, props.playing ? 0.98 : 0.78)
  dustField = createParticleField(width, height, 1250, { x: 70, y: 42, z: 58 }, 0xb8c9dc, 0.105, props.playing ? 0.74 : 0.48)
  glowField = createParticleField(width, height, 5400, { x: 34, y: 22, z: 24 }, 0xf4d28a, 0.34, props.playing ? 0.82 : 0.54)
  nearField = createParticleField(width, height, 2600, { x: 26, y: 18, z: 12 }, 0xffffff, 0.18, props.playing ? 0.56 : 0.34)
  lastParticleWidth = width
  lastParticleHeight = height
  scene?.add(dustField, particleField, glowField, nearField)
}

function resizeScene() {
  const canvas = canvasRef.value
  const parent = canvas?.parentElement
  if (!canvas || !parent || !renderer || !camera || !scene) return
  const dpr = fx.value.performanceManagerEnabled ? getRenderPixelRatio(fx.value.renderQuality, fx.value.liveBackgroundKeep ? false : document.hidden) : Math.min(window.devicePixelRatio || 1, 2)
  const rect = parent.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  stageViewportWidth=rect.width
  renderer.setPixelRatio(dpr)
  renderer.setSize(rect.width, rect.height, false)
  camera.aspect = rect.width / Math.max(1, rect.height)
  camera.updateProjectionMatrix()
  if (coverParticles || bloomParticles || backCoverParticles || edgeParticles) {
    for (const field of [coverParticles, bloomParticles, backCoverParticles, edgeParticles]) {
      if (field?.material.uniforms.uPixel) field.material.uniforms.uPixel.value = dpr
    }
  }
  if (!lastParticleWidth || Math.abs(rect.width - lastParticleWidth) > 96 || Math.abs(rect.height - lastParticleHeight) > 72) {
    rebuildParticles(rect.width, rect.height)
  }
}

function initScene(){
  try{createScene()}catch(error){showStageFallback();recordVisualAudit('init-error',error)}
}
function createScene() {
  const canvas = canvasRef.value
  if (!canvas) return
  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(58, 1, 0.1, 90)
  camera.position.z = 18
  framePhase='renderer-create'
  recordVisualAudit('initializing')
  try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }) }
  catch(error) { renderer = null; showStageFallback(); recordVisualAudit('init-error',error); return }
  stageLyrics.setRenderer(renderer)
  trackTitle.setRenderer(renderer)
  scene.add(shelfMgr.group)
  scene.add(stageLyrics.group)
  scene.add(trackTitle.group)
  ensureCoverTextures()
  lyricRiver=createLyricStarRiver(THREE,lyricRiverRoot,dotTexture!,(css,fallback,minimum)=>lyricColor(css||fallback,minimum))
  scene.add(lyricRiverRoot)
  freeCam.attach()
  renderer.setClearAlpha(0)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  framePhase='resize'
  resizeScene()
  framePhase='cover-load'
  loadCoverParticleSource(props.coverUrl)
  recordVisualAudit('scene-ready')
}

function skullFx(): Record<string, unknown> { const v=fx.value; return {preset:v.visualPreset,intensity:v.intensity,visualTintColor:v.visualTintColor,visualTintMode:v.visualTintMode,shelf:v.shelfMode} }
async function loadSkullPresetAsset() {
  if (!scene || skullAssetLoaded || skullLoading || skullAssetFailed) return
  skullLoading = true
  const owner = scene
  try {
    const res = await fetch(skullAssetPath)
    if (!res.ok) throw new Error('Skull asset unavailable')
    const buffer = await res.arrayBuffer()
    if (owner !== scene || !scene) return
    if (buffer.byteLength < 20 || buffer.byteLength % 20) throw new Error('Invalid skull asset')
    const points = new Float32Array(buffer)
    if (!points.every(Number.isFinite)) throw new Error('Invalid skull asset')
    skullUniforms = makeCoverUniforms()
    skullRuntime = createSkullLayer(THREE, scene, points, skullUniforms, dotTexture!, skullFx(),sonicPalette)
    skullField = skullRuntime.points
    if (!skullField) return
    skullContainer = new THREE.Group(); skullContainer.scale.setScalar(2.05)
    skullContainer.add(skullField); scene.add(skullContainer)
    skullAssetLoaded = true
  } catch { if (owner === scene) skullAssetFailed = true }
  finally { if (owner === scene) skullLoading = false }
}

function ensureAnalyser() {
  try {
    const nextAnalyser = props.playing&&!reducedMotion?getPlayingAudioAnalyser():null
    if(nextAnalyser===analyser)return
    analyser = nextAnalyser
    frequencyData = nextAnalyser?new Uint8Array(nextAnalyser.frequencyBinCount) as Uint8Array<ArrayBuffer>:null
    timeDomainData=nextAnalyser?new Uint8Array(nextAnalyser.fftSize||nextAnalyser.frequencyBinCount*2):null
    beatEngine.reset()
  } catch {
    analyser = null
    beatEngine.reset()
    frequencyData = null
    timeDomainData=null
  }
}

function scheduleMappedPulse(input:ScheduledBeatInput) {
 return mappedBeatCamera.sample({...input,playing:props.playing&&!reducedMotion,enabled:fx.value.cinemaEnabled&&!reducedMotion,shake:fx.value.cinemaShake,mode:props.beatMap?.mode||'mr',session:props.audioSessionId||props.title+'::'+props.artist,map:cameraBeatMap.value,energy:0,low:0,dragging:orbitDragging.value,focused:shelfFocusCamera.active,song:{name:props.title,artist:props.artist}})
}

function readAudioEnergy(time: number,dt:number) {
  ensureAnalyser()
  nativeSpectrum=nativeSpectrumReader.read(props.audioSessionId||'',!analyser&&props.playing&&props.active!==false&&!reducedMotion&&!document.hidden)
  let target = 0
  if (analyser && frequencyData) {
    analyser.getByteFrequencyData(frequencyData)
    let rms:number|undefined
    if(timeDomainData&&typeof analyser.getByteTimeDomainData==='function'){
      analyser.getByteTimeDomainData(timeDomainData)
      let sum=0;for(const sample of timeDomainData){const value=(sample-128)/128;sum+=value*value}
      rms=Math.sqrt(sum/Math.max(1,timeDomainData.length))
    }
    beatState = beatEngine.update(frequencyData,Math.max(1,dt*1000),props.playing,{sampleRate:analyser.context?.sampleRate||44100,fftSize:analyser.fftSize||frequencyData.length*2,rms,time:props.currentTime,mode:props.beatMap?.mode||'mr',sonicFx:fx.value,beatMap:cameraBeatMap.value,scheduleBeat:scheduleMappedPulse})
    target = beatState.bass * 0.78 + beatState.body * 0.36
  } else if(nativeSpectrum) {
    beatState=beatEngine.update(nativeSpectrum.bins,Math.max(1,dt*1000),props.playing,{...nativeSpectrum,time:nativeSpectrum.time??props.currentTime,mode:props.beatMap?.mode||'mr',sonicFx:fx.value,beatMap:cameraBeatMap.value,scheduleBeat:scheduleMappedPulse})
    target=beatState.bass*.78+beatState.body*.36
  } else {
    // An expired frame or a paused source must not keep kicking the camera.
    beatEngine.reset()
    beatState=beatEngine.update(emptySpectrum,0,false)
  }
  if(beatState.original){
    smoothedEnergy=beatEngine.energy||0
    beatPulse=beatState.pulse
    return smoothedEnergy
  }
  smoothedEnergy += (target - smoothedEnergy) * 0.16
  const rise = smoothedEnergy - lastEnergy
  if (props.playing && rise > 0.055 && smoothedEnergy > 0.18) beatPulse = Math.min(1, beatPulse + rise * 5.2 + smoothedEnergy * 0.18)
  lastEnergy = smoothedEnergy
  return smoothedEnergy
}

/** Both backends use their actual decoded audio; missing data never invents song energy. */
function readSonicAudio():Record<string,number|boolean|string> {
 if(!props.playing||reducedMotion)return {bass:0,mid:0,treble:0,beat:0,energy:0}
 return beatEngine.sonicFrame||{bass:beatState.bass,mid:beatState.body,treble:beatState.snap,beat:beatState.pulse,energy:smoothedEnergy}
}

function syncStageLyric() {
  syncStageLyricConfig()
  if (!canvasPresentation.value || !props.showLyrics || !props.hasLyrics) {
    stageLyrics.clear()
    return
  }
  stageLyrics.sync(props.lyricLines, Math.max(0,props.activeLine), props.currentTime, lyricBrowseIndex.value ?? Math.max(0,props.activeLine))
}

function syncCoverMaterial(material: THREE.ShaderMaterial, time: number, energy: number, alphaScale = 1) {
  const v = fx.value, u = material.uniforms
  u.uTime.value=time;u.uPreset.value=v.visualPreset===7?0:v.visualPreset;u.uEnergy.value=energy;u.uBass.value=beatState.bass;u.uMid.value=beatState.body;u.uTreble.value=beatState.snap
  u.uBeat.value=v.beatGlowEnabled?beatPulse:0;u.uPixel.value=Math.min(window.devicePixelRatio||1,2);u.uAlpha.value=alphaScale
  u.uIntensity.value=v.intensity;u.uPointScale.value=coverTransitionFrame.point;u.uScatter.value=coverTransitionFrame.scatter;u.uBurstAmt.value=coverTransitionFrame.burst;u.uRippleCount.value=coverTransitionFrame.rippleCount;u.uTwist.value=v.twist;u.uDepth.value=v.depth
  u.uSpeed.value=v.speed;u.uColorBoost.value=v.colorTension;u.uCoverRes.value=v.coverResolution;u.uBgFade.value=v.bgFade;u.uBloomStrength.value=v.bloomEnabled?v.bloom:0
  syncVisualTint(u,v);u.uEdgeEnabled.value=v.edgeHighlightEnabled?1:0
  u.uMouseXY.value.copy(pointer).multiplyScalar(2.4);u.uMouseActive.value=dragActive?1:0
  u.uColorMixT.value=previousCoverTexture?Math.min(1,(Date.now()*.001-coverTransitionStart)/.6):1
  u.uVinylSpin.value=visualAudio?.vinylSpin??time*.18;u.uBackdropAdapt.value=lyricBackdropCoverStrength(v)
}

function updateCoverParticles(time: number, energy: number) {
  if (!coverParticles || !bloomParticles) return
  // Standard lyrics own the centre of the stage, including the empty state.
  coverParticles.visible = !props.showLyrics && !fx.value.skullPresetEnabled && !(personalVisualsEnabled && fx.value.visualPreset===7 && !sonicLoadFailed)
  bloomParticles.visible = !props.showLyrics && !fx.value.skullPresetEnabled && !(personalVisualsEnabled && fx.value.visualPreset===7 && !sonicLoadFailed) && fx.value.bloomEnabled
  if (backCoverParticles) backCoverParticles.visible = !props.showLyrics && !fx.value.skullPresetEnabled && !(personalVisualsEnabled && fx.value.visualPreset===7 && !sonicLoadFailed) && fx.value.backCoverEnabled
  if (edgeParticles) edgeParticles.visible = !props.showLyrics && !fx.value.skullPresetEnabled && !(personalVisualsEnabled && fx.value.visualPreset===7 && !sonicLoadFailed) && fx.value.edgeHighlightEnabled
  if (props.showLyrics || fx.value.skullPresetEnabled || (personalVisualsEnabled && fx.value.visualPreset===7 && !sonicLoadFailed)) return
  const idle = props.playing ? 1 : 0.58
  const wobbleX = Math.sin(time * 0.23) * 0.035
  const wobbleY = Math.cos(time * 0.19) * 0.045
  const visual = fx.value
  const targetScale = 2.05 * (1 + energy * 0.018 * visual.intensity + beatPulse * 0.035 * visual.intensity)
  const shelfAvoidX = visual.shelfMode === 'side' ? -5.70 * shelfDetailLyricMix : 0

  for (const field of [coverParticles, bloomParticles]) {
    field.position.x += (shelfAvoidX - field.position.x) * 0.10
    field.rotation.x = pointer.y * 0.08 + wobbleX
    field.rotation.y = pointer.x * 0.10 + wobbleY
    field.rotation.z = Math.sin(time * 0.11) * 0.018
    coverScaleTarget.set(targetScale, targetScale, targetScale)
    field.scale.lerp(coverScaleTarget, 0.08)
  }
  syncCoverMaterial(coverParticles.material, time, energy, 0.76 + idle * 0.22 + energy * 0.10)
  syncCoverMaterial(bloomParticles.material, time, energy, .98)
  if (backCoverParticles) {
    backCoverParticles.visible = visual.backCoverEnabled
    backCoverParticles.rotation.x = -coverParticles.rotation.x * 0.82
    backCoverParticles.rotation.y = coverParticles.rotation.y + Math.PI
    backCoverParticles.rotation.z = -coverParticles.rotation.z * 0.65
    backCoverParticles.position.set(coverParticles.position.x, 0, -1.1 - energy * 0.28)
    backCoverParticles.scale.setScalar(2.05 * (1.08 + energy * 0.04 + beatPulse * 0.04))
    syncCoverMaterial(backCoverParticles.material, time * 0.84, energy, visual.backCoverEnabled ? 0.18 + visual.backgroundOpacity * 0.20 : 0)
  }
  if (edgeParticles) {
    edgeParticles.visible = visual.edgeHighlightEnabled
    edgeParticles.rotation.copy(coverParticles.rotation)
    edgeParticles.position.set(coverParticles.position.x, 0, 0.06)
    edgeParticles.scale.setScalar(2.05 * (1.018 + beatPulse * 0.012))
    syncCoverMaterial(edgeParticles.material, time, energy, visual.edgeHighlightEnabled ? (0.18 + beatPulse * 0.32) * visual.bloom : 0)
    edgeParticles.material.uniforms.uPointScale.value = visual.point * 3.35
    edgeParticles.material.uniforms.uTintColor.value.set(visual.uiAccentColor)
  }
}

function showStageFallback() {
  graphicsAvailable.value=false
  if(raf)cancelAnimationFrame(raf)
  raf=0
  emit('stage-frame',null)
}
function resizeStage(){
  try{framePhase='resize';resizeScene();return true}
  catch(error){showStageFallback();recordVisualAudit('resize-error',error);return false}
}
function drawAfterResize(){if(resizeStage())draw()}
function handleContextLost(event:Event){event.preventDefault();contextLost=true;stageLyrics.invalidateUploads();trackTitle.invalidateUploads();showStageFallback();recordVisualAudit('context-lost')}
function handleContextRestored(){
  contextLost=false
  if(props.active===false||fx.value.playerInterface==='fresh'||!renderer)return
  if(raf)cancelAnimationFrame(raf)
  raf=requestAnimationFrame(drawAfterResize)
}
function draw(){
  try{drawFrame()}catch(error){showStageFallback();recordVisualAudit('frame-error',error);console.warn('[MusicVisual] Stage frame unavailable')}
}
function drawFrame() {
  if (contextLost || props.active === false || !renderer || !scene || !camera) return
  const time = Date.now() * 0.001
  const vis = fx.value
  const inputDt = Math.max(0, Math.min(.05, lastFrameTime ? time - lastFrameTime : 1 / 60))
  const dt = inputDt * vis.speed
  lastFrameTime = time
  stageElapsed += inputDt
  const animTime = stageElapsed
  framePhase='audio-energy'
  const measuredEnergy = readAudioEnergy(time,inputDt)
  let energy = reducedMotion ? 0 : measuredEnergy
  const mappedMotion=mappedBeatCamera.step({dt:inputDt,time:nativeSpectrum?.time??props.currentTime,playing:props.playing,enabled:vis.cinemaEnabled&&!reducedMotion,shake:vis.cinemaShake,mode:props.beatMap?.mode||'mr',session:props.audioSessionId||props.title+'::'+props.artist,map:cameraBeatMap.value,energy,low:beatState.bass,dragging:orbitDragging.value,focused:shelfFocusCamera.active,liveBeat:beatState.liveEvent,audioSample:beatState.audioSample,song:{name:props.title,artist:props.artist}})
  visualAudio=reducedMotion?null:beatEngine.visual({preset:vis.visualPreset,intensity:vis.intensity,speed:vis.speed,dt:inputDt,mode:props.beatMap?.mode||'mr',sectionEnergy:mappedMotion.sectionEnergy,sectionChange:mappedMotion.sectionChange})
  if(visualAudio){energy=visualAudio.energy;beatPulse=visualAudio.pulse;beatState={...beatState,bass:visualAudio.bass,body:visualAudio.mid,snap:visualAudio.treble,pulse:visualAudio.pulse}}
  else beatPulse *= reducedMotion ? 0 : 0.90
  pointer.lerp(pointerTarget,.075)
  framePhase='preset'
  if(personalVisualsEnabled && vis.visualPreset===7)void ensureSonicRuntime()
  if(sonicRuntime){
    if(vis.visualPreset===7)sonicRuntime.update(dt,{scene,fx:{...vis,preset:7,performanceQuality:'balanced'},time:animTime,audio:readSonicAudio(),visualRotation:{x:0,y:0},visualRotationActive:false})
    else sonicRuntime.clear()
  }
  coverTransitionFrame=coverTransition.step(animTime,reducedMotion?0:dt,{scatter:vis.scatter,point:vis.point},previousVisualPreset??vis.visualPreset,vis.visualPreset,reducedMotion?0:beatState.bass)
  previousVisualPreset=vis.visualPreset
  framePhase='cover'
  updateCoverParticles(animTime, energy)
  shelfMgr.setPointer(pointer.x,pointer.y)
  framePhase='shelf'
  shelfMgr.setConfig({
    presentation: vis,
    referenceCamera: personalVisualsEnabled && vis.visualPreset===7 && !!sonicRuntime && !freeCam.enabled,
    mode: vis.shelfMode,
    cameraMode: vis.shelfCameraMode,
    presence: vis.shelfPresence,
    size: vis.shelfSize,
    offsetX: vis.shelfOffsetX,
    offsetY: vis.shelfOffsetY,
    offsetZ: vis.shelfOffsetZ,
    angleY: vis.shelfAngleY,
    opacity: vis.shelfOpacity,
    bgOpacity: vis.shelfBgOpacity,
    accentColor: vis.shelfAccentColor
  })
  if (props.shelfCards) shelfMgr.setCards(vis.shelfMode === 'off' ? [] : props.shelfCards)
  if (vis.skullPresetEnabled && !skullAssetLoaded && !skullLoading && !skullAssetFailed) void loadSkullPresetAsset().catch(() => {})
  if (skullRuntime && skullUniforms) {
    const source = coverParticles?.material.uniforms
    if (source) { syncCoverMaterial(coverParticles!.material, animTime, energy); for (const key of ['uTime','uPixel','uBass','uMid','uTreble','uBeat','uPointScale','uBloomStrength','uColorBoost']) skullUniforms[key].value=source[key].value }
    skullRuntime.update(dt,{fx:skullFx(),beat:beatPulse,bass:beatState.bass,mid:beatState.body,rotationX:0,rotationY:0,shelfMix:shelfDetailLyricMix})
  }

  framePhase='camera'
  const mappedCamera=cameraBeatMap.value||beatState.original?mappedMotion:null
  const cinema = !mappedCamera&&vis.cinemaEnabled ? cinemaCam.update(beatState, dt, vis.intensity * vis.cinemaShake) : { x: 0, y: 0, roll: 0 }
  const sonicCamera=personalVisualsEnabled&&vis.visualPreset===7&&sonicRuntime
  if(freeCameraActive.value!==freeCam.enabled){
    cancelScenePointer();freeCameraActive.value=freeCam.enabled;freeZoomBaseline=camera.fov
    emit('view-zoom',freeCam.enabled?100:Math.round(100/sceneOrbit.zoomFactor))
  }
  if(freeCam.enabled)freeCam.update(inputDt,camera)
  else {
    cameraLookTarget.set(0,0,0)
    if(sonicCamera&&!vis.lyricCameraLockEnabled&&props.showLyrics&&props.hasLyrics)cameraLookTarget.set(vis.lyricOffsetX,vis.lyricOffsetY,vis.lyricOffsetZ)
    const changed=presetCamera.update(vis.visualPreset,sonicCamera?1:2.05)
    if(changed){sceneOrbit.reset();shelfFocusCamera.reset();emit('view-zoom',100)}
    sonicCameraPosition.copy(presetCamera.position)
    if(!sonicCamera){sonicCameraPosition.x+=cinema.x;sonicCameraPosition.y+=cinema.y}

    shelfLayoutCamera.copy(camera)
    shelfLayoutCamera.position.copy(sonicCameraPosition)
    if(!sonicCamera)shelfLayoutCamera.position.set(cinema.x,cinema.y,17.2)
    shelfLayoutCamera.up.set(0,1,0)
    shelfLayoutCamera.lookAt(cameraLookTarget)
    shelfLayoutCamera.fov=sonicCamera?45:58
    shelfLayoutCamera.updateProjectionMatrix()
    const focus=shelfFocusCamera.step(inputDt,sonicCameraPosition,cameraLookTarget,sonicCamera?1:2.05,{...vis,preset:vis.visualPreset,shelfCameraMode:reducedMotion?'static':vis.shelfCameraMode},reducedMotion?null:props.queueFocus?'queue':vis.shelfMode==='off'?null:shelfFocusWanted,camera.aspect<1/1.08,mappedCamera)
    coverTransition.addCameraPulse(focus.punch)
    sceneOrbit.apply(camera,focus.position,focus.lookAt,inputDt,reducedMotion)
    coverTransition.updateCameraLens(camera,{cinemaShake:vis.cinemaEnabled&&!reducedMotion?vis.cinemaShake:0},mappedCamera||{punch:0,radiusKick:beatState.cam.radiusKick,rollKick:beatState.cam.rollKick},{active:props.beatMap?.mode==='dj'})
  }
  shelfMgr.group.matrixAutoUpdate=true
  shelfMgr.update(dt, freeCam.enabled?camera:shelfLayoutCamera)
  if(!freeCam.enabled)stabilizeSceneOverlay(shelfMgr.group,camera,shelfLayoutCamera)
  const hasShelfContent = shelfMgr.hasVisibleContent()
  if (shelfContentVisible.value !== hasShelfContent) shelfContentVisible.value = hasShelfContent
  shelfDetailLyricMix += ((hasShelfContent ? 1 : 0) - shelfDetailLyricMix) * 0.12
  stageLyrics.shelfDetailMix = shelfDetailLyricMix
  framePhase='lyrics'
  syncStageLyric()
  stageLyrics.shelfDetailProfile = vis.skullPresetEnabled ? 'skull' : 'normal'
  const glowFrame={time:animTime,shake:vis.cinemaEnabled?vis.cinemaShake:0,sunEnergy:visualAudio?.sunEnergy||0,preset:vis.visualPreset,camera:mappedCamera||{punch:0,...beatState.cam},skullFlash:skullRuntime?.beatFlash||0}
  const lightState=lyricGlowRuntime.step({...glowFrame,strength:vis.lyricGlowEnabled?vis.lyricGlowStrength:0,followBeat:vis.beatGlowEnabled,pulse:beatPulse})
  const lyricLightFrame={...glowFrame,state:lightState,skullMouth:false,layoutCamera:camera,viewportWidth:stageViewportWidth,shelfOpen:shelfMgr.hasOpenContent()}
  trackTitle.sync(props.title,props.artist,!props.showLyrics,stageLyrics.config,vis)
  const worldScale=sonicCamera?1:2.05
  const layoutFrame={camera,worldScale,cover:coverParticles,skull:vis.skullPresetEnabled?skullField:null,bounds:stageLyrics.layoutBounds(),preset:vis.visualPreset,scale:vis.lyricSize,x:vis.lyricOffsetX,y:vis.lyricOffsetY,z:vis.lyricOffsetZ,tiltX:vis.lyricRotateX,tiltY:vis.lyricRotateY,lock:vis.lyricCameraLockEnabled,displayMode:vis.lyricDisplayMode,translationMode:vis.lyricTranslationMode,shelf:{mode:vis.shelfMode,presence:vis.shelfPresence,open:shelfMgr.hasOpenContent(),visibility:shelfMgr.lyricPresence(),hover:shelfMgr.lyricHoverCue()}}
  const layout=lyricLayout.step(layoutFrame)
  const titleFrame=titleLayout.step({...layoutFrame,bounds:trackTitle.layoutBounds(),lock:false})
  lyricLightFrame.skullMouth=layout.skullMouth
  stageLyrics.update(dt, beatState,lyricLightFrame)
  trackTitle.update(dt,beatState,{...lyricLightFrame,skullMouth:titleFrame.skullMouth})
  lyricRiverRoot.position.copy(stageLyrics.group.position)
  lyricRiverRoot.rotation.copy(stageLyrics.group.rotation)
  lyricRiverRoot.scale.copy(stageLyrics.group.scale)
  lyricRiver?.update(dt,{enabled:props.showLyrics&&props.hasLyrics&&!reducedMotion,preset:vis.visualPreset,glowEnabled:vis.lyricGlowEnabled,strength:vis.lyricGlowStrength,particles:vis.lyricGlowParticlesEnabled&&vis.renderQuality!=='release',current:stageLyrics.currentDimensions(),light:lightState,palette:{primary:vis.lyricPrimaryColor,secondary:vis.lyricGlowColor,highlight:vis.lyricActiveColor},time:animTime,pixel:fx.value.performanceManagerEnabled?getRenderPixelRatio(vis.renderQuality,vis.liveBackgroundKeep?false:document.hidden):Math.min(window.devicePixelRatio||1,2),bass:beatState.bass,pulse:beatPulse})
  const targetBoost = props.playing ? 1 + energy * 0.55 : 0.64
  if (particleField) {
    particleField.visible = !vis.skullPresetEnabled && !sonicCamera
    particleField.rotation.y += reducedMotion ? 0 : (props.playing ? 0.0028 + energy * 0.0046 : 0.0008) * vis.speed
    particleField.rotation.x = Math.sin(animTime * 0.28) * (0.08 + energy * 0.08)
    particleField.material.opacity += (0.95 * targetBoost - particleField.material.opacity) * 0.045
    particleField.scale.setScalar(1 + energy * 0.035)
  }
  if (dustField) {
    dustField.visible = !vis.skullPresetEnabled && !sonicCamera && vis.floatLayerEnabled
    dustField.rotation.y -= reducedMotion ? 0 : (props.playing ? 0.0014 + energy * 0.0022 : 0.00035) * vis.speed
    dustField.rotation.z = Math.sin(animTime * 0.18) * 0.035
    dustField.material.opacity += (0.70 * targetBoost - dustField.material.opacity) * 0.04
  }
  if (glowField) {
    glowField.visible = !vis.skullPresetEnabled && !sonicCamera && vis.floatLayerEnabled
    glowField.rotation.y += reducedMotion ? 0 : (props.playing ? 0.0034 + energy * 0.0052 : 0.001) * vis.speed
    glowField.rotation.z = Math.cos(animTime * 0.22) * 0.06
    glowField.material.opacity += ((vis.bloomEnabled ? 0.78 : 0.28) * targetBoost - glowField.material.opacity) * 0.05
    glowField.scale.setScalar(1 + energy * 0.06)
  }
  if (nearField) {
    nearField.visible = !vis.skullPresetEnabled && !sonicCamera && vis.floatLayerEnabled && vis.renderQuality !== 'release'
    nearField.rotation.y -= reducedMotion ? 0 : (props.playing ? 0.0048 + energy * 0.006 : 0.0012) * vis.speed
    nearField.rotation.x = Math.cos(animTime * 0.34) * (0.04 + energy * 0.06)
    nearField.material.opacity += ((props.playing ? 0.52 + energy * 0.38 : 0.28) - nearField.material.opacity) * 0.06
  }
  framePhase='render'
  renderer.render(scene, camera)
  graphicsAvailable.value=true
  if(visualAuditEnabled&&visualAudit.value!=='{"status":"frame-ok","phase":"render"}')recordVisualAudit('frame-ok')
  if (canvasRef.value) emit('stage-frame', canvasRef.value)
  raf = requestAnimationFrame(draw)
}

function disposeScene() {
  coverTransition.dispose()
  coverTransition=createCoverTransition(THREE)
  previousVisualPreset=null
  presetCamera.reset()
  shelfFocusCamera.reset()
  shelfFocusWanted=null
  sonicLoadToken++;sonicRuntime?.clear();sonicRuntime=null;sonicLoading=false;sonicLoadFailed=false
  if (raf) cancelAnimationFrame(raf)
  disposeCoverParticles()
  disposeParticle(particleField)
  disposeParticle(dustField)
  disposeParticle(glowField)
  disposeParticle(nearField)
  if (skullField) { skullField.geometry.dispose(); skullField.material.dispose() }
  if (skullContainer) scene?.remove(skullContainer)
  skullContainer = null; skullRuntime = null; skullUniforms = null; skullAssetLoaded = false; skullLoading = false; skullAssetFailed = false
  previousCoverTexture?.dispose(); coverTexture?.dispose(); neutralTexture?.dispose()
  previousCoverTexture = coverTexture = neutralTexture = null
  particleField = null
  dustField = null
  glowField = null
  nearField = null
  skullField = null
  renderer?.dispose()
  lyricRiver?.dispose();lyricRiver=null;lyricRiverRoot.clear();lyricRiverRoot.removeFromParent()
  stageLyrics.dispose()
  trackTitle.dispose()
  renderer = null
  scene = null
  camera = null
  analyser = null
  beatEngine.reset()
  frequencyData = null
  nativeSpectrumReader.reset();nativeSpectrum=null
  dotTexture?.dispose()
  dotTexture = null
}

function updatePointerFromEvent(e: PointerEvent) {
  if(blocksMusicSceneInput(e.target)){shelfFocusWanted=null;return}
  const pointerInfo = shelfPointerFromEvent(e)
  if (!pointerInfo) return
  pointerTarget.x = Math.max(-1,Math.min(1,pointerInfo.x))
  pointerTarget.y = Math.max(-1,Math.min(1,pointerInfo.y))
  updateShelfHover(pointerInfo)

}

function shelfPointerFromEvent(e: MouseEvent | WheelEvent) {
  const parent = canvasRef.value?.parentElement
  if (!parent) return null
  const rect = parent.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  return {
    x: ((e.clientX - rect.left) / rect.width - 0.5) * 2,
    y: -(((e.clientY - rect.top) / rect.height - 0.5) * 2),
    relX: e.clientX - rect.left,
    relY: e.clientY - rect.top,
    width: rect.width,
    height: rect.height
  }
}

function shelfHitAt(x: number, y: number) {
  if (!camera || !shelfMgr.group.visible) return -1
  shelfRaycaster.setFromCamera(new THREE.Vector2(x, y), camera)
  return shelfMgr.raycast(shelfRaycaster)
}

function shelfHitFromPointer(pointerInfo: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  const hit = shelfHitAt(pointerInfo.x, pointerInfo.y)
  if (hit >= 0 || !camera) return hit
  return shelfMgr.pickAtScreen(camera, pointerInfo.width, pointerInfo.height, pointerInfo.relX, pointerInfo.relY, fx.value.shelfMode === 'side' ? 72 : 48)
}

function shelfContentHitFromPointer(pointerInfo: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  if (!camera) return -1
  return shelfMgr.pickContentAtScreen(camera, pointerInfo.width, pointerInfo.height, pointerInfo.relX, pointerInfo.relY)
}

function shelfContentActionFromPointer(pointerInfo: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  if (!camera) return null
  return shelfMgr.pickContentActionAtScreen(camera, pointerInfo.width, pointerInfo.height, pointerInfo.relX, pointerInfo.relY)
}

function shelfContentCloseFromPointer(pointerInfo: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  if (!camera) return false
  return shelfMgr.pickContentCloseAtScreen(camera, pointerInfo.width, pointerInfo.height, pointerInfo.relX, pointerInfo.relY)
}

function shelfContentPanelFromPointer(pointerInfo: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  if (!camera) return false
  return shelfMgr.pickContentPanelAtScreen(camera, pointerInfo.width, pointerInfo.height, pointerInfo.relX, pointerInfo.relY)
}

function updateShelfHover(pointerInfo?: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  const contentHit = pointerInfo ? shelfContentHitFromPointer(pointerInfo) : -1
  shelfMgr.setHoveredContent(contentHit)
  const hit = pointerInfo ? shelfHitFromPointer(pointerInfo) : shelfHitAt(pointerTarget.x, pointerTarget.y)
  const preview = !!pointerInfo && hit < 0 && isShelfPreviewZone(pointerInfo)
  shelfCueVisible.value = preview
  shelfMgr.setHovered(preview ? shelfMgr.getCenterIdx() : hit)
  shelfFocusWanted=pointerInfo&&shelfContentPanelFromPointer(pointerInfo)?'shelf-detail':hit>=0||preview?(fx.value.shelfMode==='stage'?'shelf-stage':'shelf-side'):null
}

function handlePointerMove(e: PointerEvent) {
  if(props.active===false)return
  updatePointerFromEvent(e)
  const rect=canvasRef.value?.getBoundingClientRect()
  if(rect&&sceneOrbit.move(e.pointerId,e.clientX,e.clientY,rect.width,rect.height,fx.value.dragOrbitEnabled&&!freeCam.enabled)){
    dragActive=orbitDragging.value=fx.value.dragOrbitEnabled&&!freeCam.enabled
    e.preventDefault()
  }
}

function handlePointerLeave() {
  shelfFocusWanted=null
  pointerTarget.set(0, 0)
  shelfMgr.setHovered(-1)
  shelfMgr.setHoveredContent(-1)
  shelfCueVisible.value = false
}

function handleSceneClick(e:PointerEvent):boolean {
  const pointerInfo = shelfPointerFromEvent(e)
  if (pointerInfo && shelfContentCloseFromPointer(pointerInfo) && shelfMgr.closeContent()) {
    return true
  }
  const contentAction = pointerInfo ? shelfContentActionFromPointer(pointerInfo) : null
  if (contentAction && shelfMgr.clickContentRow(contentAction.index, contentAction.action)) {
    
    return true
  }
  const shelfIndex = pointerInfo ? shelfHitFromPointer(pointerInfo) : shelfHitAt(pointerTarget.x, pointerTarget.y)
  if (shelfIndex >= 0) {
    shelfMgr.click(shelfIndex)
    
    return true
  }
  if (pointerInfo && isShelfPreviewZone(pointerInfo)) {
    
    return true
  }
  if (shelfMgr.hasOpenContent() && shelfMgr.closeContent()) {
    return true
  }
  if (props.showLyrics && camera && pointerInfo) {
    shelfRaycaster.setFromCamera(new THREE.Vector2(pointerInfo.x, pointerInfo.y), camera)
    const index = stageLyrics.hitTest(shelfRaycaster)
    if (index !== null && props.lyricLines[index]) { selectLyric(index, props.lyricLines[index].time); return true }
  }
  return false
}
function handlePointerDown(e:PointerEvent){
  if (fx.value.playerInterface === 'fresh') return
  if(props.active===false||e.button!==0||e.target!==canvasRef.value||!camera)return
  updatePointerFromEvent(e)
  if(!sceneOrbit.begin(e.pointerId,e.clientX,e.clientY))return
  const info=shelfPointerFromEvent(e)
  sonicPointerDown=info?{x:info.relX,y:info.relY,at:performance.now()}:null
  try{canvasRef.value?.setPointerCapture(e.pointerId)}catch{}
}
function cancelScenePointer(){
  const id=sceneOrbit.cancel();dragActive=false;orbitDragging.value=false;sonicPointerDown=null
  if(id!==null){try{if(canvasRef.value?.hasPointerCapture(id))canvasRef.value.releasePointerCapture(id)}catch{}}
}

function handlePointerUp(e:PointerEvent){
  const result=sceneOrbit.end(e.pointerId),pressed=sonicPointerDown
  if(!result)return
  sonicPointerDown=null;dragActive=false;orbitDragging.value=false
  try{if(canvasRef.value?.hasPointerCapture(e.pointerId))canvasRef.value.releasePointerCapture(e.pointerId)}catch{}
  if(result.dragged||props.active===false)return
  if(handleSceneClick(e))return
  if(pressed&&sonicRuntime&&fx.value.visualPreset===7){
    const info=shelfPointerFromEvent(e)
    if(info){const strength=Math.min(.25+(performance.now()-pressed.at)/1000*2.6,3);sonicRuntime.pointerRipple((info.relX/info.width-.5)*34,(.5-info.relY/info.height)*34,strength)}
  }
}
function zoomView(pixels:number){
  if(!Number.isFinite(pixels))return
  if(freeCam.enabled&&camera){camera.fov=Math.max(26,Math.min(72,camera.fov*Math.exp(pixels*.0015)));camera.updateProjectionMatrix();emit('view-zoom',Math.round(freeZoomBaseline/camera.fov*100))}
  else{sceneOrbit.zoom(pixels);emit('view-zoom',Math.round(100/sceneOrbit.zoomFactor))}
}
function resetView(){cancelScenePointer();sceneOrbit.reset();freeCam.reset();freeCam.enabled=false;freeCameraActive.value=false;emit('view-zoom',100)}

function isShelfWheelZone(e: WheelEvent, pointerInfo: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  const vis = fx.value
  if (vis.shelfMode === 'off' || !shelfMgr.group.visible) return false
  if (e.shiftKey) return true
  const hit = shelfHitFromPointer(pointerInfo)
  if (hit >= 0) return true
  if (vis.shelfMode === 'stage') return pointerInfo.relY > pointerInfo.height * 0.60
  if (vis.shelfPresence === 'always') return false
  return isShelfAutoFocusZone(pointerInfo)
}

function isShelfPreviewZone(pointerInfo: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  const vis = fx.value
  if (vis.shelfMode !== 'side' || vis.shelfPresence !== 'auto' || !shelfMgr.group.visible) return false
  return isShelfAutoFocusZone(pointerInfo)
}

function isShelfAutoFocusZone(pointerInfo: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  const edge = Math.min(132, Math.max(92, pointerInfo.width * 0.08))
  const top = Math.max(104, pointerInfo.height * 0.22)
  const bottom = Math.min(pointerInfo.height - 104, pointerInfo.height * 0.78)
  return pointerInfo.relX > pointerInfo.width - edge && pointerInfo.relY > top && pointerInfo.relY < bottom
}

function isShelfContentWheelZone(pointerInfo: NonNullable<ReturnType<typeof shelfPointerFromEvent>>) {
  const vis = fx.value
  if (!shelfMgr.hasOpenContent()) return false
  if (shelfContentHitFromPointer(pointerInfo) >= 0) return true
  if (shelfContentPanelFromPointer(pointerInfo)) return true
  if (vis.shelfMode === 'stage') return pointerInfo.relY > pointerInfo.height * 0.52
  return isShelfAutoFocusZone(pointerInfo)
}

function handleWheel(e:WheelEvent){
  if (fx.value.playerInterface === 'fresh') return
  if(props.active===false||e.target!==canvasRef.value)return
  const p=shelfPointerFromEvent(e)
  if(!p)return
  const delta=sceneWheelPixels(e.deltaY,e.deltaMode,p.height)
  e.preventDefault();e.stopPropagation()
  if(e.ctrlKey||e.metaKey){zoomView(delta);return}
  if(isShelfContentWheelZone(p)){shelfMgr.scrollContent(delta);return}
  if(isShelfWheelZone(e,p)){shelfMgr.scroll(delta);updateShelfHover(p);return}
  let lyricHit=false
  if(props.showLyrics&&props.hasLyrics&&camera){shelfRaycaster.setFromCamera(new THREE.Vector2(p.x,p.y),camera);lyricHit=stageLyrics.hitTest(shelfRaycaster)!==null}
  if(lyricHit){
    lyricWheelDelta+=delta
    if(Math.abs(lyricWheelDelta)>30){const index=lyricBrowseIndex.value??Math.max(0,props.activeLine);lyricBrowseIndex.value=Math.max(0,Math.min(props.lyricLines.length-1,index+Math.sign(lyricWheelDelta)));lyricWheelDelta=0;browseLyrics()}
  }else zoomView(delta)
}

function handleShelfKeydown(e: KeyboardEvent) {
  if (fx.value.playerInterface === 'fresh') return
  if (props.active === false) return
  if (blocksMusicSceneInput(e.target) || fx.value.shelfMode === 'off') return
  if (e.code === 'Escape' && shelfMgr.hasOpenContent()) {
    e.preventDefault()
    shelfMgr.closeContent()
  } else if (e.code === 'BracketRight' || e.code === 'PageDown') {
    e.preventDefault()
    shelfMgr.next()
    
  } else if (e.code === 'BracketLeft' || e.code === 'PageUp') {
    e.preventDefault()
    shelfMgr.prev()
    
  }
}

function scrollActiveLine(force = false) {
  const el = lyricRef.value
  if (!el || props.activeLine < 0 || Date.now() < lyricBrowseUntil) return
  if (!force && lastScrolledLyric === props.activeLine) return
  const target = el.querySelector<HTMLElement>(`[data-li="${props.activeLine}"]`)
  if (!target) return
  lastScrolledLyric = props.activeLine
  el.scrollTo({ top: Math.max(0, target.offsetTop - el.clientHeight / 2 + target.clientHeight / 2), behavior: force || reducedMotion ? 'auto' : 'smooth' })
}

onMounted(() => {
  canvasRef.value?.addEventListener('webglcontextlost',handleContextLost)
  canvasRef.value?.addEventListener('webglcontextrestored',handleContextRestored)
  reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false
  freeCam.setInputActive(props.active!==false && fx.value.playerInterface!=='fresh')
  if (props.active !== false && fx.value.playerInterface !== 'fresh') initScene()
  const parent = canvasRef.value?.parentElement
  if (parent) {
    resizeObserver = new ResizeObserver(() => resizeStage())
    resizeObserver.observe(parent)
    parent.addEventListener('pointermove', handlePointerMove)
    parent.addEventListener('pointerleave', handlePointerLeave)
    parent.addEventListener('pointerdown', handlePointerDown)
    parent.addEventListener('wheel', handleWheel, { passive: false })
  }
  window.addEventListener('pointerup', handlePointerUp)
  window.addEventListener('pointercancel', cancelScenePointer)
  window.addEventListener('blur', cancelScenePointer)
  canvasRef.value?.addEventListener('lostpointercapture',cancelScenePointer)
  window.addEventListener('resize', resizeStage)
  window.addEventListener('keydown', handleShelfKeydown, true)
  if (props.active !== false) raf = requestAnimationFrame(drawAfterResize)
})

watch(() => fx.value.dragOrbitEnabled,enabled=>{if(!enabled)cancelScenePointer()})
watch(() => props.active, async (active) => {
  freeCam.setInputActive(active!==false && fx.value.playerInterface!=='fresh');cancelScenePointer()
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  if (active === false || fx.value.playerInterface === 'fresh') { emit('stage-frame', null); return }
  await nextTick()
  if (props.active === false) return
  if (!renderer) initScene()
  raf = requestAnimationFrame(drawAfterResize)
})
watch(() => props.activeLine, () => {
  if (props.showLyrics) scrollActiveLine(false)
})
watch(() => props.showLyrics, (show) => {
  lastScrolledLyric = -1
  if (show) setTimeout(() => scrollActiveLine(true), 0)
  else syncStageLyric()
})
watch(() => [props.activeLine, props.currentTime, props.showLyrics, props.hasLyrics] as const, () => {
  if (props.showLyrics) scrollActiveLine(false)
  syncStageLyric()
})
watch(() => props.coverUrl, (url) => {
  lyricBrowseIndex.value = null
  loadCoverParticleSource(url)
})
watch(() => fx.value.coverResolution, () => {
  loadCoverParticleSource(props.coverUrl)
})

onBeforeUnmount(() => {
  canvasRef.value?.removeEventListener('webglcontextlost',handleContextLost)
  canvasRef.value?.removeEventListener('webglcontextrestored',handleContextRestored)
  lyricFontLoader.dispose()
  emit('stage-frame', null)
  cancelScenePointer();freeCam.setInputActive(false)
  window.clearTimeout(lyricBrowseTimer)
  window.clearTimeout(lyricSelectionTimer)
  window.removeEventListener('resize', resizeStage)
  window.removeEventListener('pointerup', handlePointerUp)
  window.removeEventListener('pointercancel', cancelScenePointer)
  window.removeEventListener('blur', cancelScenePointer)
  canvasRef.value?.removeEventListener('lostpointercapture',cancelScenePointer)
  window.removeEventListener('keydown', handleShelfKeydown, true)
  const parent = canvasRef.value?.parentElement
  parent?.removeEventListener('pointermove', handlePointerMove)
  parent?.removeEventListener('pointerleave', handlePointerLeave)
  parent?.removeEventListener('pointerdown', handlePointerDown)
  parent?.removeEventListener('wheel', handleWheel)
  resizeObserver?.disconnect()
  resizeObserver = null
  coverLoadToken += 1
  disposeScene()
})
const canInteract=computed(()=>canvasPresentation.value&&props.active!==false)
function captureSonicAudio(){return props.active===false||!props.playing||reducedMotion||fx.value.playerInterface==='fresh'?null:beatEngine.captureSonicAudio()}
defineExpose({zoomView,resetView,canInteract,captureSonicAudio})
</script>

<template>
  <div :class="['music-stage', `shelf-${fx.shelfMode}`, shelfContentVisible ? 'shelf-detail-active' : '', fx.playerInterface === 'fresh' ? 'clean-player' : '']">
    <output v-if="visualAuditEnabled" class="music-stage-audit" aria-label="音乐舞台诊断">{{visualAudit}}</output>
    <div class="music-stage-bg" :style="[stageStyle, { opacity: fx.backgroundOpacity, filter: stageBgFilter }]"></div>
    <canvas v-show="graphicsAvailable && fx.playerInterface !== 'fresh'" ref="canvasRef" class="music-stage-canvas" :style="{cursor:freeCameraActive?'crosshair':fx.dragOrbitEnabled?orbitDragging?'grabbing':'grab':'default',touchAction:'none'}"></canvas>
    <div class="music-stage-vignette"></div>
    <div v-if="shelfCueVisible" class="music-shelf-cue" aria-hidden="true">
      <i></i>
      <i></i>
      <i></i>
    </div>

    <div v-show="!showLyrics" class="music-cover-wrap" :class="{'canvas-title-accessible':canvasPresentation}">
      <img v-if="fx.playerInterface === 'fresh' && coverUrl" class="music-clean-cover" :src="coverUrl" :alt="title" />
      <div v-else-if="fx.playerInterface === 'fresh'" class="music-clean-cover music-clean-placeholder"><Music2 :size="64" aria-hidden="true" /></div>
      <div class="music-stage-copy">
        <div class="music-stage-title">{{ title || tt('music.notPlaying') }}</div>
        <div class="music-stage-artist">{{ artist || tt('music.unknownArtist') }}</div>
      </div>
    </div>

    <div v-show="showLyrics" :class="['music-lyric-stage', !canvasPresentation ? 'webgl-unavailable' : '', fx.lyricGlowEnabled ? 'lyric-glow-on' : 'lyric-glow-off']" :style="lyricStageStyle">
      <div v-if="!hasLyrics && !metaLoad" class="music-lyric-empty">
        <FileText :size="34" :stroke-width="1.2" />
        <span>{{ tt('music.noLyricsFound') }}</span>
        <small v-if="lyricDebugText" :title="lyricDebugTitle">{{ lyricDebugText }}</small>
      </div>
      <div v-else ref="lyricRef" class="music-lyric-scroll music-lyric-transcript" aria-label="歌词文本" @wheel.passive="browseLyrics" @touchmove.passive="browseLyrics" @keydown="browseLyrics">
        <div class="music-lyric-spacer"></div>
        <button
          v-for="(line, i) in lyricLines"
          :key="`${line.time}-${i}`"
          :data-li="i"
          :class="['music-lyric-line', i === activeLine ? 'active' : '', i < activeLine ? 'past' : '', i === selectedLyric ? 'selected' : '']"
          @click="selectLyric(i, line.time)"
        >
          {{ line.text }}<small v-if="line.translation && fx.lyricTranslationMode !== 'off'">{{ line.translation }}</small>
        </button>
        <div class="music-lyric-spacer"></div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="less">
.clean-player .music-cover-wrap { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:24px; }
.music-clean-cover { width:min(42vmin,400px); height:min(42vmin,400px); object-fit:contain; border-radius:16px; box-shadow:0 24px 70px #0005; flex-shrink:0; }
.music-clean-placeholder { display:grid; place-items:center; background:#252936; color:#c1d4e5; }
.clean-player .music-stage-copy { position:static; transform:none; left:auto; top:auto; width:min(520px,100%); }

.music-stage {
  position: relative;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  border-radius: 0;
  color: var(--music-stage-text, #fff);
  background: var(--music-stage-base, #08090b);
}
.music-stage::before {
  content: '';
  position: absolute;
  inset: -10%;
  z-index: 1;
  pointer-events: none;
  background: var(--music-stage-aura);
  mix-blend-mode: screen;
  opacity: .9;
}
.music-stage-bg,
.music-stage-bg-video,
.music-stage-canvas,
.music-stage-vignette {
  position: absolute;
  inset: 0;
}
.music-stage-bg {
  z-index: 0;
  background-size: cover;
  background-position: center;
  filter: var(--music-stage-bg-filter, blur(120px) brightness(.18) saturate(1.5));
  transform: scale(1.4);
  opacity: var(--music-stage-bg-opacity, .92);
  transition: background-image 1.2s ease, opacity .5s ease;
}
.music-stage-bg-video {
  z-index: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: var(--music-stage-bg-filter, blur(120px) brightness(.18) saturate(1.5));
  transform: scale(1.16);
  transition: opacity .5s ease;
}
.music-stage-canvas {
  z-index: 2;
  width: 100%;
  height: 100%;
  opacity: 1;
  cursor: grab;
  mix-blend-mode: var(--music-particle-blend, screen);
  filter: var(--music-particle-filter, drop-shadow(0 0 22px rgba(143,245,234,.34)));
}
.music-stage-canvas:active {
  cursor: grabbing;
}
.music-stage-vignette {
  z-index: 3;
  pointer-events: none;
  background: var(--music-stage-vignette);
}
.music-shelf-cue {
  position: absolute;
  z-index: 5;
  top: 50%;
  right: clamp(12px, 2.2vw, 28px);
  display: grid;
  gap: 7px;
  width: 34px;
  padding: 12px 9px;
  border: 1px solid rgba(0,245,212,.16);
  border-radius: 999px;
  background: linear-gradient(180deg, rgba(0,245,212,.10), rgba(244,210,138,.06));
  box-shadow: 0 0 28px rgba(0,245,212,.12), inset 0 1px 0 rgba(255,255,255,.08);
  pointer-events: none;
  transform: translateY(-50%);
  backdrop-filter: blur(14px) saturate(1.18);
}
.music-shelf-cue i {
  display: block;
  width: 100%;
  height: 2px;
  border-radius: 999px;
  background: rgba(0,245,212,.78);
  box-shadow: 0 0 12px rgba(0,245,212,.24);
}
.music-cover-wrap,
.music-lyric-stage {
  position: relative;
  z-index: 4;
  height: 100%;
}
.music-cover-wrap {
  pointer-events: none;
  padding: 48px 32px 170px;
}
.music-cover-wrap.canvas-title-accessible{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%)}
.music-stage-copy {
  position: absolute;
  left: 50%;
  top: calc(100% - clamp(122px, 15.5vh, 154px));
  width: min(520px, 80%);
  transform: translateX(-50%) translateY(-100%);
  text-align: center;
  text-shadow: 0 14px 50px rgba(0,0,0,.65);
  transition: left .32s ease, width .32s ease, opacity .24s ease;
}
.music-stage.shelf-side.shelf-detail-active .music-stage-copy {
  left: 38%;
  width: min(480px, 58%);
}
.music-stage-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 26px;
  font-weight: 800;
}
.music-stage-artist {
  margin-top: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--music-stage-muted, rgba(255,255,255,.56));
  font-size: 12px;
}
.music-lyric-stage {
  display: flex;
  flex-direction: column;
  padding: 46px clamp(24px, 8vw, 128px) 178px;
}
.music-lyric-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--music-stage-muted, rgba(255,255,255,.46));
}
.music-lyric-empty small {
  max-width: 520px;
  color: var(--music-stage-muted, rgba(255,255,255,.52));
  text-align: center;
  line-height: 1.5;
}
.music-lyric-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-width: none;
}
.music-lyric-scroll::-webkit-scrollbar {
  display: none;
}
.music-lyric-spacer {
  height: 36%;
}
.music-lyric-line {
  display: block;
  width: 100%;
  border: 0;
  border-radius: 16px;
  background: transparent;
  color: var(--music-lyric-idle, rgba(255,255,255,.55));
  padding: 16px 18px;
  font: inherit;
  font-family: var(--music-lyric-font, inherit);
  font-size: calc(clamp(24px, 3.8vw, 56px) * var(--music-lyric-size, 1));
  font-weight: var(--music-lyric-weight, 760);
  letter-spacing: var(--music-lyric-letter-spacing, 0);
  line-height: var(--music-lyric-line-height, 1.18);
  text-align: center;
  cursor: pointer;
  filter: blur(1.3px);
  transition: color .2s, background .2s, filter .2s;
}
.music-lyric-line.active {
  color: var(--music-lyric-active, #fff9e8);
  filter: none;
}
.music-lyric-line:hover,
.music-lyric-line:focus-visible,
.music-lyric-line.selected,
.music-lyric-line:active {
  background: rgba(255,255,255,.14);
  color: var(--music-lyric-active, #fff9e8);
  filter: none;
}
.music-lyric-line:focus-visible {
  outline: 2px solid rgba(255,255,255,.65);
  outline-offset: -2px;
}
@media (prefers-reduced-motion: reduce) {
  .music-stage-canvas {
    opacity: .36;
    filter: none;
  }
  .music-lyric-line {
    transition: none;
  }
}
@media (max-width: 760px) {
  .music-stage-copy {
    top: calc(50% + min(136px, 20vh));
  }
}
@media (max-height: 520px) {
  .music-cover-wrap {
    padding: 28px 18px 88px;
  }
  .music-stage-copy {
    top: calc(100% - 118px);
    width: min(360px, 76%);
  }
  .music-stage-title {
    font-size: clamp(15px, 4vw, 22px);
  }
  .music-stage-artist {
    margin-top: 3px;
    font-size: 11px;
  }
  .music-lyric-stage {
    padding: 24px 22px 82px;
  }
  .music-lyric-line {
    padding: 6px 0;
    font-size: calc(clamp(18px, 5vh, 28px) * var(--music-lyric-size, 1));
  }
}
@media (max-height: 420px) {
  .music-stage-copy {
    top: calc(100% - 96px);
  }
}
</style>

<style scoped>
.music-lyric-stage{pointer-events:none}.music-lyric-transcript{position:absolute;left:50%;top:50%;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);padding:0;pointer-events:none}.music-lyric-transcript:focus-within{left:8%;top:10%;width:84%;height:65%;clip-path:none;overflow:auto;pointer-events:auto;border-radius:20px;background:#0d1019ec;backdrop-filter:blur(24px)}.music-lyric-transcript .music-lyric-line small{display:block;margin-top:6px;font-size:.65em;opacity:.85}
</style>

<style scoped>.music-lyric-stage.webgl-unavailable{pointer-events:auto}.webgl-unavailable .music-lyric-transcript{position:relative;left:auto;top:auto;width:100%;height:100%;clip-path:none;overflow:auto;pointer-events:auto}</style>

<style scoped>
.music-stage-audit{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);pointer-events:none}
</style>
