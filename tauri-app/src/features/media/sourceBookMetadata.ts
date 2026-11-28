import {nativeCall} from '@/platform/native'
import {extractEpubMeta} from './electron/utils/bookEpubMeta'
import type {IBookItem} from './electron/types/book'
const MAX_EPUB_BYTES=50*1024*1024
/** Read local EPUB metadata through the same opaque, account-scoped asset boundary as the reader. */
export async function enrichSourceBook(book:IBookItem,local:boolean,stillCurrent=()=>true):Promise<IBookItem>{
 if(!local||book.ext!=='epub'||book.size<=0||book.size>MAX_EPUB_BYTES||!stillCurrent())return book
 let url:string|undefined
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),15000)
 try{
  url=await nativeCall<string>('media_prepare',{sourceId:book.user_id,fileId:book.file_id})
  const response=await fetch(url,{signal:abort.signal})
  if(!response.ok||Number(response.headers.get('content-length'))>MAX_EPUB_BYTES)return book
  const stream=response.body?.getReader();if(!stream)return book
  const chunks:Uint8Array[]=[];let length=0
  try{while(true){const {done,value}=await stream.read();if(done)break;length+=value.byteLength;if(length>MAX_EPUB_BYTES||!stillCurrent()){await stream.cancel();return book}chunks.push(value)}}finally{stream.releaseLock()}
  const buffer=new Uint8Array(length);let offset=0;for(const chunk of chunks){buffer.set(chunk,offset);offset+=chunk.byteLength}
  const meta=await extractEpubMeta(buffer.buffer)
  if(!meta.title||!stillCurrent())return book
  return {...book,title:meta.title,author:meta.author,summary:meta.description,cover_url:meta.coverDataUrl,publisher:meta.publisher,language:meta.language,isbn:meta.isbn,subjects:meta.subjects,metadata_source:'epub_metadata'}
 }catch{return book}finally{clearTimeout(timer);if(url)await nativeCall('media_release',{url}).catch(()=>{})}
}
