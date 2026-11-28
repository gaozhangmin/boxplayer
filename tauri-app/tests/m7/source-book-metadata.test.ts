import {readFile} from 'node:fs/promises'
import {afterEach,expect,it,vi} from 'vitest'
import {nativeCall} from '@/platform/native'
import {enrichSourceBook} from '@/features/media/sourceBookMetadata'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn()}))
afterEach(()=>{vi.unstubAllGlobals();vi.mocked(nativeCall).mockReset()})
const book={id:'book',user_id:'authorized-source',drive_id:'authorized-source',file_id:'nested/sample.epub',parent_file_id:'nested',file_name:'misleading-author-title.epub',ext:'epub',size:2000,category:'book',scanned_at:1,reading_progress:.4}
it('enriches source scans using the original EPUB parser and releases the native asset',async()=>{
 const bytes=new Uint8Array(await readFile('tests/assets/m7/sample.epub'))
 vi.mocked(nativeCall).mockResolvedValue('media-test://opaque-resource')
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(new ReadableStream({start(controller){controller.enqueue(bytes);controller.close()}}))))
 const result=await enrichSourceBook(book,true)
 expect(result).toMatchObject({title:'M7 Synthetic Book',metadata_source:'epub_metadata',reading_progress:.4,file_id:book.file_id})
 expect(nativeCall).toHaveBeenCalledWith('media_prepare',{sourceId:book.user_id,fileId:book.file_id});expect(nativeCall).toHaveBeenCalledWith('media_release',{url:'media-test://opaque-resource'})
})
it('keeps filename fallback on failure, avoids remote scan downloads and rejects oversized EPUBs',async()=>{
 vi.mocked(nativeCall).mockRejectedValue(Error('unavailable'))
 expect(await enrichSourceBook(book,true)).toEqual(book)
 vi.mocked(nativeCall).mockClear()
 expect(await enrichSourceBook(book,false)).toEqual(book)
 expect(await enrichSourceBook({...book,size:100*1024*1024},true)).toMatchObject({file_name:book.file_name})
 expect(nativeCall).not.toHaveBeenCalled()
})
