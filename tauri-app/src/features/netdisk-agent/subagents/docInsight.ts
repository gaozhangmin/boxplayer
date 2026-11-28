import { asAppError } from '@/platform/native'
import { readDocumentSource } from '@/features/intelligence/documentSource'
import {
  DOCUMENT_INSIGHT_EXTENSIONS,
  isDocumentInsightFile,
  MAX_DOCUMENT_INSIGHT_SOURCES,
} from '@/features/media/electron/services/documents/insight'
import {
  MAX_DOCUMENT_BYTES,
  parseDocument,
  type ParsedDocument,
} from '@/features/media/electron/services/documents/parser'
import {
  isHeadlessWriteSupported,
  isReadOnlyProvider,
  type NormalizedListingItem,
} from '../tools/readTools'
import type { AgentPlanPreviewItem, PlanCreateActionInput } from '../types'

export interface DocInsightFileResult {
  handleId?: string
  fileId: string
  name: string
  ext: string
  byteLength: number
  sha256: string | null
  charCount: number
  sectionCount: number
  excerpt: string
  suggestedTitle: string | null
  suggestedFileName: string | null
  skippedReason?: string
}

export interface DocLexicalSnippet {
  fileName: string
  location: string
  sectionTitle: string
  score: number
  snippet: string
}

export interface DocInsightReport {
  sourceId: string
  providerId: string
  folderId: string
  retrievalMode: 'lexical_fallback'
  embeddingRequired: false
  documents: DocInsightFileResult[]
  candidateDocumentsInWindow: number
  omittedDocumentsInWindow: number
  rankedSnippets: DocLexicalSnippet[]
  writable: boolean
  headlessSupported: boolean
  capabilityNotice: string | null
  title: string
  summary: string
  riskSummary: string
  markdownReport: string
  actions: PlanCreateActionInput[]
  displayItems: AgentPlanPreviewItem[]
}

export interface DocInsightDeps {
  readBytes?: (sourceId: string, fileId: string, signal?: AbortSignal) => Promise<ArrayBuffer>
  parseDoc?: (fileName: string, data: ArrayBuffer, signal?: AbortSignal) => Promise<ParsedDocument>
}

function splitExt(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return { base: name, ext: '' }
  return { base: name.slice(0, dot), ext: name.slice(dot + 1).toLowerCase() }
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${bytes} B`
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data)
    return Array.from(new Uint8Array(digest))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('')
  }
  throw new Error('SHA-256 不可用：当前运行环境缺少 WebCrypto，无法核验文档内容')
}

function tokenizeQuery(text: string): string[] {
  const normalized = text.toLowerCase().trim()
  if (!normalized) return []
  const tokens = new Set<string>()
  for (const match of normalized.matchAll(/[a-z0-9_]{2,}/g)) {
    tokens.add(match[0])
  }
  const cjk = normalized.match(/[\u4e00-\u9fff]+/g) || []
  for (const seg of cjk) {
    if (seg.length === 1) {
      tokens.add(seg)
    } else {
      for (let i = 0; i < seg.length - 1; i++) {
        tokens.add(seg.slice(i, i + 2))
      }
      if (seg.length <= 8) tokens.add(seg)
    }
  }
  return [...tokens]
}

/**
 * Zero-embedding lexical chunk retriever (BM25-inspired token overlap) so BYOK providers without
 * `/v1/embeddings` (Anthropic, Gemini, Codex, Copilot, DeepSeek) degrade cleanly without error.
 */
export function rankDocumentChunksLexical(
  parsedDocs: Array<{ fileName: string; parsed: ParsedDocument }>,
  question: string,
  topK = 6,
): DocLexicalSnippet[] {
  const queryTokens = tokenizeQuery(question)
  if (!queryTokens.length) return []

  const chunks: Array<{
    fileName: string
    location: string
    sectionTitle: string
    text: string
    lower: string
  }> = []

  for (const doc of parsedDocs) {
    for (const sec of doc.parsed.sections) {
      const clean = sec.text.trim()
      if (!clean) continue
      const windowSize = 600
      const step = 480
      for (let offset = 0; offset < clean.length; offset += step) {
        const slice = clean.slice(offset, offset + windowSize).trim()
        if (!slice) continue
        chunks.push({
          fileName: doc.fileName,
          location: sec.location,
          sectionTitle: sec.title,
          text: slice,
          lower: slice.toLowerCase(),
        })
        if (offset + windowSize >= clean.length) break
      }
    }
  }

  if (!chunks.length) return []

  // Compute inverse document frequency across chunks for stronger precision.
  const df = new Map<string, number>()
  for (const token of queryTokens) {
    let count = 0
    for (const chunk of chunks) {
      if (chunk.lower.includes(token)) count++
    }
    df.set(token, count)
  }

  const scored: DocLexicalSnippet[] = []
  for (const chunk of chunks) {
    let score = 0
    for (const token of queryTokens) {
      let occurrences = 0
      let pos = 0
      while ((pos = chunk.lower.indexOf(token, pos)) !== -1) {
        occurrences++
        pos += token.length
        if (occurrences >= 8) break
      }
      if (occurrences > 0) {
        const idf = Math.log(1 + chunks.length / (1 + (df.get(token) || 0))) + 0.5
        score += (1 + Math.log(occurrences)) * idf
      }
    }
    if (score > 0) {
      scored.push({
        fileName: chunk.fileName,
        location: chunk.location,
        sectionTitle: chunk.sectionTitle,
        score: Number(score.toFixed(3)),
        snippet: chunk.text.slice(0, 280),
      })
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, topK))
}

function sanitizeFileTitle(raw: string): string {
  const cleaned = raw
    .replace(/^#+\s*/, '')
    .replace(/[`*_~[\]()]/g, ' ')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const bounded = cleaned.length > 64 ? cleaned.slice(0, 64).replace(/\s+\S*$/, '') : cleaned
  return bounded.replace(/[\s.。．,，;；:：!！?？]+$/u, '').trim()
}

export function extractDocumentTitle(parsed: ParsedDocument): string | null {
  const firstText = parsed.sections[0]?.text || ''
  const lines = firstText
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length >= 2)
  for (const line of lines.slice(0, 8)) {
    const headingMatch = line.match(/^#{1,3}\s+(.+)$/)
    if (headingMatch?.[1]) {
      const cleaned = sanitizeFileTitle(headingMatch[1])
      if (cleaned.length >= 2) return cleaned
    }
  }
  for (const line of lines.slice(0, 5)) {
    if (/^(?:https?:\/\/|---|===|\d{1,3}$)/i.test(line)) continue
    // A parser may flatten an entire paragraph onto one line; use its first
    // sentence rather than truncating through an unrelated field or word.
    const firstSentence = line.split(/(?<=[.!?。！？])\s+/u, 1)[0] || line
    const cleaned = sanitizeFileTitle(firstSentence)
    if (cleaned.length >= 3) return cleaned
  }
  return null
}

function resolveDocumentReadFileId(item: NormalizedListingItem): string {
  if (
    (item.providerId === 'aliyun' || item.providerId === 'alipan-open') &&
    item.driveId &&
    item.driveId !== item.sourceId &&
    !item.fileId.startsWith('{')
  ) {
    return JSON.stringify({ driveId: item.driveId, fileId: item.fileId })
  }
  return item.fileId
}

export function isSupportedDocumentName(name: string): boolean {
  return isDocumentInsightFile({ name, isDir: false })
}

export async function analyzeDocumentsForAgent(input: {
  runId: string
  sourceId: string
  providerId: string
  folderId: string
  items: NormalizedListingItem[]
  allNames?: string[]
  selectedFileIds?: string[]
  question?: string
  generateRenameDiff?: boolean
  signal?: AbortSignal
  deps?: DocInsightDeps
}): Promise<DocInsightReport> {
  const readBytes = input.deps?.readBytes ?? readDocumentSource
  const parseDoc = input.deps?.parseDoc ?? parseDocument
  const writable = !isReadOnlyProvider(input.providerId)
  const headlessSupported = isHeadlessWriteSupported(input.providerId)
  const capabilityNotice = !writable
    ? `${input.providerId} 为只读来源，仅提供文档摘要/问答与命名预览，禁止执行重命名写盘。`
    : !headlessSupported
      ? `${input.providerId} 暂未接入无界面写盘，文档摘要可用，命名建议仅预览。`
      : null

  const selectedSet =
    input.selectedFileIds && input.selectedFileIds.length
      ? new Set(input.selectedFileIds)
      : null

  const matchingDocuments = input.items
    .filter(item => {
      if (item.isDir) return false
      if (!isDocumentInsightFile({ name: item.name, isDir: false })) return false
      if (selectedSet && !selectedSet.has(item.fileId)) return false
      return true
    })
  const candidates = matchingDocuments.slice(0, MAX_DOCUMENT_INSIGHT_SOURCES)

  const documents: DocInsightFileResult[] = []
  const parsedForSearch: Array<{ fileName: string; parsed: ParsedDocument }> = []
  const actions: PlanCreateActionInput[] = []
  const displayItems: AgentPlanPreviewItem[] = []
  const usedNames = new Set((input.allNames ?? input.items.map(i => i.name)).map(name => name.toLowerCase()))

  const driveId = input.items[0]?.driveId || input.sourceId
  const scopeJson = JSON.stringify({
    sourceId: input.sourceId,
    providerId: input.providerId,
    driveId,
    parentId: input.folderId,
  })

  for (const item of candidates) {
    input.signal?.throwIfAborted()
    const { base, ext } = splitExt(item.name)

    if (item.size > MAX_DOCUMENT_BYTES) {
      documents.push({
        handleId: item.handleId,
        fileId: item.fileId,
        name: item.name,
        ext,
        byteLength: item.size,
        sha256: null,
        charCount: 0,
        sectionCount: 0,
        excerpt: '',
        suggestedTitle: null,
        suggestedFileName: null,
        skippedReason: `文件大小 ${formatBytes(item.size)}（${item.size} 字节）超过 200 MiB 文档分析上限，已跳过`,
      })
      continue
    }

    try {
      const bytes = await readBytes(input.sourceId, resolveDocumentReadFileId(item), input.signal)
      // PDF.js can transfer (and detach) this buffer while parsing.
      const byteLength = bytes.byteLength
      if (byteLength > MAX_DOCUMENT_BYTES) {
        throw new Error('document_too_large')
      }
      const digest = await sha256Hex(bytes)
      const parsed = await parseDoc(item.name, bytes, input.signal)
      parsedForSearch.push({ fileName: item.name, parsed })

      const firstExcerpt = (parsed.sections[0]?.text || '').replace(/\s+/g, ' ').slice(0, 200)
      const suggestedTitle = extractDocumentTitle(parsed)
      let suggestedFileName: string | null = null

      if (input.generateRenameDiff !== false && suggestedTitle) {
        const candidateName = ext ? `${suggestedTitle}.${ext}` : suggestedTitle
        const normalizedBase = base.trim().toLowerCase()
        if (
          candidateName.toLowerCase() !== item.name.toLowerCase() &&
          suggestedTitle.toLowerCase() !== normalizedBase &&
          !usedNames.has(candidateName.toLowerCase())
        ) {
          suggestedFileName = candidateName
          usedNames.add(candidateName.toLowerCase())

          if (item.handleId) {
            actions.push({
              kind: 'rename',
              permissionLevel: 'L2',
              selectedByUser: writable && headlessSupported,
              sourceHandleId: item.handleId,
              targetScopeJson: scopeJson,
              paramsJson: JSON.stringify({
                fileId: item.fileId,
                newName: candidateName,
                beforeName: item.name,
                contentSha256: digest,
              }),
              idempotencyKey: `${input.runId}:doc-rename:${item.fileId}:${candidateName}`,
            })
            displayItems.push({
              actionType: 'rename',
              handleId: item.handleId,
              targetLabel: item.name,
              proposedSummary: `文档智能重命名：${item.name} → ${candidateName}（SHA-256: ${digest.slice(0, 10)}）`,
              riskLevel: 'L2',
              allowed: writable && headlessSupported,
              blockedReason: capabilityNotice,
            })
          }
        }
      }

      documents.push({
        handleId: item.handleId,
        fileId: item.fileId,
        name: item.name,
        ext,
        byteLength,
        sha256: digest,
        charCount: parsed.totalChars,
        sectionCount: parsed.sections.length,
        excerpt: firstExcerpt,
        suggestedTitle,
        suggestedFileName,
      })
    } catch (error) {
      const msg = asAppError(error).message
      const friendly =
        msg === 'document_too_large'
          ? '超过 200 MiB 上限，已拦截'
          : msg === 'document_text_too_large'
            ? '文档纯文本超过 800 万字符上限，已拦截'
            : msg === 'document_has_no_text'
              ? '未提取到可读文本（可能为纯扫描图片 PDF）'
              : `读取或解析失败：${msg}`
      documents.push({
        handleId: item.handleId,
        fileId: item.fileId,
        name: item.name,
        ext,
        byteLength: item.size,
        sha256: null,
        charCount: 0,
        sectionCount: 0,
        excerpt: '',
        suggestedTitle: null,
        suggestedFileName: null,
        skippedReason: friendly,
      })
    }
  }

  const rankedSnippets = input.question?.trim()
    ? rankDocumentChunksLexical(parsedForSearch, input.question.trim(), 6)
    : []

  const parsedCount = documents.filter(d => !d.skippedReason).length
  const skippedCount = documents.length - parsedCount

  const mdLines: string[] = [
    `### 文档阅读与整理报告`,
    `- 支持格式：${DOCUMENT_INSIGHT_EXTENSIONS.join(' / ')}（单文件上限 200 MiB，批量最多 ${MAX_DOCUMENT_INSIGHT_SOURCES} 份）`,
    `- 检索模式：本地零 Embedding 词法检索（兼容 Anthropic / Gemini / Codex / Copilot 等无 Embedding 模型）`,
    `- 结果概览：成功解析 **${parsedCount}** 份${skippedCount > 0 ? `，跳过 **${skippedCount}** 份` : ''}，生成 **${actions.length}** 条规范重命名 Diff。`,
  ]

  if (documents.length === 0) {
    mdLines.push('', '> 当前目录或选择项中未发现支持的文档文件（PDF / DOCX / EPUB / TXT / MD）。')
  } else {
    mdLines.push('', '#### 文档清单与 SHA-256 校验')
    for (const doc of documents) {
      if (doc.skippedReason) {
        mdLines.push(`- **${doc.name}** — ⚠️ ${doc.skippedReason}`)
      } else {
        const renameNote = doc.suggestedFileName ? ` → 建议命名 \`${doc.suggestedFileName}\`` : ''
        mdLines.push(
          `- **${doc.name}**（${formatBytes(doc.byteLength)}，${doc.charCount} 字，SHA-256 \`${doc.sha256?.slice(0, 12)}\`）${renameNote}\n  > ${doc.excerpt || '（无摘要）'}`,
        )
      }
    }
  }

  if (rankedSnippets.length > 0) {
    mdLines.push('', `#### 问答相关片段（检索词：${input.question}）`)
    for (const hit of rankedSnippets) {
      mdLines.push(`- **${hit.fileName}** [${hit.sectionTitle}] (score ${hit.score}): ${hit.snippet}`)
    }
  }

  return {
    sourceId: input.sourceId,
    providerId: input.providerId,
    folderId: input.folderId,
    retrievalMode: 'lexical_fallback',
    embeddingRequired: false,
    documents,
    candidateDocumentsInWindow: matchingDocuments.length,
    omittedDocumentsInWindow: matchingDocuments.length - candidates.length,
    rankedSnippets,
    writable: writable && headlessSupported,
    headlessSupported,
    capabilityNotice,
    title: '文档摘要与智能命名',
    summary:
      documents.length === 0
        ? '当前目录未发现支持的文档文件（PDF/DOCX/EPUB/TXT/MD）'
        : `已解析 ${parsedCount}/${documents.length} 份文档${parsedCount ? '（已解析文档的 SHA-256 已核验）' : '（未读取或核验任何文档）'}，生成 ${actions.length} 条重命名建议`,
    riskSummary: actions.length
      ? `含 ${actions.length} 条 L2 文档重命名（可安全 Undo），不含 L3/L4 删除操作`
      : '仅只读摘要分析，无写入动作',
    markdownReport: mdLines.join('\n'),
    actions: writable && headlessSupported ? actions : [],
    displayItems,
  }
}
