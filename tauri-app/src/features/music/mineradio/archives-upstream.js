// Mineradio GPL-3.0-only. Generated audited data codec; see archives-upstream.json.
export function createArchiveCodec() {
const userFxArchives = [], customLyricFonts = [];
const USER_FX_ARCHIVE_SCHEMA = 1;
const USER_FX_SHARE_PREFIX = 'MR2';
const USER_FX_SHARE_VERSION = 1;
const USER_FX_SHARE_CODEC_GZIP = 'G';
const USER_FX_SHARE_CODEC_JSON = 'J';
const USER_FX_SHARE_COMPACT_DELTA = 'd';
const USER_FX_SHARE_COMPACT_FULL = 'f';
const USER_FX_SHARE_KEYS = [
  'visualPresetSchema',
  'preset',
  'intensity',
  'cinemaShake',
  'depth',
  'coverResolution',
  'point',
  'speed',
  'twist',
  'color',
  'scatter',
  'bgFade',
  'bloomStrength',
  'lyricGlowStrength',
  'lyricBackgroundAdapt',
  'lyricScale',
  'lyricOffsetX',
  'lyricOffsetY',
  'lyricOffsetZ',
  'lyricTiltX',
  'lyricTiltY',
  'lyricCameraLock',
  'lyricColorMode',
  'lyricColor',
  'lyricHighlightMode',
  'lyricHighlightColor',
  'lyricGlowLinked',
  'lyricGlowColor',
  'lyricDisplayMode',
  'lyricTranslationMode',
  'lyricMotionStyle',
  'lyricCustomLineCount',
  'lyricGlitchCameraBind',
  'lyricGlitchIntensity',
  'lyricGlitchSlice',
  'lyricGlitchChroma',
  'lyricGlitchRate',
  'lyricGlitchJitter',
  'lyricContextOpacity',
  'lyricContextSpread',
  'lyricTranslationGap',
  'lyricTranslationScale',
  'lyricTranslationOpacity',
  'lyricEdgeFade',
  'lyricMotionSoftness',
  'lyricFont',
  'lyricLetterSpacing',
  'lyricLineHeight',
  'lyricWeight',
  'visualTintMode',
  'visualTintColor',
  'uiAccentColor',
  'homeAccentColor',
  'homeIconColor',
  'visualIconColor',
  'backgroundColorMode',
  'backgroundColor',
  'backgroundOpacity',
  'backgroundAlbumCover',
  'backgroundMediaCropX',
  'backgroundMediaCropY',
  'backgroundMediaZoom',
  'controlGlassChromaticOffset',
  'playlistPanelGlassBlur',
  'playlistPanelGlassDensity',
  'playlistPanelOpenDuration',
  'playlistPanelCloseDuration',
  'backgroundColorCustom',
  'floatLayer',
  'cinema',
  'edge',
  'aiDepth',
  'bloom',
  'lyricGlow',
  'lyricGlowBeat',
  'lyricGlowParticles',
  'lyricVerticalFloat',
  'lyricPauseHold',
  'desktopLyrics',
  'desktopLyricsSize',
  'desktopLyricsOpacity',
  'desktopLyricsY',
  'desktopLyricsClickThrough',
  'desktopLyricsCinema',
  'desktopLyricsHighlight',
  'desktopLyricsFps',
  'performanceBackground',
  'performanceQuality',
  'foregroundFpsMode',
  'memoryAutoTrimApp',
  'memoryAutoTrimOnBackground',
  'memoryAutoSystemTrim',
  'memorySystemAutoElevate',
  'memorySystemIntervalMin',
  'memorySystemThresholdPercent',
  'memorySystemMask',
  'memorySafetyRevision',
  'liveBackgroundKeep',
  'sonicGroundAmplitude',
  'sonicGroundMotionSpeed',
  'sonicGroundDensity',
  'sonicGroundRange',
  'sonicGroundLower',
  'sonicGroundDepth',
  'sonicGroundAutoRotate',
  'sonicGroundColorMode',
  'sonicGroundBaseColor',
  'sonicGroundCoolColor',
  'sonicGroundWarmColor',
  'sonicGroundAccentColor',
  'sonicGroundGlow',
  'sonicGroundSubBass',
  'sonicGroundBass',
  'sonicGroundLowMid',
  'sonicGroundMid',
  'sonicGroundHighMid',
  'sonicGroundPresence',
  'sonicGroundBrilliance',
  'sonicGroundAir',
  'sonicGroundFloatingEnabled',
  'sonicGroundFloatingIntensity',
  'sonicGroundFloatingMinSize',
  'sonicGroundFloatingMaxSize',
  'sonicGroundFloatingSpeed',
  'sonicGroundFloatingCount',
  'sonicAudioMonitorEnabled',
  'sonicAudioAutoTrack',
  'sonicAudioSensitivity',
  'sonicAudioBandStart',
  'sonicAudioBandEnd',
  'sonicAudioThreshold',
  'sonicAudioPulseStrength',
  'sonicWorkshopInputGain',
  'sonicWorkshopAudioIntensity',
  'sonicWorkshopResponseRange',
  'sonicWorkshopPeakIntensity',
  'sonicWorkshopColorMode',
  'sonicWorkshopTheme',
  'sonicWorkshopCustomColor',
  'sonicWorkshopBaseColorMode',
  'sonicWorkshopBaseColor',
  'sonicWorkshopWarmColorMode',
  'sonicWorkshopWarmColor',
  'sonicWorkshopCoolColorMode',
  'sonicWorkshopCoolColor',
  'sonicWorkshopRippleColorMode',
  'sonicWorkshopRippleColor',
  'sonicWorkshopPeakColorMode',
  'sonicWorkshopPeakColor',
  'particleLyrics',
  'backCover',
  'shelf',
  'shelfPinnedOpen',
  'shelfCameraMode',
  'shelfPresence',
  'shelfShowPodcasts',
  'shelfMergeCollections',
  'shelfSize',
  'shelfOffsetX',
  'shelfOffsetY',
  'shelfOffsetZ',
  'shelfAngleY',
  'shelfAngleYManual',
  'shelfOpacity',
  'shelfBgOpacity',
  'shelfAccentColor',
  'shelfDetailOffsetX',
  'shelfDetailOffsetY',
  'shelfDetailOffsetZ',
  'shelfDetailScale',
  'shelfDetailAngleX',
  'shelfDetailAngleY',
  'shelfDetailRowGap',
  'shelfDetailOpenDuration',
  'shelfDetailCloseDuration',
  'shelfDetailRowDuration',
  'shelfDetailIntroStrength',
  'shelfDetailParallax',
  'shelfSummonOpenDuration',
  'shelfSummonCloseDuration',
  'shelfSummonSlide',
  'shelfSummonStagger',
  'shelfSummonScale',
  'shelfSummonParallax',
  'shelfCameraEnterSpeed',
  'shelfCameraExitSpeed',
  'cam',
  'cameraViewSaved',
  'cameraViewMode',
  'cameraOrbitTheta',
  'cameraOrbitPhi',
  'cameraOrbitRadius',
  'cameraFreePositionX',
  'cameraFreePositionY',
  'cameraFreePositionZ',
  'cameraFreeYaw',
  'cameraFreePitch',
  'cameraFreeRoll',
  'cameraFreeFov',
  'visualRotationSaved',
  'visualRotationX',
  'visualRotationY',
  'windowBackgroundOpacity',
  'backgroundGlassOpacity',
  'backgroundStarRiver',
  'lyricTextureClarity',
  // Append-only: preserve every existing MR2 field index.
  'lyricLiveViewportFit',
  'lyricContextHighQuality',
  'lyricBackdropAdapt',
  'coverBackdropAdapt',
  'gesturePlayerActions',
  'gestureHandOverlay',
  'gestureSensitivity'
];
const presetMeta = [
  { name: 'emily专辑封面', desc: '封面粒子 · 快速入场' },
  { name: '滚筒', desc: '隧道 · 沉浸感' },
  { name: '星球', desc: '星球 · 雕塑感' },
  { name: '虚空', desc: '无粒子 · 自定义背景' },
  { name: '唱片', desc: '唱片 · 圆形封面' },
  { name: '星河', desc: '壁纸粒子 · 音乐律动' },
  { name: '安魂', desc: '骷髅·YUI7W', descHtml: '骷髅·<span class="pc-yui7w">YUI7W</span>' },
  { name: '音域回响', nameHtml: '音域回响 <span class="pc-name-en">Sonic-Topography</span>', desc: '作者 Ajin', descHtml: '作者 <span class="pc-author-ajin">Ajin</span>' },
  { name: '音域回响', nameHtml: '音域回响 <span class="pc-name-en">Wallpaper Engine</span>', desc: '作者 CmzYa' },
  { name: '月蚀圣环', nameHtml: '月蚀圣环 <span class="pc-name-en">ECLIPSE HALO</span>', desc: '黑曜轨道 · 冷金日冕', premiumVisual: true, accent: '#e8c98d', accent2: '#8fd8ff' },
  { name: '雨幕霓虹', nameHtml: '雨幕霓虹 <span class="pc-name-en">NEON DRIZZLE</span>', desc: '城市雨丝 · 色谱残光', premiumVisual: true, accent: '#67efff', accent2: '#ff6bb5' },
  { name: '折光蝶群', nameHtml: '折光蝶群 <span class="pc-name-en">PRISM FLOCK</span>', desc: '折纸翼阵 · 光谱迁徙', premiumVisual: true, accent: '#f0d7ff', accent2: '#75e6d1' },
  { name: '深海绽放', nameHtml: '深海绽放 <span class="pc-name-en">ABYSSAL BLOOM</span>', desc: '生物荧光 · 潮汐花冠', premiumVisual: true, accent: '#75f0d0', accent2: '#8178ff' },
];
const presetIcons = [
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M3 14c3-2 5-2 8 0s5 2 8 0M3 10c3-2 5-2 8 0s5 2 8 0M3 18c3-2 5-2 8 0s5 2 8 0"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="12" cy="12" r="7"/><path d="M5 12a7 7 0 0 0 14 0"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="12" cy="12" r="7"/><path d="M8.8 8.8l6.4 6.4"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.4"/><path d="M16.5 5.2c2.1.9 3.4 2.4 4 4.5"/><path d="M18.8 3.2l1.5 4.8"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M3 15c2.2-4.4 4.4-4.4 6.6 0s4.4 4.4 6.6 0S20.6 10.6 23 15"/><path d="M3 9c2.2 2.2 4.4 2.2 6.6 0s4.4-2.2 6.6 0S20.6 11.2 23 9"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.2h4v6.2h4.2v3.8H14v7.6h-4v-7.6H5.8V9.4H10z"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18c2-3 4-3 6 0s4 3 6 0 4-3 6 0"/><path d="M3 12c2-2.5 4-2.5 6 0s4 2.5 6 0 4-2.5 6 0"/><path d="M3 6c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><circle cx="18" cy="5" r="1.2" fill="currentColor"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18h18"/><path d="M5 15c1.4-4 2.8-4 4.2 0s2.8 4 4.2 0 2.8-4 4.6 0"/><path d="M4 10c2-2 4-2 6 0s4 2 6 0 3-2 4 0"/><path d="M7 6h10"/><circle cx="18.2" cy="5.8" r="1.35" fill="currentColor"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(-18 12 12)"/><ellipse cx="12" cy="12" rx="6.3" ry="2.2" transform="rotate(24 12 12)"/><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M5 3v8M9 2v15M13 5v8M17 2v18M21 6v9"/><path d="M4 19c4-3 8 3 16-1" opacity=".7"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"><path d="M12 12 3 6l3 9 6-3 6 3 3-9-9 6Z"/><path d="M12 12V4M6 15l3 4 3-7 3 7 3-4"/></svg>',
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M12 20c-1-5-7-5-7-10 4 0 6 2 7 5 1-3 3-5 7-5 0 5-6 5-7 10Z"/><path d="M12 15c-3-3-2-7 0-11 2 4 3 8 0 11Z"/><circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none"/></svg>',
];
const presetDisplayOrder = [0, 9, 10, 11, 12, 6, 7, 8, 5, 4, 2, 1, 3];
const fxDefaults = {
  preset: 0,            // 0..8 legacy series; 9=halo, 10=neon rain, 11=prism flock, 12=abyssal bloom
  intensity: 0.85,
  cinemaShake: 0.5,
  depth: 0.2,
  coverResolution: 1.55,
  point: 1.0, speed: 1.0, twist: 0.0, color: 1.10, scatter: 0.0, bgFade: 0.20,
  bloomStrength: 0.62,
  lyricGlowStrength: 0.28,
  lyricBackgroundAdapt: 0.72,
  lyricScale: 1.0,
  lyricOffsetX: 0,
  lyricOffsetY: 0,
  lyricOffsetZ: 0,
  lyricTiltX: 0,
  lyricTiltY: 0,
  lyricColorMode: 'auto',
  lyricColor: '#7ec8d8',
  lyricHighlightMode: 'auto',
  lyricHighlightColor: '#fff0b8',
  lyricGlowLinked: true,
  lyricGlowColor: '#9db8cf',
  lyricDisplayMode: 'cinema',
  lyricTranslationMode: 'multi',
  lyricMotionStyle: 'float',
  lyricCustomLineCount: 10,
  lyricGlitchCameraBind: true,
  lyricGlitchIntensity: 1.0,
  lyricGlitchSlice: 0.72,
  lyricGlitchChroma: 0.86,
  lyricGlitchRate: 1.0,
  lyricGlitchJitter: 0.72,
  lyricContextOpacity: 0.54,
  lyricContextSpread: 1.96,
  lyricTranslationGap: 0.92,
  lyricTranslationScale: 0.65,
  lyricTranslationOpacity: 0.86,
  lyricEdgeFade: 0.32,
  lyricMotionSoftness: 0.72,
  lyricFont: 'sans',
  lyricLetterSpacing: 0,
  lyricLineHeight: 1.0,
  lyricWeight: 750,
  lyricTextureClarity: 1,
  lyricLiveViewportFit: true,
  lyricContextHighQuality: true,
  lyricBackdropAdapt: true,
  coverBackdropAdapt: true,
  visualTintMode: 'auto',
  visualTintColor: '#9db8cf',
  uiAccentColor: '#ffffff',
  homeAccentColor: '#ffffff',
  homeIconColor: '#ffffff',
  visualIconColor: '#ffffff',
  backgroundColorMode: 'cover',
  backgroundColor: '#000000',
  backgroundOpacity: 1,
  windowBackgroundOpacity: 1,
  backgroundGlassOpacity: 0,
  controlGlassChromaticOffset: 50,
  playlistPanelGlassBlur: 14,
  playlistPanelGlassDensity: 0.55,
  playlistPanelOpenDuration: 0.72,
  playlistPanelCloseDuration: 0.48,
  backgroundColorCustom: false,
  backgroundImage: '',
  backgroundMedia: null,
  backgroundAlbumCover: false,
  backgroundMediaCropX: 50,
  backgroundMediaCropY: 50,
  backgroundMediaZoom: 1,
  desktopLyrics: false,
  desktopLyricsSize: 1.0,
  desktopLyricsOpacity: 0.92,
  desktopLyricsY: 0.76,
  desktopLyricsClickThrough: false,
  desktopLyricsCinema: false,
  desktopLyricsHighlight: false,
  desktopLyricsFps: 0,
  wallpaperMode: false,
  wallpaperOpacity: 1,
  wallpaperFps: 60,
  floatLayer: false, cinema: true, edge: false, aiDepth: false, bloom: false, lyricGlow: true,
  lyricGlowBeat: true,
  lyricGlowParticles: false,
  lyricVerticalFloat: true,
  backgroundStarRiver: true,
  lyricPauseHold: true,
  lyricCameraLock: false,
  sonicGroundAmplitude: 50,
  sonicGroundMotionSpeed: 50,
  sonicGroundDensity: 46,
  sonicGroundRange: 82,
  sonicGroundLower: 68,
  sonicGroundDepth: 62,
  sonicGroundAutoRotate: 50,
  sonicGroundColorMode: 'cover',
  sonicGroundBaseColor: '#05070c',
  sonicGroundCoolColor: '#0066ff',
  sonicGroundWarmColor: '#ff3c19',
  sonicGroundAccentColor: '#33e6ff',
  sonicGroundGlow: 20,
  sonicGroundSubBass: 90,
  sonicGroundBass: 92,
  sonicGroundLowMid: 50,
  sonicGroundMid: 50,
  sonicGroundHighMid: 50,
  sonicGroundPresence: 25,
  sonicGroundBrilliance: 50,
  sonicGroundAir: 48,
  sonicGroundFloatingEnabled: true,
  sonicGroundFloatingIntensity: 36,
  sonicGroundFloatingMinSize: 9,
  sonicGroundFloatingMaxSize: 12,
  sonicGroundFloatingSpeed: 59,
  sonicGroundFloatingCount: 80,
  sonicAudioMonitorEnabled: true,
  sonicAudioAutoTrack: true,
  sonicAudioSensitivity: 100,
  sonicAudioBandStart: 1,
  sonicAudioBandEnd: 4,
  sonicAudioThreshold: 32,
  sonicAudioPulseStrength: 62,
  sonicWorkshopInputGain: 82,
  sonicWorkshopAudioIntensity: 1.15,
  sonicWorkshopResponseRange: 1.30,
  sonicWorkshopPeakIntensity: 0.62,
  sonicWorkshopColorMode: 'cover',
  sonicWorkshopTheme: 'minimal-monochrome',
  sonicWorkshopCustomColor: '#d9dde3',
  sonicWorkshopBaseColorMode: 'cover',
  sonicWorkshopBaseColor: '#0b0c0e',
  sonicWorkshopWarmColorMode: 'cover',
  sonicWorkshopWarmColor: '#d9dde3',
  sonicWorkshopCoolColorMode: 'custom',
  sonicWorkshopCoolColor: '#ffffff',
  sonicWorkshopRippleColorMode: 'cover',
  sonicWorkshopRippleColor: '#ffffff',
  sonicWorkshopPeakColorMode: 'cover',
  sonicWorkshopPeakColor: '#f2f5f8',
  particleLyrics: true,    // v7.2: 粒子歌词
  backCover: false,        // 旧的封面背面粒子层关闭；浮空粒子层会跟随封面翻转
  shelf: 'side',
  shelfPinnedOpen: false,
  shelfCameraMode: 'dynamic',
  shelfPresence: 'auto',
  shelfShowPodcasts: false,
  shelfMergeCollections: true,
  shelfSize: 0.92,
  shelfOffsetX: -0.34,
  shelfOffsetY: -0.2,
  shelfOffsetZ: 0.12,
  shelfAngleY: -11,
  shelfAngleYManual: true,
  shelfOpacity: 1,
  shelfBgOpacity: 0.79,
  shelfAccentColor: '#ffffff',
  shelfDetailOffsetX: 0,
  shelfDetailOffsetY: 0,
  shelfDetailOffsetZ: 0,
  shelfDetailScale: 1.35,
  shelfDetailAngleX: 0,
  shelfDetailAngleY: -13,
  shelfDetailRowGap: 1,
  shelfDetailOpenDuration: 0.6,
  shelfDetailCloseDuration: 0.18,
  shelfDetailRowDuration: 0.72,
  shelfDetailIntroStrength: 1,
  shelfDetailParallax: 1,
  shelfSummonOpenDuration: 0.91,
  shelfSummonCloseDuration: 0.46,
  shelfSummonSlide: 1.9,
  shelfSummonStagger: 1,
  shelfSummonScale: 1,
  shelfSummonParallax: 1,
  shelfCameraEnterSpeed: 0.24,
  shelfCameraExitSpeed: 0.24,
  performanceBackground: 'release',
  performanceQuality: 'eco',
  foregroundFpsMode: 'vsync',
  memoryAutoTrimApp: true,
  memoryAutoTrimOnBackground: true,
  memoryAutoSystemTrim: true,
  memorySystemAutoElevate: true,
  memorySystemIntervalMin: 30,
  memorySystemThresholdPercent: 78,
  memorySystemMask: 29,
  memorySafetyRevision: 3,
  liveBackgroundKeep: false,
  cam: 'off',
  gesturePlayerActions: true,
  gestureHandOverlay: true,
  gestureSensitivity: 'balanced',
};
const VISUAL_PRESET_SCHEMA = 'skull-preset-v2';
const BASE_FOV = 45;
const STAGE_LYRIC_DISPLAY_MODES = { single: 1, dual: 1, triple: 1, cinema: 1, custom: 1 };
const STAGE_LYRIC_TRANSLATION_MODES = { off: 1, current: 1, dual: 1, multi: 1 };
const STAGE_LYRIC_MOTION_STYLES = { glass: 1, smooth: 1, float: 1, quick: 1, shine: 1, glitch: 1 };
function archiveNumber(raw, key, fallback, min, max) {
  var value = raw && raw[key] != null ? Number(raw[key]) : fallback;
  if (!isFinite(value)) value = fallback;
  return clampRange(value, min, max);
}

function archiveMode(raw, key, pattern, fallback) {
  var value = String(raw && raw[key] != null ? raw[key] : fallback);
  return pattern.test(value) ? value : fallback;
}

function archiveHasCameraState(raw) {
  if (!raw || typeof raw !== 'object') return false;
  if (raw.cameraViewSaved === true) return true;
  var keys = [
    'cameraViewMode',
    'cameraOrbitTheta',
    'cameraOrbitPhi',
    'cameraOrbitRadius',
    'cameraFreePositionX',
    'cameraFreePositionY',
    'cameraFreePositionZ',
    'cameraFreeYaw',
    'cameraFreePitch',
    'cameraFreeRoll',
    'cameraFreeFov'
  ];
  return keys.some(function (key) { return raw[key] != null; });
}

function archiveHasVisualRotationState(raw) {
  if (!raw || typeof raw !== 'object') return false;
  return raw.visualRotationSaved === true || raw.visualRotationX != null || raw.visualRotationY != null;
}

function normalizeFxArchiveSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  var savedPreset = clampRange(Number(raw.preset) || 0, 0, presetMeta.length - 1);
  if (savedPreset === 3 && raw.visualPresetSchema !== VISUAL_PRESET_SCHEMA) savedPreset = 5;
  var archiveShelfMode = archiveMode(raw, 'shelf', /^(off|side|stage)$/, fxDefaults.shelf);
  var archiveShelfPresence = archiveShelfMode === 'off' ? 'auto' : archiveMode(raw, 'shelfPresence', /^(auto|always)$/, fxDefaults.shelfPresence);
  var archiveShelfPinnedOpen = archiveShelfMode === 'side' && archiveShelfPresence === 'always' && raw.shelfPinnedOpen === true;
  var archiveCameraSaved = archiveHasCameraState(raw);
  var archiveVisualRotationSaved = archiveHasVisualRotationState(raw);
  return {
    visualPresetSchema: VISUAL_PRESET_SCHEMA,
    preset: savedPreset,
    intensity: archiveNumber(raw, 'intensity', fxDefaults.intensity, 0.2, 1.6),
    cinemaShake: archiveNumber(raw, 'cinemaShake', fxDefaults.cinemaShake, 0, 1.8),
    depth: archiveNumber(raw, 'depth', fxDefaults.depth, 0.2, 1.8),
    coverResolution: normalizeCoverResolution(raw.coverResolution),
    point: archiveNumber(raw, 'point', fxDefaults.point, 0.5, 2.2),
    speed: archiveNumber(raw, 'speed', fxDefaults.speed, 0.2, 2.5),
    twist: archiveNumber(raw, 'twist', fxDefaults.twist, 0, 0.6),
    color: archiveNumber(raw, 'color', fxDefaults.color, 0.5, 2.0),
    scatter: archiveNumber(raw, 'scatter', fxDefaults.scatter, 0, 0.5),
    bgFade: archiveNumber(raw, 'bgFade', fxDefaults.bgFade, 0, 1.2),
    bloomStrength: archiveNumber(raw, 'bloomStrength', fxDefaults.bloomStrength, 0, 1.6),
    lyricGlowStrength: archiveNumber(raw, 'lyricGlowStrength', fxDefaults.lyricGlowStrength, 0, 0.85),
    lyricBackgroundAdapt: archiveNumber(raw, 'lyricBackgroundAdapt', fxDefaults.lyricBackgroundAdapt, 0, 1),
    lyricScale: archiveNumber(raw, 'lyricScale', fxDefaults.lyricScale, 0.35, 1.65),
    lyricOffsetX: archiveNumber(raw, 'lyricOffsetX', fxDefaults.lyricOffsetX, -4.0, 4.0),
    lyricOffsetY: archiveNumber(raw, 'lyricOffsetY', fxDefaults.lyricOffsetY, -2.4, 2.7),
    lyricOffsetZ: archiveNumber(raw, 'lyricOffsetZ', fxDefaults.lyricOffsetZ, -3.2, 3.2),
    lyricTiltX: archiveNumber(raw, 'lyricTiltX', fxDefaults.lyricTiltX, -84, 84),
    lyricTiltY: archiveNumber(raw, 'lyricTiltY', fxDefaults.lyricTiltY, -84, 84),
    lyricCameraLock: !!raw.lyricCameraLock,
    lyricColorMode: raw.lyricColorMode === 'custom' ? 'custom' : 'auto',
    lyricColor: normalizeHexColor(raw.lyricColor || fxDefaults.lyricColor),
    lyricHighlightMode: raw.lyricHighlightMode === 'custom' ? 'custom' : 'auto',
    lyricHighlightColor: normalizeHexColor(raw.lyricHighlightColor || fxDefaults.lyricHighlightColor),
    lyricGlowLinked: raw.lyricGlowLinked !== false,
    lyricGlowColor: normalizeHexColor(raw.lyricGlowColor || fxDefaults.lyricGlowColor),
    lyricDisplayMode: normalizeLyricDisplayMode(raw.lyricDisplayMode || fxDefaults.lyricDisplayMode),
    lyricTranslationMode: normalizeLyricTranslationMode(raw.lyricTranslationMode || fxDefaults.lyricTranslationMode),
    lyricMotionStyle: normalizeLyricMotionStyle(raw.lyricMotionStyle || fxDefaults.lyricMotionStyle),
    lyricCustomLineCount: archiveNumber(raw, 'lyricCustomLineCount', fxDefaults.lyricCustomLineCount, 1, 10),
    lyricGlitchCameraBind: !!raw.lyricGlitchCameraBind,
    lyricGlitchIntensity: archiveNumber(raw, 'lyricGlitchIntensity', fxDefaults.lyricGlitchIntensity, 0, 1.5),
    lyricGlitchSlice: archiveNumber(raw, 'lyricGlitchSlice', fxDefaults.lyricGlitchSlice, 0, 1.4),
    lyricGlitchChroma: archiveNumber(raw, 'lyricGlitchChroma', fxDefaults.lyricGlitchChroma, 0, 1.6),
    lyricGlitchRate: archiveNumber(raw, 'lyricGlitchRate', fxDefaults.lyricGlitchRate, 0.45, 2.2),
    lyricGlitchJitter: archiveNumber(raw, 'lyricGlitchJitter', fxDefaults.lyricGlitchJitter, 0, 1.8),
    lyricContextOpacity: archiveNumber(raw, 'lyricContextOpacity', fxDefaults.lyricContextOpacity, 0.25, 1),
    lyricContextSpread: archiveNumber(raw, 'lyricContextSpread', fxDefaults.lyricContextSpread, 0.60, 2.40),
    lyricTranslationGap: archiveNumber(raw, 'lyricTranslationGap', fxDefaults.lyricTranslationGap, 0.28, 2.20),
    lyricTranslationScale: archiveNumber(raw, 'lyricTranslationScale', fxDefaults.lyricTranslationScale, 0.46, 1.12),
    lyricTranslationOpacity: archiveNumber(raw, 'lyricTranslationOpacity', fxDefaults.lyricTranslationOpacity, 0.20, 1),
    lyricEdgeFade: archiveNumber(raw, 'lyricEdgeFade', fxDefaults.lyricEdgeFade, 0, 1),
    lyricMotionSoftness: archiveNumber(raw, 'lyricMotionSoftness', fxDefaults.lyricMotionSoftness, 0.15, 1.2),
    lyricFont: normalizeLyricFontKey(raw.lyricFont),
    lyricLetterSpacing: archiveNumber(raw, 'lyricLetterSpacing', fxDefaults.lyricLetterSpacing, -0.04, 0.18),
    lyricLineHeight: archiveNumber(raw, 'lyricLineHeight', fxDefaults.lyricLineHeight, 0.72, 1.80),
    lyricWeight: archiveNumber(raw, 'lyricWeight', fxDefaults.lyricWeight, 500, 900),
    lyricTextureClarity: normalizeLyricTextureClarity(raw.lyricTextureClarity),
    lyricLiveViewportFit: raw.lyricLiveViewportFit !== false,
    lyricContextHighQuality: raw.lyricContextHighQuality !== false,
    lyricBackdropAdapt: raw.lyricBackdropAdapt !== false,
    coverBackdropAdapt: raw.coverBackdropAdapt !== false,
    visualTintMode: raw.visualTintMode === 'custom' ? 'custom' : 'auto',
    visualTintColor: normalizeHexColor(raw.visualTintColor || fxDefaults.visualTintColor),
    uiAccentColor: normalizeHexColor(raw.uiAccentColor || fxDefaults.uiAccentColor, fxDefaults.uiAccentColor),
    homeAccentColor: normalizeHexColor(raw.homeAccentColor || fxDefaults.homeAccentColor, fxDefaults.homeAccentColor),
    homeIconColor: normalizeHexColor(raw.homeIconColor || fxDefaults.homeIconColor, fxDefaults.homeIconColor),
    visualIconColor: normalizeHexColor(raw.visualIconColor || fxDefaults.visualIconColor, fxDefaults.visualIconColor),
    backgroundColorMode: raw.backgroundColorMode === 'custom' || raw.backgroundColorCustom ? 'custom' : 'cover',
    backgroundColor: normalizeHexColor(raw.backgroundColor || fxDefaults.backgroundColor, fxDefaults.backgroundColor),
    backgroundOpacity: archiveNumber(raw, 'backgroundOpacity', fxDefaults.backgroundOpacity, 0, 1),
    backgroundAlbumCover: raw.backgroundAlbumCover === true,
    backgroundMediaCropX: archiveNumber(raw, 'backgroundMediaCropX', fxDefaults.backgroundMediaCropX, 0, 100),
    backgroundMediaCropY: archiveNumber(raw, 'backgroundMediaCropY', fxDefaults.backgroundMediaCropY, 0, 100),
    backgroundMediaZoom: archiveNumber(raw, 'backgroundMediaZoom', fxDefaults.backgroundMediaZoom, 1, 2.8),
    windowBackgroundOpacity: archiveNumber(raw, 'windowBackgroundOpacity', fxDefaults.windowBackgroundOpacity, 0, 1),
    backgroundGlassOpacity: archiveNumber(raw, 'backgroundGlassOpacity', fxDefaults.backgroundGlassOpacity, 0, 1),
    controlGlassChromaticOffset: archiveNumber(raw, 'controlGlassChromaticOffset', fxDefaults.controlGlassChromaticOffset, 30, 140),
    playlistPanelGlassBlur: archiveNumber(raw, 'playlistPanelGlassBlur', fxDefaults.playlistPanelGlassBlur, 14, 60),
    playlistPanelGlassDensity: archiveNumber(raw, 'playlistPanelGlassDensity', fxDefaults.playlistPanelGlassDensity, 0.55, 1),
    playlistPanelOpenDuration: archiveNumber(raw, 'playlistPanelOpenDuration', fxDefaults.playlistPanelOpenDuration, 0.08, 0.72),
    playlistPanelCloseDuration: archiveNumber(raw, 'playlistPanelCloseDuration', fxDefaults.playlistPanelCloseDuration, 0.06, 0.48),
    backgroundColorCustom: raw.backgroundColorMode === 'custom' || !!raw.backgroundColorCustom,
    floatLayer: !!raw.floatLayer,
    cinema: raw.cinema !== false,
    edge: !!raw.edge,
    aiDepth: !!raw.aiDepth,
    bloom: !!raw.bloom,
    lyricGlow: raw.lyricGlow !== false,
    lyricGlowBeat: raw.lyricGlowBeat !== false,
    lyricGlowParticles: !!raw.lyricGlowParticles,
    lyricVerticalFloat: raw.lyricVerticalFloat !== false,
    backgroundStarRiver: raw.backgroundStarRiver !== false,
    lyricPauseHold: raw.lyricPauseHold !== false,
    desktopLyrics: !!raw.desktopLyrics,
    desktopLyricsSize: archiveNumber(raw, 'desktopLyricsSize', fxDefaults.desktopLyricsSize, 0.72, 1.55),
    desktopLyricsOpacity: archiveNumber(raw, 'desktopLyricsOpacity', fxDefaults.desktopLyricsOpacity, 0.28, 1),
    desktopLyricsY: archiveNumber(raw, 'desktopLyricsY', fxDefaults.desktopLyricsY, 0.08, 0.92),
    desktopLyricsClickThrough: raw.desktopLyricsClickThrough === true,
    desktopLyricsCinema: raw.desktopLyricsCinema !== false,
    desktopLyricsHighlight: raw.desktopLyricsHighlight === true,
    desktopLyricsFps: normalizeDesktopLyricsFps(Object.prototype.hasOwnProperty.call(raw, 'desktopLyricsFps') ? raw.desktopLyricsFps : fxDefaults.desktopLyricsFps),
    performanceBackground: normalizePerformanceBackgroundMode(raw.performanceBackground, raw.liveBackgroundKeep === true),
    performanceQuality: normalizePerformanceQuality(raw.performanceQuality),
    foregroundFpsMode: normalizeForegroundFpsMode(raw.foregroundFpsMode === 'adaptive' ? 'vsync' : raw.foregroundFpsMode),
    memoryAutoTrimApp: raw.memoryAutoTrimApp !== false,
    memoryAutoTrimOnBackground: raw.memoryAutoTrimOnBackground !== false,
    memoryAutoSystemTrim: raw.memoryAutoSystemTrim === true,
    memorySystemAutoElevate: raw.memorySystemAutoElevate === true,
    memorySystemIntervalMin: archiveNumber(raw, 'memorySystemIntervalMin', fxDefaults.memorySystemIntervalMin, 5, 180),
    memorySystemThresholdPercent: archiveNumber(raw, 'memorySystemThresholdPercent', fxDefaults.memorySystemThresholdPercent, 50, 98),
    memorySystemMask: archiveNumber(raw, 'memorySystemMask', fxDefaults.memorySystemMask, 1, 29),
    memorySafetyRevision: fxDefaults.memorySafetyRevision,
    liveBackgroundKeep: normalizePerformanceBackgroundMode(raw.performanceBackground, raw.liveBackgroundKeep === true) === 'keep',
    sonicGroundAmplitude: archiveNumber(raw, 'sonicGroundAmplitude', fxDefaults.sonicGroundAmplitude, 0, 100),
    sonicGroundMotionSpeed: archiveNumber(raw, 'sonicGroundMotionSpeed', fxDefaults.sonicGroundMotionSpeed, 0, 100),
    sonicGroundDensity: archiveNumber(raw, 'sonicGroundDensity', fxDefaults.sonicGroundDensity, 0, 100),
    sonicGroundRange: archiveNumber(raw, 'sonicGroundRange', fxDefaults.sonicGroundRange, 0, 100),
    sonicGroundLower: archiveNumber(raw, 'sonicGroundLower', fxDefaults.sonicGroundLower, 0, 100),
    sonicGroundDepth: archiveNumber(raw, 'sonicGroundDepth', fxDefaults.sonicGroundDepth, 0, 100),
    sonicGroundAutoRotate: archiveNumber(raw, 'sonicGroundAutoRotate', fxDefaults.sonicGroundAutoRotate, 0, 100),
    sonicGroundColorMode: raw.sonicGroundColorMode === 'custom' ? 'custom' : 'cover',
    sonicGroundBaseColor: normalizeHexColor(raw.sonicGroundBaseColor || fxDefaults.sonicGroundBaseColor, fxDefaults.sonicGroundBaseColor),
    sonicGroundCoolColor: normalizeHexColor(raw.sonicGroundCoolColor || fxDefaults.sonicGroundCoolColor, fxDefaults.sonicGroundCoolColor),
    sonicGroundWarmColor: normalizeHexColor(raw.sonicGroundWarmColor || fxDefaults.sonicGroundWarmColor, fxDefaults.sonicGroundWarmColor),
    sonicGroundAccentColor: normalizeHexColor(raw.sonicGroundAccentColor || fxDefaults.sonicGroundAccentColor, fxDefaults.sonicGroundAccentColor),
    sonicGroundGlow: archiveNumber(raw, 'sonicGroundGlow', fxDefaults.sonicGroundGlow, 0, 100),
    sonicGroundSubBass: archiveNumber(raw, 'sonicGroundSubBass', fxDefaults.sonicGroundSubBass, 0, 100),
    sonicGroundBass: archiveNumber(raw, 'sonicGroundBass', fxDefaults.sonicGroundBass, 0, 100),
    sonicGroundLowMid: archiveNumber(raw, 'sonicGroundLowMid', fxDefaults.sonicGroundLowMid, 0, 100),
    sonicGroundMid: archiveNumber(raw, 'sonicGroundMid', fxDefaults.sonicGroundMid, 0, 100),
    sonicGroundHighMid: archiveNumber(raw, 'sonicGroundHighMid', fxDefaults.sonicGroundHighMid, 0, 100),
    sonicGroundPresence: archiveNumber(raw, 'sonicGroundPresence', fxDefaults.sonicGroundPresence, 0, 100),
    sonicGroundBrilliance: archiveNumber(raw, 'sonicGroundBrilliance', fxDefaults.sonicGroundBrilliance, 0, 100),
    sonicGroundAir: archiveNumber(raw, 'sonicGroundAir', fxDefaults.sonicGroundAir, 0, 100),
    sonicGroundFloatingEnabled: raw.sonicGroundFloatingEnabled !== false,
    sonicGroundFloatingIntensity: archiveNumber(raw, 'sonicGroundFloatingIntensity', fxDefaults.sonicGroundFloatingIntensity, 0, 100),
    sonicGroundFloatingMinSize: archiveNumber(raw, 'sonicGroundFloatingMinSize', fxDefaults.sonicGroundFloatingMinSize, 0, 100),
    sonicGroundFloatingMaxSize: archiveNumber(raw, 'sonicGroundFloatingMaxSize', fxDefaults.sonicGroundFloatingMaxSize, 0, 100),
    sonicGroundFloatingSpeed: archiveNumber(raw, 'sonicGroundFloatingSpeed', fxDefaults.sonicGroundFloatingSpeed, 0, 100),
    sonicGroundFloatingCount: archiveNumber(raw, 'sonicGroundFloatingCount', fxDefaults.sonicGroundFloatingCount, 0, 100),
    sonicAudioMonitorEnabled: raw.sonicAudioMonitorEnabled !== false,
    sonicAudioAutoTrack: raw.sonicAudioAutoTrack !== false,
    sonicAudioSensitivity: archiveNumber(raw, 'sonicAudioSensitivity', fxDefaults.sonicAudioSensitivity, 0, 100),
    sonicAudioBandStart: archiveNumber(raw, 'sonicAudioBandStart', fxDefaults.sonicAudioBandStart, 0, 510),
    sonicAudioBandEnd: archiveNumber(raw, 'sonicAudioBandEnd', fxDefaults.sonicAudioBandEnd, 2, 512),
    sonicAudioThreshold: archiveNumber(raw, 'sonicAudioThreshold', fxDefaults.sonicAudioThreshold, 0, 100),
    sonicAudioPulseStrength: archiveNumber(raw, 'sonicAudioPulseStrength', fxDefaults.sonicAudioPulseStrength, 0, 100),
    sonicWorkshopInputGain: archiveNumber(raw, 'sonicWorkshopInputGain', fxDefaults.sonicWorkshopInputGain, 40, 100),
    sonicWorkshopAudioIntensity: archiveNumber(raw, 'sonicWorkshopAudioIntensity', fxDefaults.sonicWorkshopAudioIntensity, 0.3, 2.5),
    sonicWorkshopResponseRange: archiveNumber(raw, 'sonicWorkshopResponseRange', fxDefaults.sonicWorkshopResponseRange, 0.3, 2),
    sonicWorkshopPeakIntensity: archiveNumber(raw, 'sonicWorkshopPeakIntensity', fxDefaults.sonicWorkshopPeakIntensity, 0, 1.4),
    sonicWorkshopColorMode: raw.sonicWorkshopColorMode === 'custom' ? 'custom' : 'cover',
    sonicWorkshopTheme: archiveMode(raw, 'sonicWorkshopTheme', /^(coral-mirage|ocean-deep|arctic-blue|arctic-aurora|emerald-forest|cyber-forest|minimal-mono|minimal-monochrome|neon-tokyo|golden-hour|ember-fire|crimson|crimson-sunset|aurora|violet-dream)$/, fxDefaults.sonicWorkshopTheme),
    sonicWorkshopCustomColor: normalizeHexColor(raw.sonicWorkshopCustomColor || fxDefaults.sonicWorkshopCustomColor || '#cb6c89', fxDefaults.sonicWorkshopCustomColor || '#cb6c89'),
    sonicWorkshopBaseColorMode: raw.sonicWorkshopBaseColorMode === 'custom' ? 'custom' : 'cover',
    sonicWorkshopBaseColor: normalizeHexColor(raw.sonicWorkshopBaseColor || fxDefaults.sonicWorkshopBaseColor || '#16060f', fxDefaults.sonicWorkshopBaseColor || '#16060f'),
    sonicWorkshopWarmColorMode: raw.sonicWorkshopWarmColorMode === 'custom' ? 'custom' : 'cover',
    sonicWorkshopWarmColor: normalizeHexColor(raw.sonicWorkshopWarmColor || fxDefaults.sonicWorkshopWarmColor || '#cb6c89', fxDefaults.sonicWorkshopWarmColor || '#cb6c89'),
    sonicWorkshopCoolColorMode: raw.sonicWorkshopCoolColorMode === 'custom' ? 'custom' : 'cover',
    sonicWorkshopCoolColor: normalizeHexColor(raw.sonicWorkshopCoolColor || fxDefaults.sonicWorkshopCoolColor || '#99c4ff', fxDefaults.sonicWorkshopCoolColor || '#99c4ff'),
    sonicWorkshopRippleColorMode: raw.sonicWorkshopRippleColorMode === 'custom' ? 'custom' : 'cover',
    sonicWorkshopRippleColor: normalizeHexColor(raw.sonicWorkshopRippleColor || fxDefaults.sonicWorkshopRippleColor || '#f8d8ff', fxDefaults.sonicWorkshopRippleColor || '#f8d8ff'),
    sonicWorkshopPeakColorMode: raw.sonicWorkshopPeakColorMode === 'custom' ? 'custom' : 'cover',
    sonicWorkshopPeakColor: normalizeHexColor(raw.sonicWorkshopPeakColor || fxDefaults.sonicWorkshopPeakColor || '#99c4ff', fxDefaults.sonicWorkshopPeakColor || '#99c4ff'),
    particleLyrics: raw.particleLyrics !== false,
    backCover: !!raw.backCover,
    shelf: archiveShelfMode,
    shelfPinnedOpen: archiveShelfPinnedOpen,
    shelfCameraMode: archiveMode(raw, 'shelfCameraMode', /^(dynamic|static)$/, fxDefaults.shelfCameraMode),
    shelfPresence: archiveShelfPresence,
    shelfShowPodcasts: raw.shelfShowPodcasts !== false,
    shelfMergeCollections: raw.shelfMergeCollections === true,
    shelfSize: archiveNumber(raw, 'shelfSize', fxDefaults.shelfSize, 0.65, 1.45),
    shelfOffsetX: archiveNumber(raw, 'shelfOffsetX', fxDefaults.shelfOffsetX, -1.2, 1.2),
    shelfOffsetY: archiveNumber(raw, 'shelfOffsetY', fxDefaults.shelfOffsetY, -0.9, 0.9),
    shelfOffsetZ: archiveNumber(raw, 'shelfOffsetZ', fxDefaults.shelfOffsetZ, -0.9, 0.9),
    shelfAngleY: archiveNumber(raw, 'shelfAngleY', fxDefaults.shelfAngleY, -30, 30),
    shelfAngleYManual: raw.shelfAngleYManual === true,
    shelfOpacity: archiveNumber(raw, 'shelfOpacity', fxDefaults.shelfOpacity, 0.25, 1),
    shelfBgOpacity: archiveNumber(raw, 'shelfBgOpacity', fxDefaults.shelfBgOpacity, 0.25, 0.98),
    shelfAccentColor: normalizeHexColor(raw.shelfAccentColor || fxDefaults.shelfAccentColor, fxDefaults.shelfAccentColor),
    shelfDetailOffsetX: archiveNumber(raw, 'shelfDetailOffsetX', fxDefaults.shelfDetailOffsetX, -4.8, 4.8),
    shelfDetailOffsetY: archiveNumber(raw, 'shelfDetailOffsetY', fxDefaults.shelfDetailOffsetY, -3.6, 3.6),
    shelfDetailOffsetZ: archiveNumber(raw, 'shelfDetailOffsetZ', fxDefaults.shelfDetailOffsetZ, -3.6, 3.6),
    shelfDetailScale: archiveNumber(raw, 'shelfDetailScale', fxDefaults.shelfDetailScale, 0.72, 1.35),
    shelfDetailAngleX: archiveNumber(raw, 'shelfDetailAngleX', fxDefaults.shelfDetailAngleX, -24, 24),
    shelfDetailAngleY: archiveNumber(raw, 'shelfDetailAngleY', fxDefaults.shelfDetailAngleY, -28, 28),
    shelfDetailRowGap: archiveNumber(raw, 'shelfDetailRowGap', fxDefaults.shelfDetailRowGap, 0.72, 1.32),
    shelfDetailOpenDuration: archiveNumber(raw, 'shelfDetailOpenDuration', fxDefaults.shelfDetailOpenDuration, 0.12, 1.2),
    shelfDetailCloseDuration: archiveNumber(raw, 'shelfDetailCloseDuration', fxDefaults.shelfDetailCloseDuration, 0.08, 0.8),
    shelfDetailRowDuration: archiveNumber(raw, 'shelfDetailRowDuration', fxDefaults.shelfDetailRowDuration, 0.16, 1.6),
    shelfDetailIntroStrength: archiveNumber(raw, 'shelfDetailIntroStrength', fxDefaults.shelfDetailIntroStrength, 0, 1.8),
    shelfDetailParallax: archiveNumber(raw, 'shelfDetailParallax', fxDefaults.shelfDetailParallax, 0, 1.8),
    shelfSummonOpenDuration: archiveNumber(raw, 'shelfSummonOpenDuration', fxDefaults.shelfSummonOpenDuration, 0.08, 2),
    shelfSummonCloseDuration: archiveNumber(raw, 'shelfSummonCloseDuration', fxDefaults.shelfSummonCloseDuration, 0.08, 1.6),
    shelfSummonSlide: archiveNumber(raw, 'shelfSummonSlide', fxDefaults.shelfSummonSlide, 0, 4),
    shelfSummonStagger: archiveNumber(raw, 'shelfSummonStagger', fxDefaults.shelfSummonStagger, 0, 3),
    shelfSummonScale: archiveNumber(raw, 'shelfSummonScale', fxDefaults.shelfSummonScale, 0, 3),
    shelfSummonParallax: archiveNumber(raw, 'shelfSummonParallax', fxDefaults.shelfSummonParallax, 0, 2.5),
    shelfCameraEnterSpeed: archiveNumber(raw, 'shelfCameraEnterSpeed', fxDefaults.shelfCameraEnterSpeed, 0.2, 1.5),
    shelfCameraExitSpeed: archiveNumber(raw, 'shelfCameraExitSpeed', fxDefaults.shelfCameraExitSpeed, 0.2, 1.5),
    cam: archiveMode(raw, 'cam', /^(off|gesture)$/, fxDefaults.cam),
    gesturePlayerActions: raw.gesturePlayerActions !== false,
    gestureHandOverlay: raw.gestureHandOverlay !== false,
    gestureSensitivity: archiveMode(raw, 'gestureSensitivity', /^(steady|balanced|quick)$/, fxDefaults.gestureSensitivity),
    cameraViewSaved: archiveCameraSaved,
    cameraViewMode: archiveMode(raw, 'cameraViewMode', /^(orbit|free)$/, 'orbit'),
    cameraOrbitTheta: archiveNumber(raw, 'cameraOrbitTheta', 0, -Math.PI * 8, Math.PI * 8),
    cameraOrbitPhi: archiveNumber(raw, 'cameraOrbitPhi', 0.08, -Math.PI * 0.45, Math.PI * 0.45),
    cameraOrbitRadius: archiveNumber(raw, 'cameraOrbitRadius', 6.6, 2.4, 14.0),
    cameraFreePositionX: archiveNumber(raw, 'cameraFreePositionX', 0, -80, 80),
    cameraFreePositionY: archiveNumber(raw, 'cameraFreePositionY', 0, -80, 80),
    cameraFreePositionZ: archiveNumber(raw, 'cameraFreePositionZ', 6.6, -80, 80),
    cameraFreeYaw: archiveNumber(raw, 'cameraFreeYaw', 0, -Math.PI * 8, Math.PI * 8),
    cameraFreePitch: archiveNumber(raw, 'cameraFreePitch', 0, -Math.PI * 0.49, Math.PI * 0.49),
    cameraFreeRoll: archiveNumber(raw, 'cameraFreeRoll', 0, -Math.PI, Math.PI),
    cameraFreeFov: archiveNumber(raw, 'cameraFreeFov', BASE_FOV, 26, 72),
    visualRotationSaved: archiveVisualRotationSaved,
    visualRotationX: archiveNumber(raw, 'visualRotationX', 0, -Math.PI * 8, Math.PI * 8),
    visualRotationY: archiveNumber(raw, 'visualRotationY', 0, -Math.PI * 8, Math.PI * 8)
  };
}

function defaultUserFxArchiveName(index) {
  return '用户存档 ' + (Number(index) + 1);
}

function normalizeUserFxArchiveName(name, index) {
  name = String(name || '').replace(/\s+/g, ' ').trim();
  if (!name) name = defaultUserFxArchiveName(index);
  return name.slice(0, 28);
}

function userFxShareChecksum(text) {
  text = String(text || '');
  var hash = 2166136261;
  for (var i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(7, '0');
}

function bytesToBase64Url(bytes) {
  var binary = '';
  for (var i = 0; i < bytes.length; i += 0x8000) {
    var chunk = bytes.subarray(i, Math.min(i + 0x8000, bytes.length));
    for (var j = 0; j < chunk.length; j++) binary += String.fromCharCode(chunk[j]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(text) {
  text = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
  while (text.length % 4) text += '=';
  var binary = atob(text);
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function gzipUserFxShareText(text) {
  if (typeof CompressionStream !== 'function') return null;
  var stream = new Blob([String(text || '')]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzipUserFxShareText(bytes) {
  if (typeof DecompressionStream !== 'function') throw new Error('NO_DECOMPRESSION_STREAM');
  var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}

function userFxShareBaselineSnapshot() {
  var raw = null;
  try {
    raw = typeof clonePackagedDefaultFxSnapshot === 'function'
      ? clonePackagedDefaultFxSnapshot()
      : Object.assign({ visualPresetSchema: VISUAL_PRESET_SCHEMA }, fxDefaults || {});
  } catch (e) {
    raw = Object.assign({ visualPresetSchema: VISUAL_PRESET_SCHEMA }, fxDefaults || {});
  }
  return normalizeFxArchiveSnapshot(raw) || {};
}

function userFxShareValueEqual(a, b) {
  if (typeof a === 'number' || typeof b === 'number') {
    var na = Number(a);
    var nb = Number(b);
    return isFinite(na) && isFinite(nb) && Math.abs(na - nb) < 0.000001;
  }
  return a === b;
}

function compactUserFxArchiveSnapshot(snapshot) {
  var data = normalizeFxArchiveSnapshot(snapshot);
  if (!data) return null;
  var full = USER_FX_SHARE_KEYS.map(function (key) { return data[key]; });
  var base = userFxShareBaselineSnapshot();
  var delta = [];
  USER_FX_SHARE_KEYS.forEach(function (key, index) {
    if (!userFxShareValueEqual(data[key], base[key])) delta.push(index, data[key]);
  });
  var compactDelta = [USER_FX_SHARE_COMPACT_DELTA, delta];
  var compactFull = [USER_FX_SHARE_COMPACT_FULL, full];
  return JSON.stringify(compactDelta).length <= JSON.stringify(compactFull).length ? compactDelta : compactFull;
}

function expandUserFxArchiveSnapshot(compact) {
  if (!Array.isArray(compact)) return null;
  var mode = typeof compact[0] === 'string' ? compact[0] : USER_FX_SHARE_COMPACT_FULL;
  var values = typeof compact[0] === 'string' ? compact[1] : compact;
  if (!Array.isArray(values)) return null;
  var raw = mode === USER_FX_SHARE_COMPACT_DELTA ? userFxShareBaselineSnapshot() : {};
  if (mode === USER_FX_SHARE_COMPACT_DELTA) {
    for (var i = 0; i < values.length - 1; i += 2) {
      var deltaIndex = Math.floor(Number(values[i]));
      if (deltaIndex >= 0 && deltaIndex < USER_FX_SHARE_KEYS.length) raw[USER_FX_SHARE_KEYS[deltaIndex]] = values[i + 1];
    }
  } else {
    USER_FX_SHARE_KEYS.forEach(function (key, index) {
      if (index < values.length) raw[key] = values[index];
    });
  }
  return normalizeFxArchiveSnapshot(raw);
}

async function encodeUserFxArchiveShareCode(slot) {
  if (!slot || !slot.snapshot) throw new Error('EMPTY_ARCHIVE');
  var compact = compactUserFxArchiveSnapshot(slot.snapshot);
  if (!compact) throw new Error('INVALID_ARCHIVE');
  var payload = [USER_FX_ARCHIVE_SCHEMA, compact];
  var json = JSON.stringify(payload);
  var rawBytes = new TextEncoder().encode(json);
  var body = USER_FX_SHARE_CODEC_JSON + bytesToBase64Url(rawBytes);
  try {
    var zipped = await gzipUserFxShareText(json);
    if (zipped) {
      var zippedBody = USER_FX_SHARE_CODEC_GZIP + bytesToBase64Url(zipped);
      if (zippedBody.length < body.length) body = zippedBody;
    }
  } catch (e) {
  }
  var version = String(USER_FX_SHARE_VERSION);
  return USER_FX_SHARE_PREFIX + ':' + version + '.' + body + '.' + userFxShareChecksum(version + '.' + body);
}

function extractUserFxShareCode(text) {
  text = String(text || '').trim();
  var direct = text.replace(/\s+/g, '');
  if (/^MR2:[0-9]+\.[A-Za-z][A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(direct)) return direct;
  var match = text.match(/MR2:[0-9]+\.[A-Za-z][A-Za-z0-9_-]+\.[A-Za-z0-9]+/);
  return match ? match[0] : '';
}

async function decodeUserFxArchiveShareCode(text) {
  var code = extractUserFxShareCode(text);
  if (!code) throw new Error('INVALID_SHARE_CODE');
  var parts = code.slice((USER_FX_SHARE_PREFIX + ':').length).split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) throw new Error('INVALID_SHARE_CODE');
  var version = parts[0];
  var body = parts[1];
  var checksum = parts[2].toUpperCase();
  if (version !== String(USER_FX_SHARE_VERSION)) throw new Error('UNSUPPORTED_SHARE_VERSION');
  if (userFxShareChecksum(version + '.' + body) !== checksum) throw new Error('BAD_SHARE_CHECKSUM');
  var codec = body.charAt(0);
  var bytes = base64UrlToBytes(body.slice(1));
  var json = '';
  if (codec === USER_FX_SHARE_CODEC_GZIP) {
    json = await gunzipUserFxShareText(bytes);
  } else if (codec === USER_FX_SHARE_CODEC_JSON) {
    json = new TextDecoder().decode(bytes);
  } else {
    throw new Error('UNSUPPORTED_SHARE_CODEC');
  }
  var payload = JSON.parse(json);
  var archiveSchema = 0;
  var archiveName = '';
  var archiveSavedAt = Date.now();
  var compactSnapshot = null;
  if (Array.isArray(payload)) {
    archiveSchema = Number(payload[0]);
    if (Array.isArray(payload[1])) {
      compactSnapshot = payload[1];
    } else {
      archiveName = payload[1];
      compactSnapshot = payload[2];
    }
  } else if (payload && typeof payload === 'object') {
    archiveSchema = Number(payload.s);
    archiveName = payload.n;
    archiveSavedAt = Number(payload.a) || Date.now();
    compactSnapshot = payload.v;
  }
  if (!payload || archiveSchema !== USER_FX_ARCHIVE_SCHEMA) {
    throw new Error('INVALID_SHARE_PAYLOAD');
  }
  var snapshot = expandUserFxArchiveSnapshot(compactSnapshot);
  if (!snapshot) throw new Error('INVALID_SHARE_SNAPSHOT');
  return {
    name: normalizeUserFxArchiveName(archiveName || '短代码存档', userFxArchives.length),
    createdAt: Date.now(),
    savedAt: archiveSavedAt,
    snapshot: snapshot
  };
}

function normalizeForegroundFpsMode(value) {
  var mode = String(value || '').trim().toLowerCase();
  if (mode === 'vsync' || mode === 'adaptive') return mode;
  if (/^(45|60|75|90|120)$/.test(mode)) return mode;
  return fxDefaults.foregroundFpsMode || 'vsync';
}

function clampRange(v, min, max) { return Math.max(min, Math.min(max, v)); }

function normalizeCoverResolution(v) {
  return clampRange(Number(v) || 1, 0.75, 1.55);
}

function normalizePerformanceBackgroundMode(v, liveKeepFallback) {
  var value = String(v || '');
  if (value === 'keep' || liveKeepFallback === true) return 'keep';
  if (value === 'release') return 'release';
  return 'auto';
}

function normalizePerformanceQuality(v) {
  var value = String(v || '');
  return /^(eco|balanced|high|ultra)$/.test(value) ? value : fxDefaults.performanceQuality;
}

function normalizeLyricTextureClarity(v) {
  var value = Number(v);
  if (!isFinite(value)) value = Number(fxDefaults.lyricTextureClarity) || 1;
  // Compatibility with the short-lived 1 / 1.25 / 1.5 experiment.  New
  // archives store the user-facing raster multiplier directly as 1..4.
  if (Math.abs(value - 1.25) < 0.001) return 2;
  if (Math.abs(value - 1.5) < 0.001) return 4;
  return clampRange(Math.round(value), 1, 4);
}

function normalizeHexColor(value, fallback) {
  var hex = String(value || '').trim();
  if (/^#[0-9a-f]{3}$/i.test(hex)) {
    hex = '#' + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2) + hex.charAt(3) + hex.charAt(3);
  }
  fallback = /^#[0-9a-f]{6}$/i.test(String(fallback || '')) ? String(fallback).toLowerCase() : '#a9b8c8';
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : fallback;
}

function normalizeDesktopLyricsFps(value) {
  var n = Number(value);
  if (!isFinite(n) || n <= 0) return 0;
  if (n <= 26) return 24;
  if (n <= 45) return 30;
  if (n <= 90) return 60;
  return 120;
}

function builtinLyricFontKeyPattern() {
  return /^(sans|hei|song|bold-song|stone-song|kai-song|serif-en|gothic|editorial|humanist|round|mono|display)$/;
}

function customLyricFontKey(id) {
  id = String(id || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 32);
  return id ? ('custom:' + id) : '';
}

function customLyricFontIdFromKey(key) {
  var match = /^custom:([a-z0-9_-]{1,32})$/i.exec(String(key || ''));
  return match ? match[1] : '';
}

function customLyricFontRecordForKey(key) {
  var id = customLyricFontIdFromKey(key);
  if (!id || !Array.isArray(customLyricFonts)) return null;
  for (var i = 0; i < customLyricFonts.length; i++) {
    if (customLyricFonts[i] && customLyricFonts[i].id === id) return customLyricFonts[i];
  }
  return null;
}

function normalizeLyricFontKey(value) {
  value = String(value || 'sans');
  if (builtinLyricFontKeyPattern().test(value)) return value;
  if (customLyricFontIdFromKey(value)) return value;
  return 'sans';
}

function normalizeLyricDisplayMode(mode) {
  mode = String(mode || 'single');
  return STAGE_LYRIC_DISPLAY_MODES[mode] ? mode : 'single';
}

function normalizeLyricTranslationMode(mode) {
  mode = String(mode || 'off');
  return STAGE_LYRIC_TRANSLATION_MODES[mode] ? mode : 'off';
}

function normalizeLyricMotionStyle(style) {
  style = String(style || 'float');
  return STAGE_LYRIC_MOTION_STYLES[style] ? style : 'float';
}
return {normalize:normalizeFxArchiveSnapshot,baseline:userFxShareBaselineSnapshot,encode:encodeUserFxArchiveShareCode,decode:decodeUserFxArchiveShareCode,checksum:userFxShareChecksum,keys:USER_FX_SHARE_KEYS,presets:presetMeta,icons:presetIcons,order:presetDisplayOrder};
}
