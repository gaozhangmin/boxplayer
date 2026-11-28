import { onMounted, onUnmounted } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { asAppError, isNative } from '@/platform/native'
import { snapshot, type TransferSnapshot } from './drive/nativeTransfers'

export interface UploadDirectoryScope { sourceId: string; parentId: string }
export function completedUploadChanges(previous: Set<string>, next: TransferSnapshot, scope?: UploadDirectoryScope) {
  const completed = new Set(next.uploads.filter(job => job.status === 'completed').map(job => job.id))
  const changed = !!scope && next.uploads.some(job => job.status === 'completed' && !previous.has(job.id) && job.accountId === scope.sourceId && job.parentId === scope.parentId)
  return { completed, changed }
}

/** Native uploads outlive the agent drawer; refresh only after actual completion. */
export function useUploadDirectoryRefresh(scope: () => UploadDirectoryScope | undefined, refresh: () => void | Promise<void>, failed: (message: string) => void) {
  let stop: (() => void) | undefined, disposed = false, pending = false, running = false
  let completed = new Set<string>(), sequence = -1
  async function update() {
    pending = true
    if (running || disposed) return
    running = true
    try {
      while (pending && !disposed) {
        pending = false
        const next = await snapshot()
        if (disposed || next.sequence < sequence) continue
        sequence = next.sequence
        const changes = completedUploadChanges(completed, next, scope())
        completed = changes.completed
        if (changes.changed) await refresh()
      }
    } catch (cause) { if (!disposed) failed(asAppError(cause).message) }
    finally { running = false }
  }
  onMounted(async () => {
    if (!isNative()) return
    try {
      const unlisten = await listen('transfer:changed', () => { void update() })
      if (disposed) { unlisten(); return }
      stop = unlisten
      await update()
    } catch (cause) { if (!disposed) failed(asAppError(cause).message) }
  })
  onUnmounted(() => { disposed = true; stop?.() })
}
