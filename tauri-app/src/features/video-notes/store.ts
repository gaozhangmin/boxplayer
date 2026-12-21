import { isNative, nativeCall } from '@/platform/native'

export interface VideoNotePlaybackTarget {
  kind: 'catalog' | 'server' | 'file' | 'direct'
  sourceId: string
  itemId: string
  mediaSourceId?: string
  path?: string
  title?: string
}

export interface VideoNote {
  id: string
  mediaKey: string
  sourceId: string
  itemId: string
  mediaTitle: string
  episodeLabel?: string
  timestampSeconds: number
  durationSeconds: number
  note: string
  thumbnailFile?: string
  createdAt: string
  updatedAt: string
  playbackTarget?: VideoNotePlaybackTarget
}

export interface VideoNoteCreateInput {
  mediaKey: string
  sourceId: string
  itemId: string
  mediaTitle: string
  episodeLabel?: string
  timestampSeconds: number
  durationSeconds: number
  note: string
  imageDataUrl?: string | null
  playbackTarget?: VideoNotePlaybackTarget
}

export interface CapturedNoteFrame {
  positionSeconds: number
  durationSeconds: number
  title: string
  sourceId: string
  itemId: string
  imageDataUrl: string | null
}

const thumbCache = new Map<string, Promise<string>>()

export function formatNoteTime(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export async function listVideoNotes(filter?: {
  mediaKey?: string
  sourceId?: string
  itemId?: string
}): Promise<VideoNote[]> {
  if (!isNative()) return []
  return nativeCall<VideoNote[]>('video_notes_list', {
    mediaKey: filter?.mediaKey ?? null,
    sourceId: filter?.sourceId ?? null,
    itemId: filter?.itemId ?? null,
  })
}

export async function captureNoteFrame(): Promise<CapturedNoteFrame> {
  if (!isNative()) {
    throw new Error('仅桌面端原生播放器支持截图笔记')
  }
  return nativeCall<CapturedNoteFrame>('video_notes_capture_frame')
}

export async function addVideoNote(input: VideoNoteCreateInput): Promise<VideoNote> {
  return nativeCall<VideoNote>('video_notes_add', { input })
}

export async function updateVideoNote(id: string, note: string): Promise<VideoNote> {
  return nativeCall<VideoNote>('video_notes_update', { id, note })
}

export async function deleteVideoNote(id: string): Promise<void> {
  await nativeCall<void>('video_notes_delete', { id })
}

export async function exportVideoNotesMarkdown(mediaKey?: string): Promise<string> {
  if (!isNative()) return '# 视频笔记\n\n暂无笔记。\n'
  return nativeCall<string>('video_notes_export_markdown', {
    mediaKey: mediaKey ?? null,
  })
}

export async function armVideoNoteSeek(note: Pick<VideoNote, 'sourceId' | 'itemId' | 'mediaKey' | 'mediaTitle' | 'timestampSeconds'>): Promise<void> {
  if (!isNative()) return
  await nativeCall<void>('video_notes_arm_seek', {
    sourceId: note.sourceId,
    itemId: note.itemId,
    mediaKey: note.mediaKey,
    title: note.mediaTitle,
    positionSeconds: note.timestampSeconds,
  })
}

export async function loadNoteThumbnail(file: string): Promise<string> {
  if (!isNative() || !file) return ''
  const cached = thumbCache.get(file)
  if (cached) return cached
  const task = nativeCall<string>('video_notes_thumbnail', { file }).catch(() => {
    thumbCache.delete(file)
    return ''
  })
  thumbCache.set(file, task)
  return task
}

export async function revealNoteThumbnail(file: string): Promise<void> {
  if (!isNative() || !file) return
  await nativeCall<void>('video_notes_reveal_thumbnail', { file })
}
