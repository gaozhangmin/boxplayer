import {decodeInlineBook} from '../../bookSourceBuffer'
import { getFormat } from './bookReaderCapabilities'
import { normalizeReaderPosition, type BookReaderPosition } from './bookReaderState'
import { buildInitialReaderPosition, normalizeReaderPercentage, serializeReaderPositionForJump } from './bookReaderParity'
import { buildBookHighlight, toBookNote } from './bookNotes'
import { buildBookBookmark } from './bookBookmarks'
import type { IBookItem } from '../types/book'
import type { IBookNote } from '../types/bookNote'
import type { IBookBookmark } from '../types/bookBookmark'
import { extractTextFromHtml, type BookAIContextSource } from './bookAI'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.js?url'

export interface BookReaderOptions {
  sourceUrl: string
  ext: string
  container: HTMLElement
  initialPosition?: BookReaderPosition
  readerMode?: 'single' | 'double' | 'scroll'
  isDarkMode?: boolean
  fontSize?: number
  isIndent?: boolean
  isHyphenation?: boolean
  isBionic?: boolean
  paraSpacingValue?: string
  lineHeight?: string
  textAlign?: string
  backgroundColor?: string
  textColor?: string
  fontFamily?: string
  subFontFamily?: string
  margin?: number
  letterSpacing?: number
  isBold?: boolean
  isItalic?: boolean
  isUnderline?: boolean
  isShadow?: boolean
  isSliding?: boolean
  isOrphanWidow?: boolean
  isAllowScript?: boolean
  isAutoScroll?: boolean
  isOverwriteText?: boolean
  isOverwriteLink?: boolean
  scale?: number
  bookLayout?: string
  convertChinese?: string
  fullTranslationMode?: string
  textOrientation?: string
  customCSS?: string
  isStartFromEven?: boolean
}

export interface BookChapter {
  label: string
  href?: string
  id?: string
  subitems?: BookChapter[]
  [key: string]: unknown
}

export interface BookSearchResult {
  id: string
  excerpt: string
  chapterTitle: string
  keyword: string
  position: BookReaderPosition
}

export interface BookReferResult {
  handled: boolean
  externalHref?: string
  footnoteHtml?: string
  href?: string
  isJump?: boolean
}

export interface BookReaderHandle {
  rendition: any
  prev: () => Promise<void>
  next: () => Promise<void>
  goToChapter: (index: number) => Promise<void>
  goToPercentage: (percentage: number) => Promise<void>
  search: (query: string) => Promise<BookSearchResult[]>
  goToSearchResult: (result: BookSearchResult) => Promise<void>
  goToNote: (note: IBookNote) => Promise<void>
  goToBookmark: (bookmark: IBookBookmark) => Promise<void>
  goToPosition: (position: BookReaderPosition) => Promise<void>
  goToHrefInDocument: (href: string, doc: Document) => Promise<void>
  handleLinkClick: (event: Event) => Promise<BookReferResult | null>
  renderHighlights: (notes: IBookNote[]) => Promise<void>
  createHighlight: (book: IBookItem, noteText?: string, color?: number) => Promise<IBookNote | null>
  updateHighlight: (note: IBookNote) => Promise<void>
  removeHighlight: (note: IBookNote) => Promise<void>
  createBookmark: (book: IBookItem) => Promise<IBookBookmark>
  getVisibleText: () => Promise<string>
  getAudioText: () => Promise<string>
  getBookAIContextSource: (book: IBookItem,signal?:AbortSignal) => Promise<BookAIContextSource>
  highlightAudioText: (text: string) => void
  nextChapter: () => Promise<void>
  getChapters: () => BookChapter[]
  getPosition: () => BookReaderPosition
  recordPosition: () => Promise<BookReaderPosition>
  getProgressText: () => string
  applyStyles: () => void
  updateColors: (bg: string, fg: string) => void
  getBatchTransTexts: () => Promise<string[]>
  handleBatchTransResult: (texts: string[], translations: string[]) => void
  getBookCover: () => Promise<string | null>
  getPlainText: () => Promise<string>
  destroy: () => void
  _ReaderKit: RenderKitModule
  _contentBuffer: ArrayBuffer
}

/** ReaderKit consumes the class API, while the bundled PDF.js v3 exposes the same task as a function. */
export function createReaderTextLayer<T>(renderTextLayer: (options: T) => { promise: Promise<unknown> }) {
  return class ReaderTextLayer {
    constructor(private readonly options: T) {}
    render() { return renderTextLayer(this.options).promise }
  }
}

export async function getReaderCover(
  format: string,
  rendition: { book?: { getCover?: () => Promise<Blob | null> }; getMetadata?: () => Promise<{ cover?: string }> },
): Promise<string | null> {
  // A plain-text book does not contain artwork. EPUB's optional getCover may legitimately return null.
  if (format === 'TXT') return null
  try {
    if (format === 'EPUB' && rendition.book?.getCover) {
      const cover = await rendition.book.getCover()
      if (!cover) return null
      return await new Promise<string | null>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
        reader.onerror = reader.onabort = () => resolve(null)
        reader.readAsDataURL(cover)
      })
    }
    return (await rendition.getMetadata?.())?.cover || null
  } catch {
    return null
  }
}

async function configurePdfJsWorker() {
  const pdfjsLib = await import('pdfjs-dist')
  const pdfjs = pdfjsLib as any
  if (pdfjs?.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
  }
  const scope = globalThis as any
  scope.pdfjsLib = {
    ...(scope.pdfjsLib || {}),
    ...pdfjs,
    TextLayer: pdfjs.TextLayer ?? createReaderTextLayer(pdfjs.renderTextLayer),
    GlobalWorkerOptions: pdfjs?.GlobalWorkerOptions
  }
}

type RenderKitModule = typeof import('../vendor/reader/readerkit.min.js')
const READER_RENDER_SETTLE_TIMEOUT_MS = 1800
const BOOK_FETCH_TIMEOUT_MS = 60000

function createReaderOptions(options: BookReaderOptions) {
  const isScroll = options.readerMode === 'scroll'
  return {
    format: getFormat(options.ext),
    readerMode: options.readerMode || 'single',
    flow: isScroll ? 'scrolled-doc' : 'paginated',
    spread: isScroll ? 'none' : (options.readerMode === 'double' ? 'auto' : 'none'),
    charset: 'utf-8',
    animation: '',
    convertChinese: options.convertChinese || 'none',
    bookLayout: options.bookLayout || '',
    parserRegex: '',
    fullTranslationMode: options.fullTranslationMode || 'no',
    textOrientation: options.textOrientation || '',
    isDarkMode: options.isDarkMode ? 'yes' : 'no',
    backgroundColor: options.backgroundColor || '',
    textColor: options.textColor || '',
    isMobile: 'no',
    isIndent: options.isIndent === false ? 'no' : 'yes',
    isHyphenation: options.isHyphenation ? 'yes' : 'no',
    isStartFromEven: options.isStartFromEven ? 'yes' : 'no',
    isAllowScript: 'no', // Untrusted book scripts cannot share the native reader's IPC origin.
    isBionic: options.isBionic ? 'yes' : 'no',
    password: '',
    scale: options.scale || 1,
    fontSize: options.fontSize || 18,
    lineHeight: options.lineHeight || '1.5',
    textAlign: options.textAlign || '',
    isConvertPDF: 'no',
    ocrLang: 'chi_sim',
    externalWorker: {},
    ocrEngine: 'tesseract',
    serverRegion: 'global',
    paraSpacing: options.paraSpacingValue || '24',
    paraSpacingValue: options.paraSpacingValue || '24',
    titleSizeValue: '1.2',
    isScannedPDF: 'no'
  }
}

export function createReaderStyleConfig(options: BookReaderOptions) {
  const fullTranslationEnabled = options.fullTranslationMode === 'both' || options.fullTranslationMode === 'target'
  const readerConfig: Record<string, string> = {
    readerMode: options.readerMode || 'double',
    bookLayout: options.bookLayout || '',
    textOrientation: options.textOrientation || '',
    backgroundColor: options.backgroundColor || '',
    textColor: options.textColor || '',
    fontSize: String(options.fontSize || 18),
    lineHeight: options.lineHeight || '1.5',
    textAlign: options.textAlign || '',
    isIndent: options.isIndent === false ? 'no' : 'yes',
    isHyphenation: options.isHyphenation ? 'yes' : 'no',
    isBionic: options.isBionic ? 'yes' : 'no',
    paraSpacing: options.paraSpacingValue || '24',
    isDarkMode: options.isDarkMode ? 'yes' : 'no',
    isOverwriteText: options.isOverwriteText ? 'yes' : (options.textColor ? 'yes' : 'no'),
    isOverwriteLink: options.isOverwriteLink ? 'yes' : 'no',
    appSkin: options.isDarkMode ? 'night' : 'default',
    isOSNight: 'no',
    fontFamily: options.fontFamily || '',
    subFontFamily: options.subFontFamily || '',
    isBold: options.isBold ? 'yes' : 'no',
    isItalic: options.isItalic ? 'yes' : 'no',
    isUnderline: options.isUnderline ? 'yes' : 'no',
    isShadow: options.isShadow ? 'yes' : 'no',
    isSliding: options.isSliding ? 'yes' : 'no',
    isOrphanWidow: options.isOrphanWidow === false ? 'no' : 'yes',
    isAllowScript: 'no', // Untrusted book scripts cannot share the native reader's IPC origin.
    isAutoScroll: options.isAutoScroll ? 'yes' : 'no',
    isStartFromEven: options.isStartFromEven ? 'yes' : 'no',
    customCSS: options.customCSS || '',
    margin: String(options.margin ?? 0),
    letterSpacing: String(options.letterSpacing ?? 0),
    fullTranslationMode: options.fullTranslationMode || 'no'
  }
  return {
    getReaderConfig: (key: string) => readerConfig[key] || '',
    getAllListConfig: (key?: string) => (key === 'fullTranslationBooks' && fullTranslationEnabled ? [''] : []),
    getObjectConfig: () => ({})
  }
}

export function applyReaderDefaultCss(container: HTMLElement, ReaderKit: RenderKitModule, options: BookReaderOptions) {
  const styleHelper = (ReaderKit as any).StyleHelper
  if (!styleHelper?.getDefaultCss) return false
  const css = styleHelper.getDefaultCss(createReaderStyleConfig(options), '')
  if (!css) return false
  for (const iframe of Array.from(container.querySelectorAll('iframe'))) {
    const doc = iframe.contentDocument
    if (!doc?.head) continue
    let style = doc.getElementById('default-style') as HTMLStyleElement | null
    if (!style) {
      style = doc.createElement('style')
      style.id = 'default-style'
      doc.head.appendChild(style)
    }
    style.textContent = css
  }
  return true
}

/** ReaderKit owns pagination on body. Never nest another column layout on html. */
export function applyDoublePageCss(container: HTMLElement, _readerMode: string) {
  for (const iframe of Array.from(container.querySelectorAll('iframe'))) {
    const doc = iframe.contentDocument
    if (!doc) continue
    doc.getElementById('kookit-double-page-override')?.remove()
    doc.getElementById('kookit-single-page-override')?.remove()
    if (doc.documentElement.getAttribute('data-boxplayer-double-page') === 'true') {
      for (const property of ['column-count', 'column-width', 'column-gap']) doc.documentElement.style.removeProperty(property)
      doc.documentElement.removeAttribute('data-boxplayer-double-page')
    }
  }
}

async function fetchBookBuffer(sourceUrl: string): Promise<ArrayBuffer> {
  if(sourceUrl.startsWith('data:'))return decodeInlineBook(sourceUrl)
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), BOOK_FETCH_TIMEOUT_MS)
  try {
    const resp = await fetch(sourceUrl, { signal: controller.signal })
    if (!resp.ok) throw new Error(`书籍加载失败 HTTP ${resp.status}`)
    return await resp.arrayBuffer()
  } catch (error) {
    if (controller.signal.aborted) throw new Error('书籍下载超时，请重试')
    throw error
  } finally {
    window.clearTimeout(timeoutId)
  }
}

function readProgressText(rendition: any): string {
  try {
    const position = rendition?.getPosition?.()
    if (position?.percentage !== undefined && position.percentage !== '') {
      const numeric = Number(position.percentage)
      if (Number.isFinite(numeric)) return `${Math.round(numeric * 100)}%`
    }
    if (position?.page) return String(position.page)
    if (position?.chapterTitle) return String(position.chapterTitle)
  } catch {}
  return '-'
}

export async function readRecordedReaderPosition(rendition: any): Promise<BookReaderPosition> {
  await rendition?.record?.()
  return normalizeReaderPosition(rendition?.getPosition?.())
}

function flattenChapters(chapters: any[]): BookChapter[] {
  const flat: BookChapter[] = []
  const walk = (items: any[]) => {
    for (const item of items || []) {
      flat.push(item)
      if (Array.isArray(item?.subitems)) walk(item.subitems)
    }
  }
  walk(chapters)
  return flat
}

function stripHtml(input = ''): string {
  return input
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function getChapterSnapshots(rendition: any, chapters: BookChapter[], visibleTextFallback: string,signal?:AbortSignal) {
  signal?.throwIfAborted()
  const docs = await rendition.getChapterDoc?.() || []
  signal?.throwIfAborted()
  const snapshots = []
  if (Array.isArray(docs) && docs.length) {
    for (let index = 0; index < docs.length; index++) {
      signal?.throwIfAborted()
      const raw = docs[index]
      let doc = raw?.documentElement || raw?.body ? (raw as Document) : null
      if(!doc){
        let html=raw?.html||raw?.content||(typeof raw?.text==='string'?raw.text:'')
        if(raw?.text?.createDocument)doc=await raw.text.createDocument()
        else if(raw?.text?.load){const response=await fetch(await raw.text.load(),{signal});if(!response.ok)throw Error('读取书籍章节失败');html=await response.text()}
        if(!doc&&html)doc=new DOMParser().parseFromString(String(html),'text/html')
      }
      signal?.throwIfAborted()
      const text = doc ? (doc.body?.textContent || doc.documentElement?.textContent || '').trim() : ''
      if (!text) continue
      snapshots.push({
        index,
        title: raw?.label || chapters[index]?.label || `章节 ${index + 1}`,
        text,
        href: raw?.href || chapters[index]?.href,
        doc:doc||undefined
      })
    }
  }
  if (!snapshots.length && visibleTextFallback) {
    const position = normalizeReaderPosition(rendition.getPosition?.())
    const index = Number(position.chapterDocIndex || 0)
    snapshots.push({
      index,
      title: chapters[index]?.label || position.chapterTitle || '当前章节',
      text: visibleTextFallback,
      href: chapters[index]?.href
    })
  }
  return snapshots
}

function parseSearchPosition(raw: any): BookReaderPosition {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return normalizeReaderPosition(parsed)
  } catch {
    return {}
  }
}

function getSelectedText(container: HTMLElement): string {
  const docs = Array.from(container.querySelectorAll('iframe'))
    .map((iframe) => iframe.contentDocument)
    .filter(Boolean) as Document[]
  for (const doc of docs) {
    const text = doc.getSelection?.()?.toString() || ''
    if (text.trim()) return text
  }
  return window.getSelection?.()?.toString() || ''
}

function findDocumentNodeByHref(doc: Document, href: string): Element | null {
  const id = href.split('#').reverse()[0]
  if (!id) return null
  const escape = (globalThis as any).CSS?.escape
  const selector = `#${escape ? escape(id) : id.replace(/"/g, '\\"')}`
  try {
    return doc.body.querySelector(selector)
  } catch {
    return null
  }
}

async function getVisibleText(rendition: any): Promise<string> {
  try {
    const text = await rendition.visibleText?.()
    return Array.isArray(text) ? text.join(' ') : String(text || '')
  } catch {
    return ''
  }
}

async function getAudioText(rendition: any): Promise<string> {
  try {
    const text = await rendition.audioText?.()
    if (Array.isArray(text)) {
      return text.map((item) => (typeof item === 'string' ? item : item?.text || '')).join(' ')
    }
    if (text) return typeof text === 'string' ? text : String(text?.text || text)
  } catch {}
  return getVisibleText(rendition)
}

async function extractPdfText(content: ArrayBuffer): Promise<string> {
  const pdfjsLib = await import('pdfjs-dist')
  const pdfjs = pdfjsLib as any
  const document = await pdfjs.getDocument({ data: content.slice(0) }).promise
  try {
    const pages: string[] = []
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber)
      const textContent = await page.getTextContent()
      pages.push((textContent.items || []).map((item: any) => item.str || '').join(''))
    }
    return pages.filter(Boolean).join('\n\n')
  } finally {
    await document.destroy?.()
  }
}

export async function waitForReaderRender(renderResult: unknown): Promise<void> {
  if (!renderResult || typeof (renderResult as PromiseLike<void>).then !== 'function') return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    renderResult as PromiseLike<void>,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, READER_RENDER_SETTLE_TIMEOUT_MS)
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

export function normalizeReaderSearchResults(items: any[]): BookSearchResult[] {
  return (items || []).map((item, index) => {
    const rawPosition = (() => {
      try {
        return typeof item?.cfi === 'string' ? JSON.parse(item.cfi) : item?.cfi
      } catch {
        return {}
      }
    })()
    const position = parseSearchPosition(rawPosition)
    const idSeed = item?.text || item?.excerpt || item?.cfi || index
    return {
      id: `${index}-${idSeed}`,
      excerpt: stripHtml(item?.excerpt || item?.text || ''),
      chapterTitle: String(rawPosition?.chapterTitle || position.chapterTitle || ''),
      keyword: String(rawPosition?.keyword || item?.keyword || ''),
      position
    }
  })
}

export async function createBookReader(options: BookReaderOptions, cachedContent?: ArrayBuffer): Promise<BookReaderHandle> {
  await configurePdfJsWorker().catch(error=>{throw new Error("初始化 PDF 模块："+String(error?.message||error))})
  const ReaderKit: RenderKitModule = await import('../vendor/reader/readerkit.min.js').catch(error=>{throw new Error('加载阅读模块：'+String(error?.message||error))})
  const content = cachedContent || await fetchBookBuffer(options.sourceUrl).catch(error=>{throw new Error('读取书籍内容：'+String(error?.message||error))})
  const readerOptions = createReaderOptions(options)
  const rendition = ReaderKit.BookHelper.getRendition(content, readerOptions, ReaderKit)
  options.container.innerHTML = ''
  if (readerOptions.format === 'TXT') {
    await waitForReaderRender(rendition.renderTo(options.container, options.initialPosition || {}))
  } else {
    await waitForReaderRender(rendition.renderTo(options.container)).catch(error=>{throw new Error('渲染 '+readerOptions.format+'：'+String(error?.message||error))})
  }
  const chapterDocs = rendition.getChapterDoc?.() || []
  if (chapterDocs.length > 0) {
    // ReaderKit may leave a position jump pending for a malformed or slow EPUB.
    // The book itself is already rendered, so do not keep the reader shell loading forever.
    await waitForReaderRender(rendition.goToPosition?.(serializeReaderPositionForJump(buildInitialReaderPosition(options.initialPosition))))
  }
  applyReaderDefaultCss(options.container, ReaderKit, options)
  applyDoublePageCss(options.container, options.readerMode || 'single')

  return {
    rendition,
    prev: async () => {
      await rendition.prev?.()
    },
    next: async () => {
      await rendition.next?.()
    },
    goToChapter: async (index: number) => {
      await rendition.goToChapterIndex?.(index)
    },
    goToPercentage: async (percentage: number) => {
      await rendition.goToPercentage?.(normalizeReaderPercentage(percentage))
    },
    search: async (query: string) => normalizeReaderSearchResults((await rendition.doSearch?.(query)) || []),
    goToSearchResult: async (result: BookSearchResult) => {
      await rendition.goToPosition?.(serializeReaderPositionForJump(result.position))
      if (result.keyword) {
        rendition.highlightSearchNode?.(result.keyword, 'background: #f3a6a68c;')
      }
    },
    goToNote: async (note: IBookNote) => {
      await rendition.goToPosition?.(serializeReaderPositionForJump(note.position))
    },
    goToBookmark: async (bookmark: IBookBookmark) => {
      await rendition.goToPosition?.(serializeReaderPositionForJump(bookmark.position))
    },
    goToPosition: async (position: BookReaderPosition) => {
      await rendition.goToPosition?.(serializeReaderPositionForJump(position))
    },
    goToHrefInDocument: async (href: string, doc: Document) => {
      await rendition.goToNode?.(findDocumentNodeByHref(doc, href) || doc.body)
    },
    handleLinkClick: async (event: Event) => {
      const href = rendition.getTargetHref?.(event)
      if (!href) return null
      const result = await rendition.handleLinkJump?.(href, event)
      if (!result?.handled) return null
      if (result.external) return { handled: true, externalHref: href }
      const refer: BookReferResult = {
        handled: true,
        href: result.href || '',
        isJump: !!result.isJump
      }
      if (result.isShowMenu) {
        const footnote = await rendition.getFootnoteContent?.(result.node)
        if (!footnote?.handled) return refer
        refer.footnoteHtml = String(footnote.content || '')
      }
      return refer
    },
    renderHighlights: async (notes: IBookNote[]) => {
      if (!notes.length) return
      await rendition.renderHighlighters?.(notes.map(toBookNote), () => {})
    },
    createHighlight: async (book: IBookItem, noteText?: string, color = 0) => {
      const text = getSelectedText(options.container)
      if (!text.trim()) return null
      const position = normalizeReaderPosition(rendition.getPosition?.())
      const chapterIndex = Number(position.chapterDocIndex || 0)
      const range = JSON.stringify((await rendition.getHightlightCoords?.(chapterIndex)) || [])
      const note = buildBookHighlight({
        book,
        text,
        position,
        range,
        note: noteText,
        color
      })
      await rendition.createOneNote?.(toBookNote(note), () => {})
      return note
    },
    updateHighlight: async (note: IBookNote) => {
      await rendition.removeOneNote?.(note.id, note.chapter_index)
      await rendition.createOneNote?.(toBookNote(note), () => {})
    },
    removeHighlight: async (note: IBookNote) => {
      await rendition.removeOneNote?.(note.id, note.chapter_index)
    },
    createBookmark: async (book: IBookItem) => {
      const position = normalizeReaderPosition(rendition.getPosition?.())
      return buildBookBookmark({
        book,
        position,
        visibleText: await getVisibleText(rendition)
      })
    },
    getVisibleText: async () => getVisibleText(rendition),
    getAudioText: async () => getAudioText(rendition),
    getPlainText: async () => (getFormat(options.ext) === 'PDF' ? extractPdfText(content) : getAudioText(rendition)),
    getBookCover: () => getReaderCover(readerOptions.format, rendition),
    getBookAIContextSource: async (book: IBookItem,signal?:AbortSignal) => {
      signal?.throwIfAborted()
      const chapters = flattenChapters(rendition.getChapter?.() || [])
      const audioText = await getAudioText(rendition)
      const visibleText = await getVisibleText(rendition)
      return {
        bookId: book.id,
        sourceHash: `${book.id}:${book.updated_at || ''}:${book.size || 0}`,
        title: book.title || book.file_name || '未知书籍',
        author: book.author || '',
        chapters: await getChapterSnapshots(rendition, chapters, audioText || visibleText,signal),
        currentPosition: normalizeReaderPosition(rendition.getPosition?.()),
        visibleText,
        chapterText: audioText || visibleText
      }
    },
    highlightAudioText: (text: string) => {
      try {
        rendition.highlightAudioNode?.(text, 'background: #f3a6a68c;')
      } catch {}
    },
    nextChapter: async () => {
      if (rendition.nextChapter) await rendition.nextChapter()
      else await rendition.next?.()
    },
    getChapters: () => flattenChapters(rendition.getChapter?.() || []),
    getPosition: () => normalizeReaderPosition(rendition.getPosition?.()),
    recordPosition: () => readRecordedReaderPosition(rendition),
    getProgressText: () => readProgressText(rendition),
    applyStyles: () => applyReaderDefaultCss(options.container, ReaderKit, options),
    updateColors: (bg: string, fg: string) => {
      options.backgroundColor = bg
      options.textColor = fg
      // Re-apply CSS to iframe without reload
      try {
        const iframe = options.container.querySelector('iframe')
        if (iframe?.contentDocument) {
          const styleEl = iframe.contentDocument.querySelector('#default-style')
          if (styleEl) {
            const styleHelper = (ReaderKit as any).StyleHelper
            if (styleHelper?.getDefaultCss) {
              const updatedOptions = { ...options, backgroundColor: bg, textColor: fg }
              styleEl.textContent = styleHelper.getDefaultCss(createReaderStyleConfig(updatedOptions), '')
            }
          }
        }
      } catch {}
    },
    getBatchTransTexts: async () => {
      try {
        return (await rendition.getBatchTransTexts?.()) || []
      } catch {
        return []
      }
    },
    handleBatchTransResult: (texts: string[], translations: string[]) => {
      try {
        rendition.handleBatchTransResult?.(texts, translations)
      } catch {}
    },
    destroy: () => {
      try {
        rendition.removeContent?.()
      } catch {}
      options.container.innerHTML = ''
    },
    _ReaderKit: ReaderKit,
    _contentBuffer: content
  }
}
