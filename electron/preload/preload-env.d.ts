/* eslint-disable no-unused-vars */
declare namespace NodeJS {
  interface ProcessEnv {
    NODE_ENV: 'development' | 'production'
    readonly VITE_DEV_SERVER_HOST: string
    readonly VITE_DEV_SERVER_PORT: string
  }
}
declare interface Window {
  Electron: any
  platform: any
  WebGetAppIcon?: () => Promise<import('../../shared/appIcons').DesktopAppIcon>
  WebSetAppIcon?: (icon: import('../../shared/appIcons').DesktopAppIcon) => Promise<import('../../shared/appIcons').DesktopAppIcon>
  WebStartupLock: (action: 'status' | 'unlock' | 'save' | 'disable' | 'system-unlock' | 'system-setting', current?: string, next?: string | boolean) => Promise<{ ok?: boolean; enabled?: boolean; locked?: boolean; systemUnlockAvailable?: boolean; systemUnlockEnabled?: boolean }>
  WebIsE2E: boolean
  WebE2EAllowTransfers: boolean
  WebReadMusicLocal?: (input: { url: string; offset?: number; length?: number; version?: string }) => Promise<{ size: number; version: string; base64?: string }>
    WebReadMusicHead?: (input: { url: string; headers?: Record<string, string> }) => Promise<{ base64?: string; error?: boolean; status?: number; retryAfter?: string }>
  WebGetPathForFile: (file: File) => string
  WinMsg: any
  WebToElectron: any
  WebToWindow: any
  WebToElectronCB: any
  WebSpawnSync: any
  WebExecSync: any
  WebShowOpenDialogSync: any
  WebShowOpenDialog: (config: Electron.OpenDialogOptions) => Promise<string[]>
  WebShowSaveDialogSync: any
  WebShowItemInFolder: any
  WebPlatformSync: any
  WebClearCookies: any
  WebClearCache: any
  WebUserToken: any
  WebSaveTheme: any
  WebReload: any
  WebRelaunch: any
  WebRelaunchAria: () => Promise<number>
  AutoUpdateGetState: () => Promise<any>
  AutoUpdateCheck: (force?: boolean) => Promise<any>
  AutoUpdateDownload: () => Promise<any>
  AutoUpdateAcknowledge: () => Promise<any>
  AutoUpdateInstall: () => Promise<boolean>
  AutoUpdateOnStateChanged: (callback: (state: any) => void) => () => void
  WebSetProgressBar: any
  WebGetCookies: any
  WebQuarkAccountInfo: any
  WebQuarkFileList: any
  WebQuarkDownloadUrl: any
  WebSetCookies: any
  WebOpenWindow: any
  onExternalFileOpen: (callback: (payload: { filePath: string; fileUrl: string }) => void) => void
  WebOpenLyric: any
  WebSendLyric: any
  WebCloseLyric: any
  WebConfigureGlobalHotkeys: any
  WebOnGlobalHotkey: any
  WebOpenUrl: any
  WebShutDown: any
  WebSetProxy: any
  WebMpvEmbeddedCapability: () => Promise<any>
  WebMusicAudioCapability: () => Promise<{ available: boolean }>
    WebMusicAudioLoad: (data: any) => Promise<any>
    WebMusicAudioControl: (data: any) => Promise<any>
    WebMusicAudioStatus: () => Promise<any>
    WebMpvEmbeddedLoad: (data: any) => Promise<any>
  WebMpvEmbeddedControl: (data: any) => Promise<any>
  WebMpvEmbeddedStatus: () => Promise<any>
    WebSeekThumbnail: (data: { url: string; headers?: Record<string, string>; time: number }) => Promise<string | null>
    WebCancelSeekThumbnail: () => void
    WebLocalVideoPreview?: (data: { path: string }) => Promise<{ thumbnail: string; duration: number; height: number; hdr: boolean } | null>
  WebMpvSharedTextureCapability: () => { available: boolean; platform: string; reason?: string }
  WebMpvSharedTexture: {
    onStatus?: (callback: (status: any) => void) => void
    removeStatusListener?: () => void
    isAvailable: () => boolean
    onFrame: (callback: (videoFrame: VideoFrame, index: number) => void) => void
    onSoftwareFrame: (callback: (pixels: Uint8Array, width: number, height: number, index: number, transformed?: boolean) => void) => void
    removeSoftwareFrameListener: () => void
    removeFrameListener: () => void
    onClear: (callback: () => void) => void
    removeClearListener: () => void
  }
  MsImageCacheSyncConfig: any
  MsImageCacheStats: () => Promise<{ totalBytes: number; servers: unknown[] }>
  MsImageCacheClear: (serverId?: string) => Promise<{ cleared: number }>
  TvBoxInvoke: (channel: string, data?: unknown) => Promise<unknown>
  IsMainPage: boolean
  onExternalDownloadOpen: (callback: (payload: string) => void) => void
}
