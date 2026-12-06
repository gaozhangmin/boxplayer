import { listen } from '@tauri-apps/api/event'
import { nativeCall } from '@/platform/native'
import type { RefreshRequest } from '@/platform/contracts'
import type { Account } from '@/features/sources/contracts'
import { driver } from '@/features/sources/drivers'
import { mediaRefreshController } from '@/features/sources/transport'

export async function listenForMediaRefresh(sources: { accounts: Account[]; refresh(): Promise<void> }) {
  const pending = new Map<string, AbortController>()
  const stopCancellation = await listen<string>('media:refresh-cancelled', ({ payload: id }) => {
    pending.get(id)?.abort()
  })
  const stopRequests = await listen<RefreshRequest>('media:refresh-request', ({ payload }) => {
    void resolve(payload)
  }).catch(error => { stopCancellation(); throw error })

  async function resolve({ requestId, sourceId, accountId, fileId }: RefreshRequest) {
    if (pending.has(requestId)) return
    const controller = mediaRefreshController(requestId)
    pending.set(requestId, controller)
    const { signal } = controller
    let media = null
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
      }, signal)
    } catch {
      // The native requester decides how to handle an unavailable source.
    } finally {
      pending.delete(requestId)
      if (active && !signal.aborted) {
        await nativeCall('media_refresh_complete', { requestId, media }).catch(() => {})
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
