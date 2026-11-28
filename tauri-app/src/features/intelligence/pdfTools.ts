import {nativeCall,isNative} from '@/platform/native'
import {getCurrentWindow} from '@tauri-apps/api/window'
import {emitTo} from '@tauri-apps/api/event'
import type {DocumentInsightSourceInput} from '@/features/media/electron/services/documents/insight'
export interface PdfToolFile{id:string;path:string;name:string;addedAt:number;lastUsedAt:number;grantId?:string;sourceId?:string;fileId?:string}
export interface PdfArtifact{name:string;format:string;size:number;url?:string}
export interface PdfToolResult{json:unknown;html:string;md:string;text:string;files:PdfArtifact[]}
export function pdfToolSource(source:DocumentInsightSourceInput):PdfToolFile{
 if(!source.userId||!source.file?.file_id||source.file.isDir||!/\.pdf$/i.test(source.file.name||source.file.file_name||''))throw Error('请选择PDF文件')
 const name=source.file.name||source.file.file_name
 return{id:'source:'+JSON.stringify([source.userId,source.file.file_id]),path:name,name,sourceId:source.userId,fileId:source.file.file_id,addedAt:Date.now(),lastUsedAt:Date.now()}
}
export function openPdfTools(source:DocumentInsightSourceInput){const file=pdfToolSource(source);if(isNative()&&getCurrentWindow().label!=='main'){void emitTo('main','intelligence:open-pdf-tools',file).catch(()=>{});return}window.dispatchEvent(new CustomEvent('boxplayer:open-pdf-tools',{detail:file}))}
export async function choosePdfToolsFiles():Promise<PdfToolFile[]>{const grants=await nativeCall<Array<{id:string;name:string}>>('pdf_tools_choose');return grants.map(grant=>({id:'grant:'+grant.id,path:grant.name,name:grant.name,grantId:grant.id,addedAt:Date.now(),lastUsedAt:Date.now()}))}
export async function preparePdfToolsFile(file:PdfToolFile){if(file.grantId)return nativeCall<string>('pdf_tools_prepare',{grantId:file.grantId});if(file.sourceId&&file.fileId)return nativeCall<string>('media_prepare',{sourceId:file.sourceId,fileId:file.fileId});throw Error('PDF授权已失效，请重新选择')}
export async function releasePdfResult(result?:PdfToolResult){await Promise.allSettled((result?.files||[]).filter(file=>file.url).map(file=>nativeCall('media_release',{url:file.url})))}
export async function convertPdfTools(url:string,signal:AbortSignal):Promise<PdfToolResult>{
 signal.throwIfAborted();const requestId=crypto.randomUUID();const cancel=()=>void nativeCall('pdf_tools_cancel',{requestId}).catch(()=>{});signal.addEventListener('abort',cancel,{once:true})
 try{const result=await nativeCall<PdfToolResult>('pdf_tools_convert',{requestId,sourceUrl:url});if(signal.aborted){await releasePdfResult(result);signal.throwIfAborted()}return result}finally{signal.removeEventListener('abort',cancel)}
}
export function validPdfToolFile(value:unknown):value is PdfToolFile {if(!value||typeof value!=='object')return false;const file=value as PdfToolFile;return typeof file.id==='string'&&typeof file.name==='string'&&/\.pdf$/i.test(file.name)&&((typeof file.grantId==='string'&&file.id==='grant:'+file.grantId)||(typeof file.sourceId==='string'&&typeof file.fileId==='string'&&file.id==='source:'+JSON.stringify([file.sourceId,file.fileId])))}
