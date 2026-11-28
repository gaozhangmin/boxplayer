import { watch } from 'vue'
import { isNative } from '@/platform/native'
import { useFileSourcesStore } from '@/stores/fileSources'
import { listAndIssueHandles } from '../tools/readTools'
import { createBackgroundIndexQueue, type IndexRoot } from './backgroundIndexQueue'

let current: ReturnType<typeof createBackgroundIndexQueue> | undefined

/** The main window owns this queue; source-manager windows do not start another. */
export function startBackgroundIndex(): () => void {
  if (!isNative() || current) return () => {}
  const sources = useFileSourcesStore()
  const queue = createBackgroundIndexQueue(async (job, signal, validateScope) => {
    const result = await listAndIssueHandles({ runId: '', sourceId: job.root.sourceId, folderId: job.path, indexOnly: true, signal, validateScope })
    return result.childFolderIds
  })
  current = queue
  const stopWatch = watch(() => {
    const roots: IndexRoot[] = []
    for (const favorite of sources.preferences.favorites) {
      const account = sources.accounts.find(row => row.id === favorite.sourceId)
      const local = sources.snapshot.localFolders.find(row => row.id === favorite.sourceId)
      if (favorite.local ? !local : !account || ['boxplayer', 'jellyfin', 'emby', 'plex'].includes(account.providerId)) continue
      roots.push({ key: favorite.id, sourceId: favorite.sourceId, path: favorite.path, identity: favorite.local ? `local:${local!.id}` : JSON.stringify(account) })
    }
    return roots
  }, roots => queue.setRoots(roots), { immediate: true, deep: true, flush: 'sync' })
  return () => { stopWatch(); queue.stop(); if (current === queue) current = undefined }
}

/** Clearing is a barrier: no in-flight background transaction may repopulate it. */
export async function pauseBackgroundIndexSource(sourceId: string): Promise<void> {
  await current?.pauseSource(sourceId)
}
