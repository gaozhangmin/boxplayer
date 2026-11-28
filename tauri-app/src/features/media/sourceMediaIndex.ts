import { enrichSourceBook } from './sourceBookMetadata'
import { useFileSourcesStore } from '@/stores/fileSources'
import { isScannableBookFormat } from './electron/utils/bookReaderCapabilities'
import useBookLibrary from './electron/store/booklibrary'
import useMusicLibrary from './electron/store/musiclibrary'
import { buildLibrarySourceId } from './electron/types/librarySource'
import type { IMusicTrack } from './electron/types/music'

export type SourceMediaKind = 'music' | 'book'
export interface DiscoveredMediaFile { id: string; name: string; parent: string; size: number; thumbnail?: string }

export function sourceMediaKind(name: string): SourceMediaKind | undefined {
  const ext = name.split('.').pop()?.trim().toLowerCase() || ''
  if (/^(mp3|flac|wav|m4a|aac|ogg|opus|ape|aiff|aif|wma|alac|ac3|dts)$/.test(ext)) return 'music'
  if (isScannableBookFormat(ext)) return 'book'
}

/** Publish traversed batches and reconcile old membership only after a complete scan. */
export function createSourceMediaIndex(sourceId: string, name: string, root: string, stillCurrent = () => true) {
  const music = useMusicLibrary()
  const books = useBookLibrary()
  const local = useFileSourcesStore().snapshot.localFolders.some(source => source.id === sourceId)
  const sourceIds = {
    music: buildLibrarySourceId('music', sourceId, sourceId, root),
    book: buildLibrarySourceId('book', sourceId, sourceId, root),
  }
  const seen = { music: new Set<string>(), book: new Set<string>() }

  async function append(files: DiscoveredMediaFile[]) {
    const records: Record<SourceMediaKind, IMusicTrack[]> = { music: [], book: [] }
    const scannedAt = Date.now()
    for (const file of files) {
      const kind = sourceMediaKind(file.name)
      if (!kind) continue
      const id = JSON.stringify([sourceId, file.id])
      if (seen[kind].has(id)) continue
      seen[kind].add(id)
      records[kind].push({
        id, source_id: sourceIds[kind], source_ids: [sourceIds[kind]],
        user_id: sourceId, drive_id: sourceId, file_id: file.id, parent_file_id: file.parent,
        parent_path: file.parent, file_name: file.name, ext: file.name.split('.').pop()?.trim().toLowerCase() || '',
        size: file.size, category: kind === 'music' ? 'audio' : 'book', scanned_at: scannedAt, thumbnail: file.thumbnail,
      })
    }
    if (!stillCurrent()) return
    if (records.music.length) await music.appendTracks(records.music, stillCurrent)
    if (!records.book.length || !stillCurrent()) return
    const options = { addToLoaded: false, stillCurrent }
    await books.appendBooks(records.book, options)
    await books.loadFromDB(true)
    if (!local) return
    const enriched: IMusicTrack[] = []
    for (const book of records.book) {
      if (!stillCurrent()) return
      const result = await enrichSourceBook(book, local, stillCurrent)
      if (result !== book) enriched.push(result)
    }
    if (enriched.length && stillCurrent()) {
      await books.appendBooks(enriched, options)
      await books.loadFromDB(true)
    }
  }

  async function finish() {
    for (const kind of ['music', 'book'] as const) {
      if (!stillCurrent()) return
      const store = kind === 'music' ? music : books
      const id = sourceIds[kind]
      const now = Date.now()
      await store.saveSource({ id, kind, user_id: sourceId, drive_id: sourceId, folder_id: root, name, created_at: now, scanned_at: now, item_count: seen[kind].size }, stillCurrent)
      await store.reconcileSource(id, [...seen[kind]], stillCurrent)
    }
  }

  return { append, finish }
}

export async function removeSourceMedia(sourceId: string, root: string) {
  await Promise.all([useMusicLibrary().deleteSource(buildLibrarySourceId('music', sourceId, sourceId, root)), useBookLibrary().deleteSource(buildLibrarySourceId('book', sourceId, sourceId, root))])
}
