import { describe, expect, it } from 'vitest'
import { MAX_DOCUMENT_BYTES, parseDocument } from '@/features/media/electron/services/documents/parser'
import { chunkSection } from '@/features/media/electron/services/ai/utils/chunker'

describe('document parser', () => {
  it('keeps the V1 200 MB document ceiling explicit', () => {
    expect(MAX_DOCUMENT_BYTES).toBe(200 * 1024 * 1024)
  })

  it('parses UTF-8 text without uploading it', async () => {
    const data = new TextEncoder().encode('第一段\n\n第二段').buffer
    const parsed = await parseDocument('notes.md', data)

    expect(parsed.totalChars).toBe(8)
    expect(parsed.sections).toEqual([{ index: 0, title: '正文', text: '第一段\n\n第二段', location: 'document:body' }])
  })

  it('rejects unsupported files and files above the local limit', async () => {
    await expect(parseDocument('sheet.xlsx', new ArrayBuffer(10))).rejects.toThrow('unsupported_document_type')
    const oversized = { byteLength: MAX_DOCUMENT_BYTES + 1 } as ArrayBuffer
    await expect(parseDocument('large.txt', oversized)).rejects.toThrow('document_too_large')
  })

  it('uses 500-character chunks with overlap for retrieval', () => {
    const chunks = chunkSection('测试句子。'.repeat(220), 0, '正文', 'source-1')

    expect(chunks.length).toBeGreaterThan(1)
    expect(Math.max(...chunks.map(chunk => chunk.text.length))).toBeLessThanOrEqual(550)
  })
})

it('cancels before parsing and excludes script/style data from EPUB text',async()=>{
 const controller=new AbortController();controller.abort()
 await expect(parseDocument('fixture.txt',new TextEncoder().encode('Fixture').buffer,controller.signal)).rejects.toMatchObject({name:'AbortError'})
 const {default:JSZip}=await import('jszip');const zip=new JSZip()
 zip.file('META-INF/container.xml','<container><rootfile full-path="book.opf"/></container>')
 zip.file('book.opf','<package><manifest><item id="chapter" href="chapter.xhtml"/></manifest><spine><itemref idref="chapter"/></spine></package>')
 zip.file('chapter.xhtml','<html><head><style>HiddenStyle</style></head><body><script>HiddenScript</script><p>Local EPUB fixture</p></body></html>')
 const parsed=await parseDocument('fixture.epub',await zip.generateAsync({type:'arraybuffer'}))
 expect(parsed.sections).toEqual([{index:0,title:'章节 1',text:'Local EPUB fixture',location:'epub:chapter.xhtml'}])
})
