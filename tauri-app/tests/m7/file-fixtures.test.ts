import {readFile} from 'node:fs/promises'
import {expect,it} from 'vitest'
import {extractEpubMeta} from '@/features/media/electron/utils/bookEpubMeta'
import * as XLSX from 'xlsx'
import mammoth from 'mammoth'
import {convertMhtml} from '@/features/media/mhtml'
const bytes=async(name:string)=>new Uint8Array(await readFile(`tests/assets/m7/${name}`))
it('reads actual EPUB metadata, Office content, MHTML and PDF fixtures',async()=>{
 const epub=await bytes('sample.epub');expect((await extractEpubMeta(epub.buffer)).title).toBe('M7 Synthetic Book')
 const sheet=XLSX.read(await bytes('sample.xlsx'),{type:'array'});expect(XLSX.utils.sheet_to_json(sheet.Sheets.Fixture!,{header:1})).toEqual([['Milestone','Value'],['M7',7]])
 const doc=await bytes('sample.docx');expect((await mammoth.extractRawText({buffer:Buffer.from(doc)})).value).toContain('BoxPlayer M7 DOCX fixture')
 expect(convertMhtml(new TextDecoder().decode(await bytes('sample.mhtml')))).toContain('BoxPlayer M7 MHTML')
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.js');const task=pdfjs.getDocument({data:await bytes('sample.pdf'),useSystemFonts:true,disableFontFace:true});const pdf=await task.promise;expect(pdf.numPages).toBe(1);expect((await(await pdf.getPage(1)).getTextContent()).items.some((row:any)=>row.str.includes('BoxPlayer M7 PDF fixture'))).toBe(true);await pdf.destroy()
})
it('decodes the native-imported inline EPUB without making a data URL request',async()=>{
 const {decodeInlineBook}=await import('@/features/media/bookSourceBuffer');const content=await bytes('sample.epub');const decoded=decodeInlineBook('data:application/epub+zip;base64,'+Buffer.from(content).toString('base64'));expect(new Uint8Array(decoded)).toEqual(content);expect((await extractEpubMeta(decoded)).title).toBe('M7 Synthetic Book')
})
