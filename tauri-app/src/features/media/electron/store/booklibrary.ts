import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type { IBookItem } from '../types/book'
import type { ILibrarySource } from '../types/librarySource'
import type { IBookNote } from '../types/bookNote'
import type { IBookBookmark } from '../types/bookBookmark'
import type { BookViewMode, BookManagerSortMode, BookManagerSortOrder } from '../types/bookShelf'
import { updateBookNote as applyBookNotePatch } from '../utils/bookNotes'
import { buildShelfGroups, loadGlobalNoteTags, normalizeBookSortMode, normalizeBookSortOrder, renameAnnotationTag, saveGlobalNoteTags, stripGlobalTagFromNotes, syncGlobalTagsFromNotes } from '../utils/bookManagerParity'
import DB, { update as updateLibrary } from '../utils/db'
import { captureAnnotations, applyAnnotationRemoval, selectAnnotationIds, withoutConfirmed, type AnnotationRemoval } from '../utils/bookAnnotationRemoval'
import UserDAL from '../user/userdal'
import AliHttp from '../aliapi/alihttp'
import { buildExternalBookMetadataOutcomePatch, canHydrateExternalBookMetadata, lookupExternalBookMetadataResult, type ExternalBookMetadataLookupResult } from '../utils/bookExternalMetadata'
import DebugLog from '../utils/debuglog'
import { parseBookMeta } from '../utils/bookFilenameMeta'

export { parseBookMeta } from '../utils/bookFilenameMeta'

const LS_LASTSCAN = 'bookLibrary.lastScanAt'
const LS_SUBTAB = 'bookLibrary.subTab'
const LS_MANAGER_SORT = 'bookLibrary.readerSort'
const LS_MANAGER_SORT_ORDER = 'bookLibrary.readerSortOrder'
const LS_VIEW_MODE = 'bookLibrary.readerViewMode'
const BOOK_THUMBNAIL_HYDRATE_LIMIT = 72
const BOOK_THUMBNAIL_HYDRATE_CONCURRENCY = 6
const BOOK_PAGE_SIZE = 240
const EXTERNAL_METADATA_CONCURRENCY = 3
const EXTERNAL_METADATA_SAVE_BATCH_SIZE = 20
const EXTERNAL_METADATA_SAVE_INTERVAL_MS = 3000

export type BookSubTab = 'shelf' | 'all' | 'authors' | 'formats' | 'folders'

function loadJson<T>(key: string, fallback: T): T {
  try {
    const s = localStorage.getItem(key)
    if (!s) return fallback
    const parsed = JSON.parse(s)
    return parsed === null || parsed === undefined ? fallback : parsed
  } catch {
    return fallback
  }
}

function saveJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch {}
}

function ensureBookMeta(book: IBookItem): IBookItem {
  if (book.title && book.author && book.summary) return book
  const parsed = parseBookMeta(book.file_name)
  const ext = (book.ext || '').toUpperCase()
  const path = book.parent_path || '根目录'
  return {
    ...book,
    title: book.title || parsed.title || book.file_name,
    author: book.author || parsed.author || '未知作者',
    summary: book.summary || book.description || `${ext || 'BOOK'} · ${path}`,
    metadata_source: book.metadata_source || (book.thumbnail ? 'thumbnail' : parsed.metadata_source)
  }
}

function isAliyunThumbnail(url?: string): boolean {
  return /^https:\/\/api\.aliyundrive\.com\/v2\/file\/download(?:\?|$)/i.test(String(url || ''))
}

function withoutAliyunThumbnail(book: IBookItem): IBookItem {
  const hasAliyunCover = isAliyunThumbnail(book.cover_url) || isAliyunThumbnail(book.thumbnail)
  if (!hasAliyunCover) return book
  return {
    ...book,
    cover_url: isAliyunThumbnail(book.cover_url) ? '' : book.cover_url,
    thumbnail: isAliyunThumbnail(book.thumbnail) ? '' : book.thumbnail
  }
}

const useBookLibraryStore = defineStore('booklibrary', () => {
  // Book records are replaced as whole items; proxying every field in a large library is unnecessary overhead.
  const books = shallowRef<IBookItem[]>([])
  const bookRecordCount = ref(0)
  const deletedBookRecordCount = ref(0)
  const loadedBookRecordCount = ref(0)
  const isLoadingNextPage = ref(false)
  let loadEpoch = 0
  const hydratedThumbnailIds = new Set<string>()
  const hydratedExternalMetadataIds = new Set<string>()
  const externalMetadataQueue = new Map<string, IBookItem>()
  const externalMetadataResultCache = new Map<string, ExternalBookMetadataLookupResult>()
  const externalMetadataInFlight = new Map<string, Promise<ExternalBookMetadataLookupResult>>()
  let externalMetadataQueueRunning = false
  let externalMetadataRetryTimer: ReturnType<typeof setTimeout> | undefined
  const notesByBookId = ref<Record<string, IBookNote[]>>({})
  const bookmarksByBookId = ref<Record<string, IBookBookmark[]>>({})
  const loaded = ref(false)
  const sources = ref<ILibrarySource[]>([])
  const isScanning = ref(false)
  const scanLabel = ref('')
  const scanScanned = ref(0)
  const scanFound = ref(0)
  const scanError = ref('')
  const lastScanAt = ref<number>(loadJson<number>(LS_LASTSCAN, 0))
  const subTab = ref<BookSubTab>(loadJson<BookSubTab>(LS_SUBTAB, 'shelf'))
  const sortMode = ref<BookManagerSortMode>(normalizeBookSortMode(loadJson<unknown>(LS_MANAGER_SORT, 'added')))
  const sortOrder = ref<BookManagerSortOrder>(normalizeBookSortOrder(loadJson<unknown>(LS_MANAGER_SORT_ORDER, undefined), sortMode.value))
  const viewMode = ref<BookViewMode>(loadJson<BookViewMode>(LS_VIEW_MODE, 'grid'))
  const noteTags = ref<string[]>(loadGlobalNoteTags())

  async function hydrateAliyunThumbnails(sourceBooks: IBookItem[]) {
    const blobUrls = new Map<string, Promise<string>>()
    const resolveThumbnail = async (url: string, userId: string): Promise<string> => {
      const key = `${userId}|${url}`
      const cached = blobUrls.get(key)
      if (cached) return cached
      const request = (async () => {
        const token = await UserDAL.GetUserTokenFromDB(userId)
        if (!token?.access_token || token.tokenfrom !== 'aliyun') return ''
        const response = await AliHttp.GetBlob(url, userId)
        if (!AliHttp.IsSuccess(response.code) || !(response.body instanceof Blob)) return ''
        return URL.createObjectURL(response.body)
      })().catch(() => '')
      blobUrls.set(key, request)
      return request
    }

    const sources = sourceBooks
      .filter((book) => !hydratedThumbnailIds.has(book.id) && (isAliyunThumbnail(book.cover_url) || isAliyunThumbnail(book.thumbnail)))
      .slice(0, BOOK_THUMBNAIL_HYDRATE_LIMIT)
    for (const book of sources) hydratedThumbnailIds.add(book.id)
    const updates = new Map<string, Pick<IBookItem, 'cover_url' | 'thumbnail'>>()

    for (let index = 0; index < sources.length; index += BOOK_THUMBNAIL_HYDRATE_CONCURRENCY) {
      const batch = sources.slice(index, index + BOOK_THUMBNAIL_HYDRATE_CONCURRENCY)
      const resolved = await Promise.all(batch.map(async (source) => {
        const coverUrl = isAliyunThumbnail(source.cover_url) ? await resolveThumbnail(source.cover_url!, source.user_id) : source.cover_url
        const thumbnail = isAliyunThumbnail(source.thumbnail) ? await resolveThumbnail(source.thumbnail!, source.user_id) : source.thumbnail
        return { id: source.id, cover_url: coverUrl, thumbnail }
      }))
      for (const item of resolved) {
        if (item.cover_url || item.thumbnail) updates.set(item.id, item)
      }
    }

    if (updates.size) {
      books.value = books.value.map((book) => {
        const update = updates.get(book.id)
        return update ? { ...book, ...update } : book
      })
    }
  }

  function scheduleExternalMetadataRetry(retryAt: number) {
    if (externalMetadataRetryTimer) return
    externalMetadataRetryTimer = setTimeout(() => {
      externalMetadataRetryTimer = undefined
      void drainExternalMetadataQueue()
    }, Math.max(1000, retryAt - Date.now()))
  }

  function externalMetadataCacheKey(book: IBookItem): string {
    const isbn = String(book.isbn || '').replace(/[^0-9Xx]/g, '').toLowerCase()
    if (/^(?:97[89]\d{10}|\d{9}[\dX])$/i.test(isbn)) return `isbn:${isbn}`
    const title = (book.title || book.file_name.replace(/\.[^.]+$/, '')).toLowerCase().replace(/[\s\p{P}\p{S}_]+/gu, '')
    const author = (book.author || '').toLowerCase().replace(/[\s\p{P}\p{S}_]+/gu, '')
    return `ta:${title}|${author}`
  }

  async function lookupCachedExternalMetadata(book: IBookItem): Promise<ExternalBookMetadataLookupResult> {
    const key = externalMetadataCacheKey(book)
    const cached = externalMetadataResultCache.get(key)
    if (cached) return cached
    const pending = externalMetadataInFlight.get(key)
    if (pending) return pending
    const task = lookupExternalBookMetadataResult(book, fetch, (message, error) => {
      if (error || message.includes('HTTP ')) DebugLog.mSaveWarning(message, error)
      else DebugLog.mSaveLog('info', message, undefined)
    })
      .then((result) => {
        if (result.status === 'matched' || result.status === 'no-match') {
          externalMetadataResultCache.set(key, result)
        }
        return result
      })
      .finally(() => {
        externalMetadataInFlight.delete(key)
      })
    externalMetadataInFlight.set(key, task)
    return task
  }

  async function drainExternalMetadataQueue() {
    if (externalMetadataQueueRunning || externalMetadataRetryTimer) return
    externalMetadataQueueRunning = true
    const pendingSaveMap = new Map<string, IBookItem>()
    let lastFlushAt = Date.now()
    let retryScheduled = false
    let flushChain = Promise.resolve()
    const flushPendingSaves = async (force = false) => {
      if (!pendingSaveMap.size) return
      if (!force && pendingSaveMap.size < EXTERNAL_METADATA_SAVE_BATCH_SIZE && Date.now() - lastFlushAt < EXTERNAL_METADATA_SAVE_INTERVAL_MS) return
      const batch = Array.from(pendingSaveMap.values())
      pendingSaveMap.clear()
      lastFlushAt = Date.now()
      const work = flushChain.then(() => DB.saveBookItems(batch))
      flushChain = work.catch(() => {})
      await work
    }
    const worker = async () => {
      while (externalMetadataQueue.size && !retryScheduled && !externalMetadataRetryTimer) {
        const next = externalMetadataQueue.entries().next().value as [string, IBookItem] | undefined
        if (!next) break
        const [id, source] = next
        externalMetadataQueue.delete(id)
        if (hydratedExternalMetadataIds.has(id) || !canHydrateExternalBookMetadata(source)) continue
        try {
          const result = await lookupCachedExternalMetadata(source)
          if (result.status === 'retry-later') {
            retryScheduled = true
            externalMetadataQueue.set(id, source)
            scheduleExternalMetadataRetry(result.retryAt)
            return
          }
          hydratedExternalMetadataIds.add(id)
          const patch = buildExternalBookMetadataOutcomePatch(result)
          if (!patch) continue
          const loadedBook = books.value.find((book) => book.id === id)
          const changed = { ...(loadedBook || source), ...patch }
          if (loadedBook) books.value = books.value.map((book) => book.id === id ? changed : book)
          pendingSaveMap.set(id, changed)
          await flushPendingSaves(false)
        } catch (error) {
          retryScheduled = true
          externalMetadataQueue.set(id, source)
          DebugLog.mSaveWarning(`[book-metadata] ${source.file_name} 元数据补全失败，稍后重试`, error)
          scheduleExternalMetadataRetry(Date.now() + 60_000)
          return
        }
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(EXTERNAL_METADATA_CONCURRENCY, externalMetadataQueue.size) }, () => worker()))
      await flushPendingSaves(true)
    } finally {
      externalMetadataQueueRunning = false
    }
    if (externalMetadataQueue.size && !externalMetadataRetryTimer) void drainExternalMetadataQueue()
  }

  function hydrateExternalBookMetadata(sourceBooks: IBookItem[]) {
    const sources = sourceBooks.filter((book) => !hydratedExternalMetadataIds.has(book.id) && canHydrateExternalBookMetadata(book))
    for (const book of sources) externalMetadataQueue.set(book.id, book)
    if (sources.length) {
      DebugLog.mSaveLog('info', `[book-metadata] 已加入补全队列 ${sources.length} 本，待处理 ${externalMetadataQueue.size} 本`, undefined)
      void drainExternalMetadataQueue()
    }
  }

  const activeBooks = computed(() => books.value.filter((book) => !book.deleted_at))
  const deletedBooks = computed(() => books.value.filter((book) => !!book.deleted_at))
  const activeBookIds = computed(() => new Set(activeBooks.value.map((book) => book.id)))
  const totalCount = computed(() => Math.max(0, bookRecordCount.value - deletedBookRecordCount.value))
  const deletedCount = computed(() => deletedBookRecordCount.value)
  const hasMoreBooks = computed(() => loadedBookRecordCount.value < bookRecordCount.value)
  const allHighlights = computed(() => Object.values(notesByBookId.value)
    .flat()
    .filter((note) => activeBookIds.value.has(note.book_id) && note.kind === 'highlight')
    .sort((a, b) => b.updated_at - a.updated_at))
  const allNotes = computed(() => Object.values(notesByBookId.value)
    .flat()
    .filter((note) => activeBookIds.value.has(note.book_id) && (note.kind === 'note' || !!note.note.trim()))
    .sort((a, b) => b.updated_at - a.updated_at))
  const allBookmarks = computed(() => Object.values(bookmarksByBookId.value)
    .flat()
    .filter((bookmark) => activeBookIds.value.has(bookmark.book_id))
    .sort((a, b) => b.updated_at - a.updated_at))
  const byShelf = computed(() => buildShelfGroups(activeBooks.value))

  const recentlyAdded = computed(() => [...activeBooks.value]
    .sort((a, b) => (b.scanned_at || 0) - (a.scanned_at || 0))
    .slice(0, 36))

  const byAuthor = computed(() => {
    const map = new Map<string, IBookItem[]>()
    for (const b of activeBooks.value) {
      const key = (b.author || '').trim() || '未知作者'
      const arr = map.get(key)
      if (arr) arr.push(b)
      else map.set(key, [b])
    }
    return Array.from(map.entries())
      .map(([author, items]) => ({ author, items, count: items.length }))
      .sort((a, b) => b.count - a.count || a.author.localeCompare(b.author))
  })

  const byFormat = computed(() => {
    const map = new Map<string, IBookItem[]>()
    for (const b of activeBooks.value) {
      const key = (b.ext || 'book').toUpperCase()
      const arr = map.get(key)
      if (arr) arr.push(b)
      else map.set(key, [b])
    }
    return Array.from(map.entries())
      .map(([format, items]) => ({ format, items, count: items.length }))
      .sort((a, b) => b.count - a.count || a.format.localeCompare(b.format))
  })

  const byFolder = computed(() => {
    const sourceItems = sources.value.map((source) => {
      const items = activeBooks.value.filter(book => (book.source_ids || (book.source_id ? [book.source_id] : [])).includes(source.id))
      return {
        key: source.id,
        source_id: source.id,
        path: source.path || source.name,
        name: source.name,
        user_id: source.user_id,
        drive_id: source.drive_id,
        folder_id: source.folder_id,
        items,
        count: source.item_count ?? items.length,
        scanned_at: source.scanned_at
      }
    })
    const map = new Map<string, IBookItem[]>()
    for (const b of activeBooks.value.filter(book => !(book.source_ids?.length || book.source_id))) {
      const path = (b.parent_path || b.parent_file_id || '').trim() || '未分组'
      const key = `${b.user_id || ''}|${b.drive_id || ''}|${path}`
      const arr = map.get(key)
      if (arr) arr.push(b)
      else map.set(key, [b])
    }
    const legacyItems = Array.from(map.values())
      .map((items) => {
        const first = items[0]
        const path = (first.parent_path || first.parent_file_id || '').trim() || '未分组'
        return {
          key: `${first.user_id || ''}|${first.drive_id || ''}|${path}`,
          source_id: undefined,
          path,
          name: path.split('/').pop() || path,
          user_id: first.user_id || '',
          drive_id: first.drive_id || '',
          folder_id: first.parent_file_id || '',
          items,
          count: items.length,
          scanned_at: items.reduce((m, b) => Math.max(m, b.scanned_at || 0), 0)
        }
      })
      .sort((a, b) => b.scanned_at - a.scanned_at)
    return [...sourceItems, ...legacyItems].sort((a, b) => b.scanned_at - a.scanned_at)
  })

  async function refreshBookCounts() {
    const counts = await DB.getBookItemCounts()
    bookRecordCount.value = counts.total
    deletedBookRecordCount.value = counts.deleted
  }

  async function loadNextPage(): Promise<boolean> {
    if (isLoadingNextPage.value || !hasMoreBooks.value) return false
    isLoadingNextPage.value = true
    const epoch = loadEpoch
    try {
      const list = await DB.getBookItemsPage(loadedBookRecordCount.value, BOOK_PAGE_SIZE)
      if (epoch !== loadEpoch) return false
      const fixed = list.map(ensureBookMeta)
      const displayBooks = fixed.map(withoutAliyunThumbnail)
      const updates = new Map(displayBooks.map((book) => [book.id, book]))
      const loadedIds = new Set(books.value.map((book) => book.id))
      books.value = [...books.value.map((book) => updates.get(book.id) || book), ...displayBooks.filter((book) => !loadedIds.has(book.id))]
      loadedBookRecordCount.value += list.length
      if (fixed.length) DB.saveBookItems(fixed).catch(() => {})
      void hydrateAliyunThumbnails(fixed)
      void hydrateExternalBookMetadata(fixed)
      return fixed.length > 0
    } finally {
      isLoadingNextPage.value = false
    }
  }

  async function loadAllBooks() {
    while (hasMoreBooks.value && await loadNextPage()) {}
  }

  async function loadFromDB(force = false) {
    if (loaded.value && !force) return
    const epoch = ++loadEpoch
    try {
      if (force) {
        // A progress/metadata notification is a refresh, not an empty library.
        // Read a consistent document and publish it in one synchronous commit.
        const snapshot = await DB.getBookLibrarySnapshot(Math.max(BOOK_PAGE_SIZE, loadedBookRecordCount.value))
        if (epoch !== loadEpoch) return
        const fixed = snapshot.books.map(ensureBookMeta)
        books.value = fixed.map(withoutAliyunThumbnail)
        bookRecordCount.value = snapshot.total
        deletedBookRecordCount.value = snapshot.deleted
        loadedBookRecordCount.value = snapshot.books.length
        sources.value = snapshot.sources
        loaded.value = true
        // Hydration caches survive notifications, preventing save -> reload ->
        // metadata lookup -> save feedback loops while the reader is open.
        void hydrateAliyunThumbnails(fixed)
        void hydrateExternalBookMetadata(fixed)
        return
      }
      const [, sourceList] = await Promise.all([refreshBookCounts(), DB.getLibrarySources('book')])
      if (epoch !== loadEpoch) return
      sources.value = sourceList
      await loadNextPage()
      loaded.value = true
    } catch (e) {
      console.warn('bookLibrary loadFromDB failed', e)
      throw e
    }
  }

  function setScanProgress(label: string, scanned: number, found: number) {
    scanLabel.value = label
    scanScanned.value = scanned
    scanFound.value = found
  }

  async function appendBooks(newBooks: IBookItem[], opts: { addToLoaded?: boolean; stillCurrent?: () => boolean; existingById?: Map<string, IBookItem> } = {}) {
    if (!newBooks.length) return
    const existingById = new Map(books.value.map(book => [book.id, book]))
    if (opts.existingById) {
      for (const book of newBooks) {
        const known = opts.existingById.get(book.id)
        if (known) existingById.set(book.id, known)
      }
    } else {
      ;(await DB.getBookItemsByIds(newBooks.map(book => book.id))).forEach(book => existingById.set(book.id, book))
    }
    const normalized = newBooks.map(ensureBookMeta).map((book) => {
      const existing = existingById.get(book.id)
      if (!existing) return book
      const sourceIds = Array.from(new Set([...(existing.source_ids || (existing.source_id ? [existing.source_id] : [])), ...(book.source_ids || (book.source_id ? [book.source_id] : []))]))
      const inferred = ensureBookMeta({ ...existing, title: '', author: '', summary: '' })
      // Older reader progress writes also stamped metadata_updated_at. A stamp
      // alone must not freeze metadata that still exactly matches filename inference.
      const editedFilename = !!existing.metadata_updated_at && (
        (!!existing.title && existing.title !== inferred.title) ||
        (!!existing.author && existing.author !== inferred.author) ||
        (!!existing.summary && existing.summary !== inferred.summary)
      )
      const preserveMetadata = editedFilename || !['filename', 'thumbnail', 'unknown', undefined].includes(existing.metadata_source)
      // A scan may refresh file fields, but must never erase reader state or
      // metadata edited/enriched after the previous scan.
      return {
        ...book,
        source_ids: sourceIds,
        source_id: sourceIds[0],
        title: preserveMetadata ? existing.title || book.title : book.title,
        author: preserveMetadata ? existing.author || book.author : book.author,
        summary: preserveMetadata ? existing.summary || book.summary : book.summary,
        cover_url: preserveMetadata || (existing.metadata_updated_at && existing.cover_url) ? existing.cover_url || book.cover_url : book.cover_url,
        isbn: preserveMetadata || !!existing.metadata_updated_at ? existing.isbn || book.isbn : book.isbn,
        publisher: preserveMetadata || !!existing.metadata_updated_at ? existing.publisher || book.publisher : book.publisher,
        published_date: preserveMetadata || !!existing.metadata_updated_at ? existing.published_date || book.published_date : book.published_date,
        language: preserveMetadata || !!existing.metadata_updated_at ? existing.language || book.language : book.language,
        subjects: preserveMetadata || !!existing.metadata_updated_at ? existing.subjects || book.subjects : book.subjects,
        metadata_source: preserveMetadata ? existing.metadata_source || book.metadata_source : book.metadata_source,
        metadata_updated_at: preserveMetadata ? existing.metadata_updated_at : undefined,
        reader_engine: existing.reader_engine,
        is_favorite: existing.is_favorite,
        shelf_id: existing.shelf_id,
        view_mode: existing.view_mode,
        reading_position: existing.reading_position,
        reading_progress: existing.reading_progress,
        reading_progress_text: existing.reading_progress_text,
        reading_chapter: existing.reading_chapter,
        reading_time: existing.reading_time,
        last_read_at: existing.last_read_at,
        deleted_at: existing.deleted_at
      }
    }).filter((book) => !book.deleted_at)
    if (!normalized.length) return
    await DB.saveBookItems(normalized, opts.stillCurrent)
    if (opts.existingById) {
      for (const b of normalized) opts.existingById.set(b.id, b)
    }
    const existingByLoadedId = new Map(books.value.map((book) => [book.id, book]))
    const updates = new Map<string, IBookItem>()
    const additions: IBookItem[] = []
    for (const b of normalized) {
      if (existingByLoadedId.has(b.id)) updates.set(b.id, b)
      else if (opts.addToLoaded !== false) additions.push(b)
    }
    if (updates.size || additions.length) books.value = [...books.value.map((book) => updates.get(book.id) || book), ...additions]
    if (opts.addToLoaded !== false) {
      books.value = []
      loadedBookRecordCount.value = 0
      hydratedThumbnailIds.clear()
      hydratedExternalMetadataIds.clear()
      await refreshBookCounts()
      await loadNextPage()
    }
  }

  async function updateBookMetadata(id: string, patch: Partial<IBookItem>) {
    const idx = books.value.findIndex((b) => b.id === id)
    const current = idx >= 0 ? books.value[idx] : (await DB.getBookItemsByIds([id]).catch(() => []))[0]
    if (!current) return
    const merged: IBookItem = {
      ...current,
      ...patch,
      id: current.id,
      metadata_updated_at: Object.keys(patch).some(key => ['title','author','summary','cover_url','isbn','publisher','published_date','language','subjects','metadata_source'].includes(key)) ? Date.now() : current.metadata_updated_at
    }
    if (idx >= 0) {
      books.value = [
        ...books.value.slice(0, idx),
        merged,
        ...books.value.slice(idx + 1)
      ]
    }
    await DB.saveBookItems([merged])
  }

  async function toggleFavoriteBook(id: string) {
    const book = books.value.find((item) => item.id === id)
    if (!book) return
    await updateBookMetadata(id, { is_favorite: !book.is_favorite })
  }

  async function moveBooksToShelf(ids: string[], shelfId: string) {
    const idSet = new Set(ids)
    const updatedAt = Date.now()
    const changed = books.value.filter((book) => idSet.has(book.id)).map((book) => ({
      ...book,
      shelf_id: shelfId,
      metadata_updated_at: updatedAt
    }))
    if (!changed.length) return
    await DB.saveBookItems(changed).catch(() => {})
    books.value = books.value.map((book) => {
      if (!idSet.has(book.id)) return book
      return {
        ...book,
        shelf_id: shelfId,
        metadata_updated_at: updatedAt
      }
    })
  }

  function removeBooksByIds(ids: string[]) {
    if (!ids || ids.length === 0) return
    const removeSet = new Set(ids)
    books.value = books.value.filter((b) => !removeSet.has(b.id))
  }

  async function deleteBooksByIds(ids: string[]) {
    if (!ids || ids.length === 0) return 0
    const deletedRecordIds = new Set(books.value.filter((book) => ids.includes(book.id) && book.deleted_at).map((book) => book.id))
    await Promise.all([
      DB.deleteBookNotesByBookIds(ids).catch(() => 0),
      DB.deleteBookBookmarksByBookIds(ids).catch(() => 0)
    ])
    const deleted = await DB.deleteBookItemsByIds(ids).catch(() => 0)
    const idSet = new Set(ids)
    notesByBookId.value = Object.fromEntries(Object.entries(notesByBookId.value).filter(([bookId]) => !idSet.has(bookId)))
    bookmarksByBookId.value = Object.fromEntries(Object.entries(bookmarksByBookId.value).filter(([bookId]) => !idSet.has(bookId)))
    removeBooksByIds(ids)
    const removed = deleted || ids.length
    bookRecordCount.value = Math.max(0, bookRecordCount.value - removed)
    deletedBookRecordCount.value = Math.max(0, deletedBookRecordCount.value - deletedRecordIds.size)
    return removed
  }

  async function saveSource(source: ILibrarySource, stillCurrent?: () => boolean) {
    const index = sources.value.findIndex(item => item.id === source.id)
    const nextSource = index >= 0 ? { ...source, created_at: sources.value[index].created_at } : source
    await DB.saveLibrarySource(nextSource, stillCurrent)
    if (index >= 0) sources.value[index] = nextSource
    else sources.value.push(nextSource)
  }

  async function deleteSource(sourceId: string) {
    const deleted = await DB.deleteBookLibrarySource(sourceId)
    sources.value = sources.value.filter(source => source.id !== sourceId)
    books.value = books.value.flatMap((book) => {
      const sourceIds = (book.source_ids || (book.source_id ? [book.source_id] : [])).filter(id => id !== sourceId)
      return sourceIds.length ? [{ ...book, source_ids: sourceIds, source_id: sourceIds[0] }] : []
    })
    await refreshBookCounts()
    loadedBookRecordCount.value = books.value.length
    return deleted
  }

  async function reconcileSource(sourceId: string, seenIds: string[], stillCurrent?: () => boolean) {
    const removed = await DB.reconcileBookLibrarySource(sourceId, seenIds, stillCurrent)
    const seen = new Set(seenIds)
    books.value = books.value.flatMap((book) => {
      const sourceIds = book.source_ids || (book.source_id ? [book.source_id] : [])
      if (!sourceIds.includes(sourceId) || seen.has(book.id)) return [book]
      const next = sourceIds.filter(id => id !== sourceId)
      return next.length ? [{ ...book, source_ids: next, source_id: next[0] }] : []
    })
    await refreshBookCounts()
    loadedBookRecordCount.value = books.value.length
    return removed
  }

  async function moveBooksToTrash(ids: string[]) {
    if (!ids || ids.length === 0) return 0
    const idSet = new Set(ids)
    const deletedAt = Date.now()
    const changed = books.value.filter((book) => idSet.has(book.id) && !book.deleted_at).map((book) => ({
      ...book,
      deleted_at: deletedAt,
      is_favorite: false,
      metadata_updated_at: deletedAt
    }))
    if (!changed.length) return 0
    await DB.saveBookItems(changed).catch(() => {})
    books.value = books.value.map((book) => {
      if (!idSet.has(book.id) || book.deleted_at) return book
      return {
        ...book,
        deleted_at: deletedAt,
        is_favorite: false,
        metadata_updated_at: deletedAt
      }
    })
    deletedBookRecordCount.value += changed.length
    return changed.length
  }

  async function restoreBooksFromTrash(ids: string[]) {
    if (!ids || ids.length === 0) return 0
    const idSet = new Set(ids)
    const updatedAt = Date.now()
    const changed = books.value.filter((book) => idSet.has(book.id) && book.deleted_at).map((book) => ({
      ...book,
      deleted_at: undefined,
      metadata_updated_at: updatedAt
    }))
    if (!changed.length) return 0
    await DB.saveBookItems(changed).catch(() => {})
    books.value = books.value.map((book) => {
      if (!idSet.has(book.id) || !book.deleted_at) return book
      return {
        ...book,
        deleted_at: undefined,
        metadata_updated_at: updatedAt
      }
    })
    deletedBookRecordCount.value = Math.max(0, deletedBookRecordCount.value - changed.length)
    return changed.length
  }

  async function loadNotesByBookId(bookId: string): Promise<IBookNote[]> {
    if (!bookId) return []
    const list = await DB.getBookNotesByBookId(bookId).catch(() => [])
    notesByBookId.value = {
      ...notesByBookId.value,
      [bookId]: list
    }
    return list
  }

  async function loadAllBookAnnotations(): Promise<void> {
    const ids = activeBookIds.value
    const [notes, bookmarks] = await Promise.all([
      DB.getAllBookNotes().catch(() => []),
      DB.getAllBookBookmarks().catch(() => [])
    ])
    const nextNotes: Record<string, IBookNote[]> = {}
    for (const note of notes) {
      if (!ids.has(note.book_id)) continue
      nextNotes[note.book_id] = [...(nextNotes[note.book_id] || []), note]
    }
    const nextBookmarks: Record<string, IBookBookmark[]> = {}
    for (const bookmark of bookmarks) {
      if (!ids.has(bookmark.book_id)) continue
      nextBookmarks[bookmark.book_id] = [...(nextBookmarks[bookmark.book_id] || []), bookmark]
    }
    notesByBookId.value = nextNotes
    bookmarksByBookId.value = nextBookmarks
  }

  async function appendBookNote(note: IBookNote) {
    await DB.saveBookNotes([note]).catch(() => {})
    const current = notesByBookId.value[note.book_id] || []
    notesByBookId.value = {
      ...notesByBookId.value,
      [note.book_id]: [...current.filter((item) => item.id !== note.id), note]
    }
    syncGlobalTagsFromNotes([note])
    noteTags.value = loadGlobalNoteTags()
  }

  async function loadBookmarksByBookId(bookId: string): Promise<IBookBookmark[]> {
    if (!bookId) return []
    const list = await DB.getBookBookmarksByBookId(bookId).catch(() => [])
    bookmarksByBookId.value = {
      ...bookmarksByBookId.value,
      [bookId]: list
    }
    return list
  }

  async function appendBookBookmark(bookmark: IBookBookmark) {
    await DB.saveBookBookmarks([bookmark]).catch(() => {})
    const current = bookmarksByBookId.value[bookmark.book_id] || []
    bookmarksByBookId.value = {
      ...bookmarksByBookId.value,
      [bookmark.book_id]: [...current.filter((item) => item.id !== bookmark.id), bookmark]
    }
  }

  async function deleteBookBookmarksByIds(bookId: string, ids: string[]) {
    if (!bookId || !ids.length) return 0
    const bookmarks = selectAnnotationIds(bookmarksByBookId.value[bookId] || [], ids)
    return removeAnnotationSnapshot(captureAnnotations(bookId, { notes: [], bookmarks }))
  }

  async function updateBookNote(noteId: string, patch: { note?: string; color?: number; tags?: string[] }): Promise<IBookNote | null> {
    for (const [bookId, list] of Object.entries(notesByBookId.value)) {
      const idx = list.findIndex((note) => note.id === noteId)
      if (idx < 0) continue
      const updated = applyBookNotePatch(list[idx], patch)
      await DB.saveBookNotes([updated]).catch(() => {})
      notesByBookId.value = {
        ...notesByBookId.value,
        [bookId]: [
          ...list.slice(0, idx),
          updated,
          ...list.slice(idx + 1)
        ]
      }
      return updated
    }
    return null
  }

  async function deleteBookNotesByIds(bookId: string, ids: string[]) {
    if (!bookId || !ids.length) return 0
    const notes = selectAnnotationIds(notesByBookId.value[bookId] || [], ids)
    return removeAnnotationSnapshot(captureAnnotations(bookId, { notes, bookmarks: [] }))
  }

  async function removeAnnotationSnapshot(plan: AnnotationRemoval, stillCurrent?: () => boolean) {
    const { bookId } = plan
    const removed = await updateLibrary(data => applyAnnotationRemoval(data, plan), stillCurrent)
    // A write can finish after a navigation or a new entry. Update only this book's confirmed rows.
    if (plan.notes.length) notesByBookId.value = { ...notesByBookId.value, [bookId]: withoutConfirmed(notesByBookId.value[bookId] || [], plan.notes) }
    if (plan.bookmarks.length) bookmarksByBookId.value = { ...bookmarksByBookId.value, [bookId]: withoutConfirmed(bookmarksByBookId.value[bookId] || [], plan.bookmarks) }
    return removed
  }

  async function refreshBookAnnotations(bookId: string, stillCurrent?: () => boolean) {
    const rows = await updateLibrary(data => ({
      notes: data.notes.filter(row => row.book_id === bookId),
      bookmarks: data.bookmarks.filter(row => row.book_id === bookId)
    }), stillCurrent)
    if (!stillCurrent || stillCurrent()) {
      notesByBookId.value = { ...notesByBookId.value, [bookId]: rows.notes }
      bookmarksByBookId.value = { ...bookmarksByBookId.value, [bookId]: rows.bookmarks }
    }
    return rows
  }

  async function deleteAllBookNotesByBookId(bookId: string) {
    await DB.deleteBookNotesByBookIds([bookId]).catch(() => {})
    notesByBookId.value = {
      ...notesByBookId.value,
      [bookId]: []
    }
  }

  async function deleteAllBookBookmarksByBookId(bookId: string) {
    await DB.deleteBookBookmarksByBookIds([bookId]).catch(() => {})
    bookmarksByBookId.value = {
      ...bookmarksByBookId.value,
      [bookId]: []
    }
  }

  function addNoteTag(tag: string) {
    const trimmed = tag.trim()
    if (!trimmed || noteTags.value.includes(trimmed)) return
    noteTags.value = [...noteTags.value, trimmed].sort((a, b) => a.localeCompare(b))
    saveGlobalNoteTags(noteTags.value)
  }

  async function removeNoteTag(tag: string): Promise<number> {
    if (!tag.trim()) return 0
    noteTags.value = noteTags.value.filter((item) => item !== tag.trim())
    saveGlobalNoteTags(noteTags.value)
    const affectedBooks = new Map<string, IBookNote[]>()
    for (const [bookId, list] of Object.entries(notesByBookId.value)) {
      const updated = stripGlobalTagFromNotes(tag, list)
      if (updated.some((note, i) => note !== list[i])) {
        affectedBooks.set(bookId, updated)
      }
    }
    if (!affectedBooks.size) return 0
    const allUpdated = Array.from(affectedBooks.values()).flat()
    await DB.saveBookNotes(allUpdated).catch(() => {})
    for (const [bookId, updated] of affectedBooks) {
      notesByBookId.value = { ...notesByBookId.value, [bookId]: updated }
    }
    return allUpdated.length
  }

  async function renameNoteTag(oldTag: string, newTag: string): Promise<number> {
    const old = oldTag.trim()
    const next = newTag.trim()
    if (!old || !next || old === next || !noteTags.value.includes(old)) return 0
    noteTags.value = noteTags.value.map((item) => item === old ? next : item)
    saveGlobalNoteTags(noteTags.value)
    const affectedBooks = new Map<string, IBookNote[]>()
    for (const [bookId, list] of Object.entries(notesByBookId.value)) {
      const updated = list.map((note) => {
        const current = note.tags || []
        if (!current.includes(old)) return note
        return { ...renameAnnotationTag(note, old, next), updated_at: Date.now() }
      })
      if (updated.some((note, i) => note !== list[i])) {
        affectedBooks.set(bookId, updated)
      }
    }
    if (!affectedBooks.size) return 0
    const allUpdated = Array.from(affectedBooks.values()).flat()
    await DB.saveBookNotes(allUpdated).catch(() => {})
    for (const [bookId, updated] of affectedBooks) {
      notesByBookId.value = { ...notesByBookId.value, [bookId]: updated }
    }
    return allUpdated.length
  }

  function setIsScanning(v: boolean, errMsg = '') {
    isScanning.value = v
    if (!v) {
      scanLabel.value = ''
      scanScanned.value = 0
      scanFound.value = 0
    }
    scanError.value = errMsg
  }

  async function markScanFinished() {
    lastScanAt.value = Date.now()
    saveJson(LS_LASTSCAN, lastScanAt.value)
    books.value = []
    loadedBookRecordCount.value = 0
    hydratedThumbnailIds.clear()
    await refreshBookCounts()
    await loadNextPage()
  }

  function setSubTab(t: BookSubTab) {
    subTab.value = t
    saveJson(LS_SUBTAB, t)
  }

  function setSortMode(mode: BookManagerSortMode) {
    const normalized = normalizeBookSortMode(mode)
    sortMode.value = normalized
    sortOrder.value = normalizeBookSortOrder(sortOrder.value, normalized)
    saveJson(LS_MANAGER_SORT, normalized)
    saveJson(LS_MANAGER_SORT_ORDER, sortOrder.value)
  }

  function setSortOrder(order: BookManagerSortOrder) {
    sortOrder.value = normalizeBookSortOrder(order, sortMode.value)
    saveJson(LS_MANAGER_SORT_ORDER, sortOrder.value)
  }

  function setViewMode(mode: BookViewMode) {
    viewMode.value = mode
    saveJson(LS_VIEW_MODE, mode)
  }

  async function clearAll() {
    await DB.clearBookItems().catch(() => {})
    books.value = []
    bookRecordCount.value = 0
    deletedBookRecordCount.value = 0
    loadedBookRecordCount.value = 0
    hydratedThumbnailIds.clear()
    externalMetadataQueue.clear()
    externalMetadataResultCache.clear()
    externalMetadataInFlight.clear()
    if (externalMetadataRetryTimer) clearTimeout(externalMetadataRetryTimer)
    externalMetadataRetryTimer = undefined
    notesByBookId.value = {}
    bookmarksByBookId.value = {}
    lastScanAt.value = 0
    saveJson(LS_LASTSCAN, 0)
  }

  return {
    books,
    sources,
    hasMoreBooks,
    isLoadingNextPage,
    activeBooks,
    deletedBooks,
    notesByBookId,
    bookmarksByBookId,
    loaded,
    isScanning,
    scanLabel,
    scanScanned,
    scanFound,
    scanError,
    lastScanAt,
    subTab,
    sortMode,
    sortOrder,
    viewMode,
    noteTags,
    totalCount,
    deletedCount,
    allHighlights,
    allNotes,
    allBookmarks,
    byShelf,
    recentlyAdded,
    byAuthor,
    byFormat,
    byFolder,
    loadFromDB,
    loadNextPage,
    loadAllBooks,
    setScanProgress,
    appendBooks,
    updateBookMetadata,
    loadNotesByBookId,
    loadAllBookAnnotations,
    appendBookNote,
    loadBookmarksByBookId,
    appendBookBookmark,
    deleteBookBookmarksByIds,
    removeAnnotationSnapshot,
    refreshBookAnnotations,
    updateBookNote,
    deleteBookNotesByIds,
    deleteAllBookNotesByBookId,
    deleteAllBookBookmarksByBookId,
    removeBooksByIds,
    deleteBooksByIds,
    saveSource,
    deleteSource,
    reconcileSource,
    moveBooksToTrash,
    restoreBooksFromTrash,
    toggleFavoriteBook,
    moveBooksToShelf,
    setIsScanning,
    markScanFinished,
    setSubTab,
    setSortMode,
    setSortOrder,
    setViewMode,
    addNoteTag,
    removeNoteTag,
    renameNoteTag,
    clearAll
  }
})

export default useBookLibraryStore
