import type { MediaServerPlaybackQuality, MediaServerPlaybackCompatibility, MediaServerCustomDeviceProfile } from '@/features/sources/playbackQuality'
export type StandardIconFamily = 'dark' | 'light' | 'invertedDark' | 'invertedLight'
export type StandardIconColor = 'Blue' | 'Green' | 'Orange' | 'Red' | 'Yellow'
export type AppIcon = StandardIconFamily | `${StandardIconFamily}${Exclude<StandardIconColor, 'Green'>}`
  | 'default' | 'amberCinema' | 'auroraPrism' | 'vinyl' | 'celadon' | 'porcelain'
export type Theme = 'system' | 'light' | 'dark'
export type AccentColor = 'amber' | 'blue' | 'emerald' | 'crimson' | 'violet' | 'rose' | 'teal' | 'gold'
export type Language = 'zh-CN' | 'en'
export interface ServerPlaybackSettings { quality: MediaServerPlaybackQuality; compatibility: MediaServerPlaybackCompatibility; customProfile: MediaServerCustomDeviceProfile }
export const defaultServerPlayback = (): ServerPlaybackSettings => ({ quality:'max', compatibility:'auto', customProfile:{Action:'add',DirectPlayProfiles:[],TranscodingProfiles:[]} })
export interface ProxySettings { mode: 'system'|'direct'|'custom'; url: string }
export type PlaybackSkipMode = 'off' | 'button' | 'auto'
export type PlaybackResumeMode = 'auto' | 'ask' | 'fromBeginning'
export interface PlaybackPreferences {
  seekForwardSeconds: number
  seekBackwardSeconds: number
  resumeOffsetSeconds: number
  resumeMode?: PlaybackResumeMode
  skipIntroSeconds: number
  skipOutroSeconds: number
  introSkipMode?: PlaybackSkipMode
  recapSkipMode?: PlaybackSkipMode
  outroSkipMode?: PlaybackSkipMode
  communitySegments: boolean
  plexTextSubtitles: boolean
  diskCache: boolean
  useSystemProxy?: boolean
  hardwareDecode: boolean
  dolbyPassthrough: boolean
  subtitleFont: string
  subtitleSize: number
  subtitleColor: string
  subtitlePosition: number
  audioDelay: number
  subtitleDelay: number
  autoHideSeconds: number
  playbackTitleMode: 'Show'|'Editable'|'Hidden'
  compactModeEnabled: boolean
  audioLanguage: string
  subtitleLanguage: string
  aiSubtitleEnabled?: boolean
  aiSubtitleTargetLang?: string
  aiSubtitleMode?: SubtitleTranslationMode
  aiSubtitleTranslatedOnTop?: boolean
  playerEngine?: 'mpv' | 'custom'
  customPlayerPath?: string
}
export const defaultPlaybackPreferences = (): PlaybackPreferences => ({
  seekForwardSeconds:5, seekBackwardSeconds:5, resumeOffsetSeconds:0, resumeMode:'auto',
  skipIntroSeconds:0, skipOutroSeconds:0, introSkipMode:'button', recapSkipMode:'button', outroSkipMode:'button',
  communitySegments:true, plexTextSubtitles:false,
  diskCache:false, useSystemProxy:false, hardwareDecode:true, dolbyPassthrough:false, subtitleFont:'', subtitleSize:55, subtitleColor:'#FFFFFF', subtitlePosition:100, audioDelay:0, subtitleDelay:0,
  autoHideSeconds:2.5, playbackTitleMode:'Show', compactModeEnabled:true, audioLanguage:'', subtitleLanguage:'',
  aiSubtitleEnabled:false, aiSubtitleTargetLang:'', aiSubtitleMode:'bilingual', aiSubtitleTranslatedOnTop:true,
  playerEngine:'mpv', customPlayerPath:''
})
export interface Settings {
  schemaVersion: 1
  revision: number
  theme: Theme
  accentColor?: AccentColor
  appIcon?: AppIcon
  language: Language
  metadataLanguage?: string
  preferOriginalLanguagePosters?: boolean
  sidebarCollapsed: boolean
  closeToTray: boolean
  launchAtLogin: boolean
  startHidden: boolean
  autoSign?: boolean
  libraryScanMinutes?: number
  nfoScrapingEnabled?: boolean
  proxy?: ProxySettings
  localMcpEnabled?: boolean
  localMcpPort?: number
  playbackPreferences?: PlaybackPreferences
  serverPlayback: ServerPlaybackSettings
}
export type SettingsPatch = Partial<Omit<Settings, 'schemaVersion' | 'revision' | 'playbackPreferences'>> & { playbackPreferences?: Partial<PlaybackPreferences> }
export interface AppError { code: string; message: string; retryable: boolean }
export interface RuntimeInfo {
  schemaVersion: 1
  platform: string
  dataDirectory: string
  version: string
  pendingOpen: OpenRequest[]
}
export interface AppUpdateInfo {
  currentVersion: string
  latestVersion: string
  hasUpdate: boolean
  canInstallInApp: boolean
  releaseUrl: string
  releaseNotes: string
  publishedAt: string
}
export interface AppUpdateProgress {
  stage: 'downloading' | 'installing' | 'restarting'
  downloaded: number
  total: number | null
  percent: number | null
}
export interface OpenRequest { kind: 'file' | 'deepLink'; value: string }
export interface PlayerProgress { schemaVersion: 1; sessionId: string; itemId: string; positionSeconds: number; durationSeconds: number; state: 'playing' | 'paused' | 'ended' }
export const defaultSettings = (): Settings => ({ schemaVersion: 1, revision: 0, theme: 'system', accentColor: 'amber', language: 'zh-CN', metadataLanguage:'zh-CN', preferOriginalLanguagePosters: false, sidebarCollapsed: false, closeToTray: true, launchAtLogin: false, startHidden: false, nfoScrapingEnabled: false, proxy: {mode:'system',url:''}, serverPlayback: defaultServerPlayback(), playbackPreferences: defaultPlaybackPreferences() })

export interface LocalSource { id: string; name: string; path: string }
export interface LocalEntry { id: string; name: string; relativePath: string; isDirectory: boolean; size: number; modified: number; playable: boolean }
export interface LocalListing { sourceId: string; relativePath: string; parentPath: string | null; scanExcluded?: boolean; entries: LocalEntry[] }
export interface PlayerTrack { id: number; kind: string; title: string; language: string; codec?: string; selected: boolean; width?: number; height?: number; albumart?: boolean }
export interface PlaybackStats {
  videoBitrate: number | null
  videoFps: number | null
  hardwareDecoder: string | null
  outputDroppedFrames: number | null
  decoderDroppedFrames: number | null
  avSyncSeconds: number | null
}
export type SubtitleTranslationMode = 'bilingual' | 'translatedOnly' | 'originalOnly'
export interface SubtitleTranslationState {
  status: 'idle' | 'extracting' | 'translating' | 'ready' | 'skipped' | 'error'
  mode: SubtitleTranslationMode
  sourceLang?: string | null
  targetLang?: string | null
  completedCues: number
  totalCues: number
  cached: boolean
  proRequired: boolean
  bilingualTrackId?: number | null
  translatedTrackId?: number | null
  originalTrackId?: number | null
  sourceTrackId?: number | null
  error?: string | null
}
export interface SubtitleTranslationResult {
  status: string
  reason?: string | null
  mode: SubtitleTranslationMode
  sourceLang: string
  targetLang: string
  cueCount: number
  cached: boolean
  bilingualTrackId?: number | null
  translatedTrackId?: number | null
  originalTrackId?: number | null
}
export interface SubtitleAiStatus {
  signedIn: boolean
  isPro: boolean
  providerMode: string
}
export type PlaybackSource = 'media_server' | 'nas' | 'cloud' | 'local' | 'web' | 'unknown'

export interface PlayerSnapshot {
  schemaVersion: 1; sessionId: string; itemId: string; sourceId: string; title: string; displayPath?: string
  // Optional for old native snapshots and preview fixtures; never infer from a title/path.
  playbackSource?: PlaybackSource
  nativeFailureHandled?: boolean
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error'
  position: number; duration: number; bufferedPosition?: number; cachedRanges?: [number, number][]; buffering?: boolean; volume: number; audioOutputFormat?: string | null; speed: number; tracks: PlayerTrack[]
  videoReady?: boolean; videoWidth: number; videoHeight: number; queueIndex: number; queueLength: number; queue?: {itemId: string; title: string}[]
  queueRevision?: string
  queueRecoverable?: boolean
  timelineRevision?: number
  cloudQuality?: string | null
  serverMediaSourceId?: string | null
  serverPlayback?: {
    mediaSourceId: string
    playSessionId: string
    playMethod: string
    tracks?: { kind: 'Audio' | 'Subtitle'; index: number; label: string }[]
    audioStreamIndex?: number | null
    subtitleStreamIndex?: number | null
  } | null
  chapters?: { start: number; title: string }[]
  captions?: { primary: string; secondary: string; secondaryId: number; primaryBilingual?: [string, string] }
  subtitleTranslation?: SubtitleTranslationState | null
  resumedFrom?: number | null
  error: string | null; runtime: string; engineVersion?: string; embedded: boolean; sequence: number
}

export interface AccountSyncStatus {
  signedIn: boolean
  email: string
  userId: string | null
  hasLocalDek: boolean
  localSourceCount: number
  localMediaCount: number
  cloudExists: boolean
  revision: number
  hasRollback: boolean
  cloudSourceCount: number
  cloudMediaCount: number
  devicePlatform: string | null
  committedAt: string | null
  usedBytes: number
  maxSnapshotBytes: number
  hasPassphrase: boolean
  hasRecoveryEnvelope: boolean
}

export interface AccountSyncUnlockResult {
  keyVersion: number
}

export interface AccountSyncPreparedRecovery {
  id: string
  userId: string
  recoveryKey: string
}

export interface AccountSyncUploadResult {
  snapshotId: string
  revision: number
  sourceCount: number
  mediaWorkCount: number
  recoveryKeyCreated: string | null
}

export interface AccountSyncFavoriteFolder {
  sourceId: string
  path: string
  name: string
  local: boolean
}

export interface AccountSyncRestoreResult {
  snapshotId: string
  revision: number
  sourceCount: number
  mediaWorkCount: number
  musicTrackCount?: number
  favoriteFolders?: AccountSyncFavoriteFolder[]
}

export interface AccountSyncRollbackResult {
  snapshotId: string
  revision: number
  hasRollback: boolean
}
export interface MigrationReport { applied: boolean; sourceCount: number; positionCount: number; mediaCount?: number; backupId?: string|null; preferences?:Record<string,string> }
export interface RefreshRequest { accessDenied?: boolean; requestId: string; sourceId: string; accountId: string; fileId: string }
