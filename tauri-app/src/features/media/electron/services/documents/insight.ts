import {isNative} from '@/platform/native'
import {emitTo} from '@tauri-apps/api/event'
import {getCurrentWindow} from '@tauri-apps/api/window'
export const DOCUMENT_INSIGHT_EXTENSIONS = ['.pdf', '.docx', '.epub', '.txt', '.md', '.markdown'] as const
export const MAX_DOCUMENT_INSIGHT_SOURCES = 10

export interface DocumentInsightSourceInput {
  file: any
  userId: string
}

export interface DocumentInsightLaunchContext {
  sources: DocumentInsightSourceInput[]
  availableSources?: DocumentInsightSourceInput[]
  scopeName?: string
  initialPrompt?: string
}

export function isDocumentInsightFile(file: any): boolean {
  if (!file || file.isDir) return false
  const name = String(file.name || file.file_name || '').toLowerCase()
  return DOCUMENT_INSIGHT_EXTENSIONS.some(extension => name.endsWith(extension))
}

export function toDocumentInsightSource(file: any, fallbackUserId: string): DocumentInsightSourceInput | null {
  if (!isDocumentInsightFile(file) || !file?.file_id) return null
  let userId = String(file.user_id || fallbackUserId || '')
  if (userId === 'local') {
    try { const [sourceId,path] = JSON.parse(file.path || file.file_id); if (typeof sourceId === 'string' && typeof path === 'string') return {file:{...file,file_id:path,user_id:sourceId,drive_id:sourceId},userId:sourceId} } catch {}
  }
  return { file, userId }
}

export function documentInsightSourceId(source: DocumentInsightSourceInput): string {
  const file = source.file || {}
  const version = file.content_hash || file.etag || `${file.size || 0}:${file.updated_at || file.time || ''}`
  return `document:${source.userId}:${file.drive_id || ''}:${file.file_id || ''}:${version}`
}

/** Renderer-local launch hand-off; it contains no download URL, text, or token. */
export function openDocumentInsight(context: DocumentInsightLaunchContext): void {
  const safeSource = (source: DocumentInsightSourceInput): DocumentInsightSourceInput | null => {
    const normalized = toDocumentInsightSource(source.file, source.userId)
    if (!normalized) return null
    const file: Record<string,unknown> = {}
    for (const key of ['file_id','drive_id','user_id','name','file_name','isDir','size','content_hash','etag','updated_at','time','parent_file_id','path']) {
      const value = normalized.file[key]
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') file[key] = value
    }
    return {userId:normalized.userId,file}
  }
  const sources = context.sources.map(safeSource).filter((source): source is DocumentInsightSourceInput => !!source).slice(0, MAX_DOCUMENT_INSIGHT_SOURCES)
  if (!sources.length) return
  const payload = {sources,availableSources:context.availableSources?.map(safeSource).filter(Boolean).slice(0,30),scopeName:context.scopeName,initialPrompt:context.initialPrompt}
  if (isNative() && getCurrentWindow().label !== 'main') {
    void emitTo('main','intelligence:open-document',payload).catch(()=>{})
    return
  }
  sessionStorage.setItem('boxplayer:pending-document-ai', JSON.stringify(payload))
  window.dispatchEvent(new CustomEvent('boxplayer:open-document-ai'))
}
