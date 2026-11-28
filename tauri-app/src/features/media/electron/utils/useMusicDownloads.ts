import { onBeforeUnmount, provide, shallowRef } from 'vue'
import { nativeCall } from '@/platform/native'
import { downloadTrackKey, musicDownloadStatesKey, musicDownloadStatus, type MusicDownloadStatus } from './musicDownloadStatus'
export function provideMusicDownloads() {
 const states = shallowRef<Record<string, MusicDownloadStatus>>({}); let stopped = false; let timer: ReturnType<typeof setTimeout> | undefined
 async function refresh() {
  try {
   const downloads = await nativeCall<Array<{accountId:string;sourceId:string;fileId:string;offset:number;size:number;status:string}>>('transfer_downloads_snapshot')
   if (stopped) return
   const next: Record<string, MusicDownloadStatus> = {}
   for (const row of downloads) {
    const phase = row.status === 'running' || row.status === 'committing' ? 'downloading' : row.status as MusicDownloadStatus['phase']
    next[downloadTrackKey({ user_id:row.accountId, drive_id:row.sourceId, file_id:row.fileId })] = musicDownloadStatus(phase, row.offset, row.size)
   }
   states.value = next
  } catch { /* Keep the last known snapshot; an IPC failure is not task completion. */ }
  finally { if (!stopped) timer = setTimeout(refresh, document.hidden ? 4000 : 1000) }
 }
 provide(musicDownloadStatesKey, states); void refresh(); onBeforeUnmount(() => { stopped = true; clearTimeout(timer) }); return states
}
