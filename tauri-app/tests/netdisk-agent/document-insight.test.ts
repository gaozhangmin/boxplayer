import { createHash, webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { analyzeDocumentsForAgent, extractDocumentTitle, sha256Hex } from '@/features/netdisk-agent/subagents/docInsight'
import { parseDocument } from '@/features/media/electron/services/documents/parser'
import type { NormalizedListingItem } from '@/features/netdisk-agent/tools/readTools'

function item(name: string): NormalizedListingItem {
  return {
    sourceId: 'fixture-source', providerId: 'local', driveId: 'fixture-source',
    fileId: name, parentId: '', name, isDir: false,
    // Intentionally stale listing size: report must use the downloaded bytes.
    size: 0, modified: null, contentHash: null, handleId: `handle:${name}`,
  }
}

const input = { runId: 'fixture-run', sourceId: 'fixture-source', providerId: 'local', folderId: '' }

function fixture(name: string): ArrayBuffer {
  const bytes = readFileSync(resolve('tests/assets/m7', name))
  return Uint8Array.from(bytes).buffer
}

describe('document insight content integrity', () => {
  beforeEach(() => vi.stubGlobal('crypto', webcrypto))
  afterEach(() => vi.unstubAllGlobals())

  it('uses the first complete sentence when a parser flattens a paragraph', () => {
    const parsed = { fileName: 'fixture.pdf', sections: [{ index: 0, title: 'Page 1', text: 'CloudQA Maritime Project. Budget 1200 CNY. Owner QA Team. Status Ready for acceptance.', location: 'page:1' }], totalChars: 85 }
    expect(extractDocumentTitle(parsed)).toBe('CloudQA Maritime Project')
  })

  it('separates documents omitted by the per-run limit from other directory entries', async () => {
    const items = Array.from({ length: 12 }, (_, index) => item(`doc-${index}.txt`))
    const report = await analyzeDocumentsForAgent({
      ...input, items: [...items, item('video.mkv')], generateRenameDiff: false,
      deps: { readBytes: async () => new TextEncoder().encode('fixture').buffer },
    })
    expect(report.candidateDocumentsInWindow).toBe(12)
    expect(report.omittedDocumentsInWindow).toBe(2)
    expect(report.documents).toHaveLength(10)
  })

  it('reports 599 bytes and the original SHA-256 after the parser transfers the PDF buffer', async () => {
    const bytes = fixture('sample.pdf')
    const expectedHash = createHash('sha256').update(new Uint8Array(bytes)).digest('hex')
    expect(bytes.byteLength).toBe(599)
    const report = await analyzeDocumentsForAgent({
      ...input, items: [item('sample.pdf')],
      deps: {
        readBytes: async () => bytes,
        parseDoc: async (fileName, data) => {
          // Reproduce PDF.js worker ownership transfer, including real detachment.
          const transferred = structuredClone(data, { transfer: [data] })
          expect(data.byteLength).toBe(0)
          expect(transferred.byteLength).toBe(599)
          return { fileName, sections: [{ index: 0, title: 'Page 1', text: 'Fixture PDF', location: 'page:1' }], totalChars: 11 }
        },
      },
    })
    expect(report.documents[0]).toMatchObject({ byteLength: 599, sha256: expectedHash })
    expect(report.documents[0]?.skippedReason).toBeUndefined()
    expect(report.markdownReport).toContain('599 B')
    expect(JSON.parse(report.actions[0]!.paramsJson).contentSha256).toBe(expectedHash)
  })

  it('does not suggest a selected document name already used by another directory entry', async () => {
    const bytes = new TextEncoder().encode('# Existing title\nFixture text').buffer
    const report = await analyzeDocumentsForAgent({
      ...input, items: [item('original.md')], allNames: ['original.md', 'Existing title.md'],
      selectedFileIds: ['original.md'], deps: { readBytes: async () => bytes },
    })
    expect(report.documents[0]?.skippedReason).toBeUndefined()
    expect(report.actions).toEqual([])
  })

  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ])('computes a standard SHA-256 vector for %j', async (text, expected) => {
    expect(await sha256Hex(new TextEncoder().encode(text).buffer)).toBe(expected)
  })

  it.each([undefined, {}, { subtle: {} }])('rejects unavailable WebCrypto without producing a rename action', async crypto => {
    vi.stubGlobal('crypto', crypto)
    const bytes = new TextEncoder().encode('# Document title').buffer
    await expect(sha256Hex(bytes)).rejects.toThrow('缺少 WebCrypto')
    const parseDoc = vi.fn(parseDocument)
    const report = await analyzeDocumentsForAgent({
      ...input, items: [item('note.md')], deps: { readBytes: async () => bytes, parseDoc },
    })
    expect(parseDoc).not.toHaveBeenCalled()
    expect(report.documents[0]).toMatchObject({ sha256: null, suggestedFileName: null })
    expect(report.documents[0]?.skippedReason).toContain('缺少 WebCrypto')
    expect(report.actions).toEqual([])
    expect(report.displayItems).toEqual([])
    expect(report.summary).toContain('已解析 0/1')
  })

  it('propagates WebCrypto digest failures without a substitute hash', async () => {
    vi.stubGlobal('crypto', { subtle: { digest: vi.fn().mockRejectedValue(new Error('digest failed')) } })
    await expect(sha256Hex(new ArrayBuffer(1))).rejects.toThrow('digest failed')
  })

  it('uses EPUB block boundaries to suggest the heading without appending the paragraph', async () => {
    const report = await analyzeDocumentsForAgent({
      ...input, items: [item('sample.epub')], deps: { readBytes: async () => fixture('sample.epub') },
    })
    expect(report.documents[0]?.skippedReason).toBeUndefined()
    expect(report.documents[0]?.suggestedFileName).toBe('M7 Synthetic Book.epub')
    expect(report.documents[0]?.excerpt).toContain('M7 Synthetic Book Local reading fixture for BoxPlayer.')
  })

  it.each([true, false])('preserves inline text and excludes scripts/styles with DOMParser=%s', async useDom => {
    if (!useDom) vi.stubGlobal('DOMParser', undefined)
    const zip = new JSZip()
    zip.file('META-INF/container.xml', '<container><rootfile full-path="book.opf"/></container>')
    zip.file('book.opf', '<package><manifest><item id="body" href="body.xhtml"/></manifest><spine><itemref idref="body"/></spine></package>')
    zip.file('body.xhtml', '<html><body><h1>Book title</h1><p>Local <em>reading</em> fixture.</p><script>HiddenScript</script><style>HiddenStyle</style></body></html>')
    const parsed = await parseDocument('fixture.epub', await zip.generateAsync({ type: 'arraybuffer' }))
    expect(parsed.sections[0]?.text).toMatch(/^Book title\n+Local\s+reading\s+fixture\.$/)
    expect(parsed.sections[0]?.text).not.toMatch(/HiddenScript|HiddenStyle/)
  })

  it('enforces the exact 200 MiB boundary even when remote listing metadata underreports size', async () => {
    const exactLimit = 200 * 1024 * 1024
    const oversized = { byteLength: exactLimit + 1 } as ArrayBuffer
    const exact = new TextEncoder().encode('# Boundary Spec\nValid content inside 200 MiB limit.').buffer
    const parseDoc = vi.fn(parseDocument)

    const overReport = await analyzeDocumentsForAgent({
      ...input,
      items: [item('misreported-over.md')],
      deps: { readBytes: async () => oversized, parseDoc },
    })
    expect(parseDoc).not.toHaveBeenCalled()
    expect(overReport.documents[0]?.sha256).toBeNull()
    expect(overReport.documents[0]?.skippedReason).toContain('200 MiB')
    expect(overReport.actions).toEqual([])

    const okReport = await analyzeDocumentsForAgent({
      ...input,
      items: [{ ...item('at-limit.md'), size: exactLimit }],
      deps: { readBytes: async () => exact, parseDoc },
    })
    expect(parseDoc).toHaveBeenCalledOnce()
    expect(okReport.documents[0]?.skippedReason).toBeUndefined()
    expect(okReport.actions).toHaveLength(1)
  })
})
