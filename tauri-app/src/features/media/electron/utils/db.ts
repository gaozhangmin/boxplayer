import {nativeCall} from '@/platform/native'
import type {IBookItem} from '../types/book'
import type {IBookNote} from '../types/bookNote'
import type {IBookBookmark} from '../types/bookBookmark'
import type {IMusicTrack} from '../types/music'
import type {ILibrarySource,LibrarySourceKind} from '../types/librarySource'
import {shouldEnrichMusic,musicCohortKey} from './musicCatalog'
interface Data{music:IMusicTrack[];books:IBookItem[];notes:IBookNote[];bookmarks:IBookBookmark[];sources:ILibrarySource[]}
interface Snapshot{revision:number;data:Data}
let queue=Promise.resolve()
let lastKnownRevision=0
let inFlightSelfWrites=0
function extractRevision(value:unknown):number|undefined{
 if(typeof value==='number'&&Number.isFinite(value))return value
 if(value&&typeof value==='object'&&'revision'in value&&typeof (value as {revision?:unknown}).revision==='number')return (value as {revision:number}).revision
 return undefined
}
export function shouldReloadMediaLibrary(revision?:unknown):boolean{
 const rev=extractRevision(revision)
 if(inFlightSelfWrites>0){
  if(rev!==undefined)lastKnownRevision=Math.max(lastKnownRevision,rev)
  return false
 }
 if(rev!==undefined){
  if(rev<=lastKnownRevision)return false
  lastKnownRevision=rev
 }
 return true
}
export async function read(){
 const snapshot=await nativeCall<Snapshot>('media_library_load')
 const rev=extractRevision(snapshot)
 if(rev!==undefined)lastKnownRevision=rev
 return snapshot.data
}
export function update<T>(change:(data:Data)=>T|Promise<T>,stillCurrent?:()=>boolean):Promise<T>{
 const work=queue.then(async()=>{for(let retry=0;retry<3;retry++){const snapshot=await nativeCall<Snapshot>('media_library_load');const baseRev=extractRevision(snapshot);if(baseRev!==undefined)lastKnownRevision=baseRev;const before=JSON.stringify(snapshot.data);const result=await change(snapshot.data);if(stillCurrent&&!stillCurrent())throw new Error('扫描已取消或来源已变化');if(JSON.stringify(snapshot.data)===before)return result;inFlightSelfWrites++;try{const saved=await nativeCall('media_library_save',{expectedRevision:snapshot.revision,data:snapshot.data});const savedRev=extractRevision(saved);if(savedRev!==undefined)lastKnownRevision=savedRev;return result}catch(e){if((e as any).code!=='MEDIA_STORE_CONFLICT'||retry===2)throw e}finally{inFlightSelfWrites=Math.max(0,inFlightSelfWrites-1)}}throw Error('媒体库更新冲突')});queue=work.then(()=>{},()=>{});return work
}
export function upsertBatch(patch:Partial<Pick<Data,'music'|'books'|'notes'|'bookmarks'|'sources'>>,stillCurrent?:()=>boolean):Promise<{revision:number;changed:boolean}>{
 const payload:Record<string,unknown[]>={}
 for(const [key,rows]of Object.entries(patch)){if(Array.isArray(rows)&&rows.length>0)payload[key]=rows.map(row=>JSON.parse(JSON.stringify(row)))}
 if(!Object.keys(payload).length)return Promise.resolve({revision:lastKnownRevision,changed:false})
 const work=queue.then(async()=>{
  if(stillCurrent&&!stillCurrent())throw new Error('扫描已取消或来源已变化')
  inFlightSelfWrites++
  try{
   const receipt=await nativeCall<{revision?:number;changed?:boolean}>('media_library_upsert_batch',{batch:payload})
   const rev=extractRevision(receipt)
   if(rev!==undefined)lastKnownRevision=rev
   return{revision:rev??lastKnownRevision,changed:receipt?.changed??true}
  }finally{inFlightSelfWrites=Math.max(0,inFlightSelfWrites-1)}
 })
 queue=work.then(()=>{},()=>{});return work
}
const put=<T extends{id:string}>(rows:T[],incoming:T[])=>{const map=new Map(rows.map(r=>[r.id,r]));for(const row of incoming)map.set(row.id,JSON.parse(JSON.stringify(row)));return [...map.values()]}
const remove=(data:Data,key:keyof Data,ids:string[])=>{const before=data[key].length;(data[key] as any[])=data[key].filter(r=>!ids.includes(r.id));return before-data[key].length}
async function sourceRemove(kind:'music'|'books',id:string,seen?:Set<string>,stillCurrent?:()=>boolean){return update(d=>{if(!seen)d.sources=d.sources.filter(s=>s.id!==id);let n=0;d[kind]=(d[kind] as Array<IMusicTrack|IBookItem>).flatMap(row=>{const sources=(row.source_ids||[row.source_id]).filter((s):s is string=>!!s);if(!sources.includes(id)||seen?.has(row.id))return [row];const rest=sources.filter((s:string)=>s!==id);if(!rest.length){n++;return []}return [{...row,source_ids:rest,source_id:rest[0]}]}) as any;return n},stillCurrent)}
const DB={
 async saveValueObject(key:string,value:unknown){await nativeCall('intelligence_value',{key,operation:'put',data:value})},
 async getValueObject(key:string):Promise<any>{return nativeCall('intelligence_value',{key,operation:'get'})},
 async deleteValueObject(key:string){await nativeCall('intelligence_value',{key,operation:'delete'})},
 async getBookLibrarySnapshot(limit:number){const data=await read();return{books:data.books.slice().sort((a,b)=>b.scanned_at-a.scanned_at).slice(0,limit),total:data.books.length,deleted:data.books.filter(book=>book.deleted_at).length,sources:data.sources.filter(source=>source.kind==='book')}} ,
 async saveBookItems(rows:IBookItem[],stillCurrent?:()=>boolean){if(!rows.length)return;await upsertBatch({books:rows},stillCurrent)},async getAllBookItems(){return (await read()).books},async getBookItemsByIds(ids:string[]){return (await read()).books.filter(t=>ids.includes(t.id))},async getBookItemsByDrive(user:string,drive:string){return (await read()).books.filter(t=>t.user_id===user&&t.drive_id===drive)},async getBookItemsPage(offset:number,limit:number){return (await read()).books.sort((a,b)=>b.scanned_at-a.scanned_at).slice(offset,offset+limit)},async getBookItemCounts(){const rows=(await read()).books;return{total:rows.length,deleted:rows.filter(b=>b.deleted_at).length}},async deleteBookItemsByIds(ids:string[]){return update(d=>remove(d,'books',ids))},async deleteBookLibrarySource(id:string){return sourceRemove('books',id)},async reconcileBookLibrarySource(id:string,seen:string[],stillCurrent?:()=>boolean){return sourceRemove('books',id,new Set(seen),stillCurrent)},async getBookSourceItemIds(id:string){return (await read()).books.filter(t=>(t.source_ids||[t.source_id]).includes(id)).map(t=>t.id)},async clearBookItems(){await update(d=>{d.books=[];d.notes=[];d.bookmarks=[]})},
 async saveBookNotes(rows:IBookNote[]){await update(d=>{d.notes=put(d.notes,rows)})},async getBookNotesByBookId(id:string){return (await read()).notes.filter(n=>n.book_id===id)},async getAllBookNotes(){return (await read()).notes},async deleteBookNotesByIds(ids:string[]){return update(d=>remove(d,'notes',ids))},async deleteBookNotesByBookIds(ids:string[]){return update(d=>{const before=d.notes.length;d.notes=d.notes.filter(n=>!ids.includes(n.book_id));return before-d.notes.length})},
 async saveBookBookmarks(rows:IBookBookmark[]){await update(d=>{d.bookmarks=put(d.bookmarks,rows)})},async getBookBookmarksByBookId(id:string){return (await read()).bookmarks.filter(n=>n.book_id===id)},async getAllBookBookmarks(){return (await read()).bookmarks},async deleteBookBookmarksByIds(ids:string[]){return update(d=>remove(d,'bookmarks',ids))},async deleteBookBookmarksByBookIds(ids:string[]){return update(d=>{const before=d.bookmarks.length;d.bookmarks=d.bookmarks.filter(n=>!ids.includes(n.book_id));return before-d.bookmarks.length})},

 async saveMusicTracks(rows:IMusicTrack[],stillCurrent?:()=>boolean){if(!rows.length)return;await upsertBatch({music:rows},stillCurrent)},
 async getAllMusicTracks(){return (await read()).music},async getMusicTrackById(id:string){return (await read()).music.find(t=>t.id===id)},async getMusicTracksByIds(ids:string[]){return (await read()).music.filter(t=>ids.includes(t.id))},
 async getMusicTrackPage({offset=0,limit=100,query=''}={}){return (await read()).music.filter(t=>!query||[t.title,t.artist,t.album,t.file_name].some(v=>v?.toLowerCase().includes(query.toLowerCase()))).sort((a,b)=>b.scanned_at-a.scanned_at).slice(offset,offset+limit)},
 async countMusicTracks(query=''){return (await this.getMusicTrackPage({limit:100000,query})).length},async getMusicEnrichmentCandidates(limit:number,staleBefore:number,excluded=new Set<string>()){const rows=(await read()).music.filter(t=>!excluded.has(t.id)&&shouldEnrichMusic(t,staleBefore+86400000));const cohorts=new Set(rows.slice(0,limit).map(musicCohortKey));return rows.filter(t=>cohorts.has(musicCohortKey(t)))},
 async getMusicTracksByDrive(user:string,drive:string){return (await read()).music.filter(t=>t.user_id===user&&t.drive_id===drive)},async deleteMusicTrack(id:string){await this.deleteMusicTracksByIds([id])},async deleteMusicTracksByIds(ids:string[]){return update(d=>remove(d,'music',ids))},async clearMusicTracks(){await update(d=>{d.music=[]})},
 async saveLibrarySource(source:ILibrarySource,stillCurrent?:()=>boolean){await update(d=>{d.sources=put(d.sources,[source])},stillCurrent);return source.id},async getLibrarySources(kind:LibrarySourceKind){return (await read()).sources.filter(s=>s.kind===kind)},async deleteMusicLibrarySource(id:string){return sourceRemove('music',id)},async reconcileMusicLibrarySource(id:string,seen:string[],stillCurrent?:()=>boolean){return sourceRemove('music',id,new Set(seen),stillCurrent)},async getMusicSourceItemIds(id:string){return (await read()).music.filter(t=>(t.source_ids||[t.source_id]).includes(id)).map(t=>t.id)}
}
export default DB
