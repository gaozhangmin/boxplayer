import { listen } from '@tauri-apps/api/event'
import { nativeCall } from '@/platform/native'
import type { RefreshRequest } from '@/platform/contracts'
import type { Account } from '@/features/sources/contracts'
import { driver } from '@/features/sources/drivers'
import { mediaRefreshController, SourceHttpError } from '@/features/sources/transport'

// Preserve bounded native/API evidence. Display text is never parsed as a status.
function refreshFailure(cause: unknown) {
  const native = cause && typeof cause === 'object' ? cause as { code?: string; sourceHttpStatus?: number } : {}
  const httpStatus = cause instanceof SourceHttpError ? cause.status : native.sourceHttpStatus
  if (typeof httpStatus === 'number' && Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599) {
    return { httpStatus }
  }
  if (native.code && ['AUTH_EXPIRED', 'ALIYUN_OPEN_AUTH', 'HTTP_NETWORK', 'TIMEOUT', 'REFRESH_TIMEOUT',
    'SMB_ACCESS_DENIED', 'NFS_ACCESS_DENIED', 'SHARE_NETWORK', 'SHARE_MISSING', 'CANCELLED'].includes(native.code)) {
    return { code: native.code }
  }
}

function refreshErrorMessage(cause: unknown): string {
  if (cause instanceof Error && cause.message.trim()) return cause.message.trim()
  if (cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string' && cause.message.trim()) {
    return cause.message.trim()
  }
  return typeof cause === 'string' && cause.trim() ? cause.trim() : '来源媒体解析失败'
}

export async function listenForMediaRefresh(sources: { accounts: Account[]; refresh(): Promise<void> }) {
  const pending = new Map<string, AbortController>()
  const stopCancellation = await listen<string>('media:refresh-cancelled', ({ payload: id }) => {
    pending.get(id)?.abort()
  })
  const stopRequests = await listen<RefreshRequest>('media:refresh-request', ({ payload }) => {
    void resolve(payload)
  }).catch(error => { stopCancellation(); throw error })

  async function resolve({ requestId, sourceId, accountId, fileId, accessDenied }: RefreshRequest) {
    if (pending.has(requestId)) return
    const controller = mediaRefreshController(requestId)
    pending.set(requestId, controller)
    const { signal } = controller
    let media = null
    let refreshError: string | null = null
    let failure: ReturnType<typeof refreshFailure>
    let active = false
    try {
      active = await nativeCall<boolean>('media_refresh_pending', { requestId })
      if (!active || sourceId !== accountId) return
      signal.throwIfAborted()
      let account = sources.accounts.find(row => row.id === accountId)
      // Another window may have just saved the source.
      if (!account) {
        await sources.refresh()
        signal.throwIfAborted()
        account = sources.accounts.find(row => row.id === accountId)
      }
      if (account) media = await driver(account).resolve(account, {
        id: fileId, name: '', isDirectory: false, size: 0, playable: true,
      }, signal, { accessDenied: accessDenied === true })
    } catch (cause) {
      if (!signal.aborted) {
        refreshError = refreshErrorMessage(cause)
        failure = refreshFailure(cause)
      }
    } finally {
      pending.delete(requestId)
      if (active && !signal.aborted) {
        await nativeCall('media_refresh_complete', refreshError ? { requestId, media, error: refreshError, ...(failure && { failure }) } : { requestId, media }).catch(() => {})
      }
    }
  }

  return () => {
    stopRequests()
    stopCancellation()
    for (const [requestId, controller] of pending) {
      controller.abort()
      void nativeCall('media_refresh_complete', { requestId, media: null }).catch(() => {})
    }
    pending.clear()
  }
}
