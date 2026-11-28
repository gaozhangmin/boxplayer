import {useFileSourcesStore} from '@/stores/fileSources'
import {nativeCall} from '@/platform/native'
import {driver} from '@/features/sources/drivers'
import {resolveMediaURL} from '@/features/media/mediaPorts'
import {MAX_DOCUMENT_BYTES} from '@/features/media/electron/services/documents/parser'
import type {LocalListing} from '@/platform/contracts'
export async function listDocumentFolder(userId:string,fileId:string,signal?:AbortSignal){
 const sources=useFileSourcesStore(),local=sources.snapshot.localFolders.find(source=>source.id===userId)
 signal?.throwIfAborted()
 if(local){const page=await nativeCall<LocalListing>('local_list',{sourceId:userId,relativePath:fileId});signal?.throwIfAborted();return page.entries.map(row=>({file_id:row.relativePath,name:row.name,isDir:row.isDirectory,size:row.size,drive_id:userId,user_id:userId}))}
 const account=sources.accounts.find(account=>account.id===userId);if(!account)throw Error('来源已移除')
 const rows:any[]=[];let cursor:string|undefined;const seen=new Set<string>()
 do{const page=await driver(account).list(account,fileId,cursor,signal);signal?.throwIfAborted();rows.push(...page.entries.map(row=>({...row.electronModel,file_id:row.id,name:row.name,isDir:row.isDirectory,size:row.size,drive_id:userId,user_id:userId})));cursor=page.nextCursor;if(cursor){if(seen.has(cursor))throw Error('来源分页重复');seen.add(cursor)}}while(cursor)
 return rows
}
/** Read an authorized native media capability, never expose remote credentials. */
export async function readDocumentSource(userId:string,fileId:string,signal?:AbortSignal){
 // Documents can be replaced in place while retaining their file ID. A cached
 // media capability may point at an older version even after a fresh listing.
 signal?.throwIfAborted();const url=await resolveMediaURL(userId,fileId,true);signal?.throwIfAborted()
 const response=await fetch(url,{signal,cache:'no-store'});if(!response.ok)throw Error(`文档读取失败 (${response.status})`)
 if(Number(response.headers.get('content-length'))>MAX_DOCUMENT_BYTES){await response.body?.cancel();throw Error('document_too_large')}
 const reader=response.body?.getReader();if(!reader)throw Error('文档响应缺少正文')
 const chunks:Uint8Array[]=[];let length=0
 try{while(true){signal?.throwIfAborted();const part=await reader.read();if(part.done)break;length+=part.value.byteLength;if(length>MAX_DOCUMENT_BYTES)throw Error('document_too_large');chunks.push(part.value)}signal?.throwIfAborted()}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}return bytes.buffer
}
