import { enrichSourceBook } from './sourceBookMetadata'
import { useFileSourcesStore } from '@/stores/fileSources'
import { isScannableBookFormat } from './electron/utils/bookReaderCapabilities'
import useBookLibrary from './electron/store/booklibrary'
import useMusicLibrary from './electron/store/musiclibrary'
import { buildLibrarySourceId } from './electron/types/librarySource'
import type { IBookItem } from './electron/types/book'
import type { IMusicTrack } from './electron/types/music'
import DB from './electron/utils/db'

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
  let knownMusic: Map<string, IMusicTrack> | undefined
  let knownBooks: Map<string, IBookItem> | undefined

  async function ensureKnownMusic() {
    if (!knownMusic) {
      const rows = await DB.getAllMusicTracks()
      if (!stillCurrent()) throw new Error('扫描已取消或来源已变化')
      knownMusic = new Map(rows.map(row => [row.id, row]))
    }
    return knownMusic
  }

  async function ensureKnownBooks() {
    if (!knownBooks) {
      const rows = await DB.getAllBookItems()
      if (!stillCurrent()) throw new Error('扫描已取消或来源已变化')
      knownBooks = new Map(rows.map(row => [row.id, row]))
    }
    return knownBooks
  }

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
    if (records.music.length) {
      const musicMap = await ensureKnownMusic()
      if (!stillCurrent()) return
      await music.appendTracks(records.music, stillCurrent, musicMap)
    }
    if (!records.book.length || !stillCurrent()) return
    const bookMap = await ensureKnownBooks()
    if (!stillCurrent()) return
    const options = { addToLoaded: false, stillCurrent, existingById: bookMap }
    await books.appendBooks(records.book, options)
    if (!local) return
    const enriched: IMusicTrack[] = []
    let nextIdx = 0
    const workers = Array.from({ length: Math.min(4, records.book.length) }, async () => {
      while (stillCurrent()) {
        const idx = nextIdx++
        if (idx >= records.book.length) break
        const book = records.book[idx]!
        const result = await enrichSourceBook(book, local, stillCurrent)
        if (result !== book) enriched.push(result)
      }
    })
    await Promise.all(workers)
    if (enriched.length && stillCurrent()) {
      await books.appendBooks(enriched, options)
    }
  }

  async function finish() {
    const changed = { music: seen.music.size > 0, book: seen.book.size > 0 }
    for (const kind of ['music', 'book'] as const) {
      if (!stillCurrent()) return
      const store = kind === 'music' ? music : books
      const id = sourceIds[kind]
      const now = Date.now()
      await store.saveSource({ id, kind, user_id: sourceId, drive_id: sourceId, folder_id: root, name, created_at: now, scanned_at: now, item_count: seen[kind].size }, stillCurrent)
      const removed = await store.reconcileSource(id, [...seen[kind]], stillCurrent)
      if (removed > 0) changed[kind] = true
    }
    if (stillCurrent() && changed.music) await music.loadFromDB(true)
    if (stillCurrent() && changed.book) await books.loadFromDB(true)
  }

  return { append, finish }
}

export async function removeSourceMedia(sourceId: string, root: string) {
  await Promise.all([useMusicLibrary().deleteSource(buildLibrarySourceId('music', sourceId, sourceId, root)), useBookLibrary().deleteSource(buildLibrarySourceId('book', sourceId, sourceId, root))])
}
