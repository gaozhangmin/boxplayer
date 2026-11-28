import {expect,it,vi} from 'vitest'
vi.mock('@/features/media/electron/utils/bookAI',()=>({extractTextFromHtml:(s:string)=>new DOMParser().parseFromString(s,'text/html').body.textContent||''}))
import {getChapterSnapshots} from '@/features/media/electron/utils/bookReader'
import {chunkSection} from '@/features/media/electron/services/reedy/CfiChunker'
import {ReaderCfi} from '@/features/intelligence/reader/readerCfi.js'
import {cfiAtTextEnd,readingBoundary} from '@/features/intelligence/reader/readingBoundary'
const doc=(body:string)=>new DOMParser().parseFromString(body,'text/html')
it('uses original ReaderKit CFI generation/resolution for DOM chunks and skips executable text',()=>{
 const d=doc('<h1 id="chapter">Chapter</h1><p>Alice follows <em>the rabbit</em> into a garden.</p><script>private script text</script>')
 const chunks=chunkSection(d,0,'Chapter','fixture',{minChunkSize:1,maxChunkSize:25,overlapSize:0,breakSearchRange:0})
 expect(chunks.length).toBeGreaterThan(1);expect(chunks.map(c=>c.text).join(' ')).not.toContain('private script')
 const nodes:Node[]=[];const walker=d.createTreeWalker(d.body,NodeFilter.SHOW_TEXT);let node:Node|null;while(node=walker.nextNode())nodes.push(node)
 for(const chunk of chunks){const start=new ReaderCfi(chunk.start_cfi).resolve(d);expect(start.node).toBeTruthy();expect(ReaderCfi.compare(new ReaderCfi(chunk.start_cfi),new ReaderCfi(chunk.end_cfi))).toBeLessThanOrEqual(0);const from=nodes.indexOf(start.node!);const text=nodes.slice(from).map((node,i)=>node.textContent!.slice(i===0?start.offset||0:0)).join('');expect(text.trimStart().startsWith(chunk.text)).toBe(true)}
})
it('awaits asynchronous chapter extraction and retains all original chapter DOMs for real anchors',async()=>{
 const first=doc('<p>First chapter text</p>'),second=doc('<p>Second chapter text</p>')
 const source={getChapterDoc:async()=>[{label:'First',href:'one.xhtml',text:{createDocument:async()=>first}},{label:'Second',href:'two.xhtml',text:{createDocument:async()=>second}}]}
 const chapters=await getChapterSnapshots(source,[],'visible fallback')
 expect(chapters.map(c=>c.text)).toEqual(['First chapter text','Second chapter text']);expect(chapters[1].doc).toBe(second);expect(chapters[1].index).toBe(1)
})
it('stops chapter extraction between asynchronous loads when cancelled',async()=>{
 const controller=new AbortController(),next=vi.fn()
 const rendition={getChapterDoc:async()=>[{text:{createDocument:async()=>{controller.abort();return doc('<p>One</p>')}}},{text:{createDocument:next}}]}
 await expect(getChapterSnapshots(rendition,[],'',controller.signal)).rejects.toMatchObject({name:'AbortError'});expect(next).not.toHaveBeenCalled()
})
it('maps current CFI or visible paragraph to a bound and excludes future chapters',()=>{
 const one=doc('<p>Earlier chapter.</p>'),two=doc('<p>Read paragraph.</p><p>Future ending.</p>')
 const earlier=chunkSection(one,0,'Earlier','book'),current=chunkSection(two,1,'Current','book',{minChunkSize:1,maxChunkSize:15,overlapSize:0,breakSearchRange:0})
 const chunks=[...earlier,...current].map((row,i)=>({...row,position_index:i}))
 const source={bookId:'book',title:'Book',chapters:[{index:0,title:'Earlier',text:'Earlier chapter.',doc:one},{index:1,title:'Current',text:two.body.textContent!,doc:two}],currentPosition:{chapterDocIndex:'1',text:'Read paragraph.'}}
 expect(readingBoundary(chunks,source)).toBe(1)
 source.currentPosition={chapterDocIndex:'1',text:'unlocatable'};expect(readingBoundary(chunks,source)).toBe(0)
 expect(readingBoundary(chunks,{...source,currentPosition:{}})).toBeNull()
 const cfi=cfiAtTextEnd(two,'Read paragraph.')!;expect(readingBoundary(chunks,{...source,currentPosition:{chapterDocIndex:'1',cfi}})).toBe(1)
})
