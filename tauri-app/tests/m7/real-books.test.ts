import {readFile,access} from 'node:fs/promises'
import {resolveObjectURL} from 'node:buffer'
import {pathToFileURL} from 'node:url'
import {expect,it} from 'vitest'
import {extractEpubMeta} from '@/features/media/electron/utils/bookEpubMeta'
const root='tests/assets/m7/real-books/'
const domPath=process.env.BOXPLAYER_REAL_BOOKS_DOM
if(domPath){const {JSDOM}=await import(/* @vite-ignore */pathToFileURL(domPath).href);const dom=new JSDOM();globalThis.DOMParser=dom.window.DOMParser;globalThis.document=dom.window.document;globalThis.Node=dom.window.Node}
const available=!!domPath&&await access(root+'sources.json').then(()=>true,()=>false)
const bytes=async(name:string)=>{const b=await readFile(root+name);return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)}
it.skipIf(!available)('reads complete public-domain EPUB metadata and real PDF pages',async()=>{
 const meta=await extractEpubMeta(await bytes('Alice-in-Wonderland.epub'));expect(meta.title).toMatch(/Alice/i);expect(meta.author).toMatch(/Carroll/i)
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.js');const pdf=await pdfjs.getDocument({data:new Uint8Array(await bytes('Alice-in-Wonderland.pdf')),useSystemFonts:true,disableFontFace:true}).promise
 try{expect(pdf.numPages).toBeGreaterThan(100);console.log('Alice PDF pages',pdf.numPages);let text='';for(const n of [1,5,10,50,100])text+=(await(await pdf.getPage(n)).getTextContent()).items.map((v:any)=>v.str||'').join(' ');expect(text).toMatch(/Alice/i);expect(text.length).toBeGreaterThan(2000)}finally{await pdf.destroy()}
},30000)
for(const [name,engine]of [['Alice-in-Wonderland.epub','EpubRender'],['Alice-Planetebook.mobi','MobiRender'],['Alice-in-Wonderland.azw3','MobiRender'],['Alice-Linguabooster.fb2','Fb2Render'],['Dao-De-Jing.txt','TxtRender']] as const){
 it.skipIf(!available)(`parses real ${name} through original ReaderKit, including complete chapter content`,async()=>{
 const kit=await import('@/features/media/electron/vendor/reader/readerkit.min.js')
 const reader=new kit[engine](await bytes(name),{charset:'utf-8',readerMode:'single',isAllowScript:'no',parserRegex:''})
 await reader.parse();expect(reader.book).toBeTruthy();expect(reader.book.sections.length).toBeGreaterThan(0)
 console.log(name,'sections',reader.book.sections.length)
 let text='';for(const s of reader.book.sections){if(s.createDocument){const d=await s.createDocument();text+=d?.documentElement?.textContent||''}else if(s.load){const url=await s.load();const blob=resolveObjectURL(url);if(!blob)throw Error('No chapter Blob');text+=await blob.text();URL.revokeObjectURL(url)}}
 expect(text.length).toBeGreaterThan(10000);expect(text).toMatch(name.endsWith('.txt')?/道/:/Alice/i)
 },30000)
}
