export {}

declare global {
  // eslint-disable-next-line no-unused-vars
  interface Window {
    Go: any
    require: any
    Electron: any
    openDatabase: any
    WebStartupLock: (action: 'status' | 'unlock' | 'save' | 'disable' | 'system-unlock' | 'system-setting', current?: string, next?: string | boolean) => Promise<{ ok?: boolean; enabled?: boolean; locked?: boolean; systemUnlockAvailable?: boolean; systemUnlockEnabled?: boolean }>
    WebGetAppIcon?: () => Promise<import('../shared/appIcons').DesktopAppIcon>
    WebSetAppIcon?: (icon: import('../shared/appIcons').DesktopAppIcon) => Promise<import('../shared/appIcons').DesktopAppIcon>
    WebIsE2E: boolean
    WebE2EAllowTransfers: boolean
    WebE2EStartupDiagnostics?: () => Array<{ provider: string; reason: string; httpStatus?: number }>
    WebE2ESeedCloudAccounts?: (accounts: unknown[], defaultUserId: string) => Promise<void>
    WebRelaunchAria: () => Promise<number>
    platform: string
    WebReadMusicLocal?: (input: { url: string; offset?: number; length?: number; version?: string }) => Promise<{ size: number; version: string; base64?: string }>
    WebReadMusicHead?: (input: { url: string; headers?: Record<string, string> }) => Promise<{ base64?: string; error?: boolean; status?: number; retryAfter?: string }>
    WebGetPathForFile: (file: File) => string
    WinMsg: any
    postdataFunc: any
    Prism: any
    WebUserToken: any
    WebToElectron: any
    WebToWindow: any
    WebClearCache: any
    WebRelaunch: any
    WebGetCookies: any
    WebQuarkAccountInfo: any
    WebQuarkFileList: any
    WebSetCookies: any
    WebClearCookies: any
    WebSaveTheme: any
    WebShutDown: any
    WebOpenWindow: any
    WebOpenLyric: () => void
    WebSendLyric: (data: any) => void
    WebCloseLyric: () => void
    WebConfigureGlobalHotkeys: (data: any) => Promise<any>
    WebOnGlobalHotkey: (callback: (data: any) => void) => (() => void)
    WebOpenUrl: any
    WebShowOpenDialogSync: any
    WebShowOpenDialog: (config: Electron.OpenDialogOptions) => Promise<string[]>
    WebShowItemInFolder: any
    WebExecSync: any
    WebSpawnSync: any
    WebPlatformSync: any
    AutoUpdateGetState?: () => Promise<any>
    AutoUpdateCheck?: (force?: boolean) => Promise<any>
    AutoUpdateDownload?: () => Promise<any>
    AutoUpdateAcknowledge?: () => Promise<any>
    AutoUpdateInstall?: () => Promise<boolean>
    AutoUpdateOnStateChanged?: (callback: (state: any) => void) => () => void
    UploadPort: any
    DownloadPort: any
    MainPort: any
    MainProxyServer: any
    MainProxyHost: any
    MainProxyPort: any
    WinMsgToUpload: any
    WinMsgToDownload: any
    WinMsgToMain: any
    IsMainPage: boolean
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
    speedLimte: number
    WebSetProgressBar: any
    TvBoxInvoke: (channel: string, data: unknown) => Promise<unknown>
    ReedyInvoke: (channel: string, ...args: any[]) => Promise<any>
    DocumentReadingExtractPdf: (input: { url: string; headers?: Record<string, string> }, onProgress?: (progress: { phase: 'download' | 'parsing'; current: number; total?: number }) => void) => Promise<any>
    onExternalDownloadOpen: (callback: (payload: string) => void) => void
    onExternalFileOpen: (callback: (payload: { filePath: string; fileUrl: string }) => void) => void
    MsImageCacheSyncConfig: any
    MsImageCacheStats: () => Promise<{ totalBytes: number; servers: unknown[] }>
    MsImageCacheClear: (serverId?: string) => Promise<{ cleared: number }>
  }
}
