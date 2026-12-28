import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { AppError, PlayerSnapshot, RuntimeInfo, Settings, SettingsPatch } from './contracts'

export const isNative = () => isTauri()
export function asAppError(error: unknown): AppError {
  if (error && typeof error === 'object' && 'code' in error && 'message' in error) return error as AppError
  if (error instanceof Error && error.message) return { code: 'NATIVE_ERROR', message: error.message, retryable: false }
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string' && (error as { message: string }).message) {
    return { code: 'NATIVE_ERROR', message: (error as { message: string }).message, retryable: false }
  }
  const raw = typeof error === 'string' ? error : error instanceof Error ? error.message : String(error)
  return { code: 'NATIVE_ERROR', message: raw && raw !== '[object Object]' ? raw : '操作失败，请稍后重试', retryable: false }
}
// Only pass a fixed provider name, random attempt ID, and an allowlisted failure code.
const mediaServerSourceAddFailureCodes: ReadonlySet<string> = new Set([
  'LOGIN_BUSY',
  'LOGIN_BAD_REQUEST',
  'LOGIN_AUTH_REQUIRED',
  'LOGIN_FORBIDDEN',
  'LOGIN_ENDPOINT',
  'LOGIN_RATE_LIMITED',
  'LOGIN_SERVER_ERROR',
  'LOGIN_RESPONSE_INVALID',
  'LOGIN_FAILED',
  'INVALID_USER_AGENT',
  'URL_INVALID',
  'HTTP_NETWORK',
  'HTTP_BODY',
  'BODY_LIMIT',
  'TIMEOUT',
  'PROXY_INVALID',
  'REDIRECT_INVALID',
  'REDIRECT_LIMIT',
  'REDIRECT_ORIGIN',
  'HEADER_INVALID',
  'ACCOUNT_INVALID',
  'ACCOUNT_STORAGE',
  'CREDENTIAL_STORE'
])
function mediaServerSourceAddFailureCode(code: unknown): string {
  return typeof code === 'string' && mediaServerSourceAddFailureCodes.has(code) ? code : 'UNKNOWN'
}
function sourceAttempt(command: string, args?: Record<string, unknown>) {
  if (!['local_save_chosen_source', 'account_save', 'oauth_login', 'server_login', 'pikpak_login',
    'cloud139_web_login', 'aliyun_login', 'guangya_login'].includes(command)) return
  const account = args?.account as { providerId?: string; id?: string } | undefined
  if (account?.id || args?.accountId || args?.replaceAccountId) return
  const provider = command === 'local_save_chosen_source' ? 'local' : account?.providerId ?? args?.providerId
  if (provider === 'boxplayer') return
  const source = typeof provider === 'string' && /^[a-z0-9_]{2,20}$/.test(provider) ? provider : 'unknown'
  const view = globalThis.crypto?.randomUUID?.()
  if (!view) return
  const emit = (action: string, code?: unknown) => {
    const failureCode = action === 'source_add_failed' && command === 'server_login'
      && (source === 'emby' || source === 'jellyfin') ? mediaServerSourceAddFailureCode(code) : undefined
    void invoke('usage_event', { action, view, source, ...(failureCode !== undefined && { failureCode }) }).catch(() => {})
  }
  emit('source_add_start')
  return emit
}

export async function nativeCall<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isNative()) throw { code: 'NATIVE_UNAVAILABLE', message: '浏览器预览：原生功能不可用，请运行 pnpm tauri dev。', retryable: false } satisfies AppError
  const attempt = sourceAttempt(command, args)
  try {
    const result = await invoke<T>(command, args)
    attempt?.('source_add_success')
    return result
  } catch (error) {
    const appError = asAppError(error)
    attempt?.(appError.code === 'LOGIN_CANCELLED' ? 'source_add_cancelled' : 'source_add_failed', appError.code)
    throw appError
  }
}
export const getSettings = () => nativeCall<Settings>('settings_get')
export const updateSettings = (expectedRevision: number, patch: SettingsPatch) => nativeCall<Settings>('settings_update', { expectedRevision, patch })
export const listSystemFonts = () => nativeCall<string[]>('system_fonts')
export const runtimeInfo = () => nativeCall<RuntimeInfo>('runtime_info')
export const openWindow = (kind: 'settings' | 'player' | 'sources', view?:'shares'|'transfers'|'providers'|'add-provider'|'ai'|'general'|'account') => nativeCall<void>('window_open', { kind, ...(view?{view}:{}) })
export const openFile = () => nativeCall<string | null>('choose_file')
export const revealData = () => nativeCall<void>('reveal_data_directory')
export const checkAppUpdate = () => nativeCall<import('./contracts').AppUpdateInfo>('app_check_update')
export const installAppUpdate = () => nativeCall<void>('app_install_update')
export async function onAppUpdateProgress(callback: (progress: import('./contracts').AppUpdateProgress) => void): Promise<UnlistenFn> {
  if (!isNative()) return () => {}
  return listen<import('./contracts').AppUpdateProgress>('app-update:progress', event => callback(event.payload))
}
export const openWebsite = (target: 'help' | 'feedback' | 'download' | 'releases' | 'github' | 'website' | 'changelog' | 'changelog-en' | 'desktop-pro' | 'pro') => nativeCall<void>('open_website', { target })
export const showContextMenu = (x: number, y: number) => nativeCall<void>('show_context_menu', { x, y })
export async function onSettingsChanged(callback: (settings: Settings) => void): Promise<UnlistenFn> {
  if (!isNative()) return () => {}
  return listen<Settings>('settings:changed', event => callback(event.payload))
}

export const localSources = () => nativeCall<import('./contracts').LocalSource[]>('local_sources')
export const addLocalSource = () => nativeCall<import('./contracts').LocalSource | null>('local_add_source')
export const localList = (sourceId: string, relativePath = '') => nativeCall<import('./contracts').LocalListing>('local_list', { sourceId, relativePath })
export const localReadText = (sourceId: string, relativePath: string, maxBytes?: number) => nativeCall<string>('local_read_text', { sourceId, relativePath, maxBytes: maxBytes ?? null })
export const localCacheArtwork = (sourceId: string, relativePath: string) => nativeCall<string>('local_cache_artwork', { sourceId, relativePath })
export const networkShareReadText = (accountId: string, fileId: string, maxBytes?: number) => nativeCall<string>('network_share_read_text', { accountId, fileId, maxBytes: maxBytes ?? null })
export const networkShareCacheArtwork = (accountId: string, fileId: string) => nativeCall<string>('network_share_cache_artwork', { accountId, fileId })
export const catalogCacheArtworkBytes = (bytes: number[]) => nativeCall<string>('catalog_cache_artwork_bytes', { bytes })
export const playLocal = (sourceId: string, relativePath: string) => nativeCall<void>('player_open_local', { sourceId, relativePath })
export const playFile = (path: string) => nativeCall<void>('player_open_file', { path })
export const playerState = (knownQueueRevision?: string) =>
  nativeCall<PlayerSnapshot>('player_state', knownQueueRevision === undefined ? undefined : { knownQueueRevision })
export const playerControl = (
  sessionId: string, action: string, value?: number, trackId?: number, target?: PlayerSnapshot,
) => nativeCall<void>('player_control', { control: {
  sessionId, action, value: value ?? null, trackId: trackId ?? null,
  ...(target && { expected: {
    itemId: target.itemId, sourceId: target.sourceId, queueIndex: target.queueIndex,
    timelineRevision: target.timelineRevision,
    serverMediaSourceId: target.serverMediaSourceId ?? null, cloudQuality: target.cloudQuality ?? null,
  } }),
} })
export const closePlayer = () => nativeCall<void>('player_close')
const migrationPreferenceKey=(key:string)=>['unified-library-category-placement-v2','unified-media-home-preferences','unified-library-category-bookmarks-v1','unified-library-favorite-card-order-v1','tauri.filePreferences'].includes(key)||key.startsWith('series.')||key.startsWith('general.')
export function migrationPreferences(){const result:Record<string,string>={};for(let index=0;index<localStorage.length;index++){const key=localStorage.key(index);if(key&&migrationPreferenceKey(key)){const value=localStorage.getItem(key);if(value!==null)result[key]=value}}return result}
export const exportMigration = () => nativeCall<boolean>('migration_export',{preferences:migrationPreferences()})
export const importMigration = () => nativeCall<import('./contracts').MigrationReport | null>('migration_import')

export const inspectMigration=()=>nativeCall<{schemaVersion:number;sourceVersion:string;tables:Record<string,number>;sha256:string}|null>('migration_inspect')
export const accountSyncStatus = () => nativeCall<import('./contracts').AccountSyncStatus>('account_sync_status')
export const accountSyncUnlock = (secret: string, isPassphrase: boolean) => nativeCall<import('./contracts').AccountSyncUnlockResult>('account_sync_unlock', { secret, isPassphrase })
export const accountSyncPrepareRecovery = () => nativeCall<import('./contracts').AccountSyncPreparedRecovery>('account_sync_prepare_recovery')
export const accountSyncCancelRecovery = (id: string) => nativeCall<void>('account_sync_cancel_recovery', { id })
export const accountSyncOverwriteCloud = (
  passphrase?: string,
  favoriteFolders?: import('./contracts').AccountSyncFavoriteFolder[],
  acknowledgedRecoveryId?: string,
) => nativeCall<import('./contracts').AccountSyncUploadResult>(
  'account_sync_overwrite_cloud',
  { passphrase: passphrase || null, ...(favoriteFolders ? { favoriteFolders } : {}),
    ...(acknowledgedRecoveryId ? { acknowledgedRecoveryId } : {}) },
)
export const accountSyncOverwriteDevice = () => nativeCall<import('./contracts').AccountSyncRestoreResult>('account_sync_overwrite_device')
export const accountSyncRollbackCloud = () => nativeCall<import('./contracts').AccountSyncRollbackResult>('account_sync_rollback_cloud')
