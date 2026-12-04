import {enrichSourceBook} from './sourceBookMetadata'
import {sourceMediaKind} from './sourceMediaIndex'
import {useFileSourcesStore} from '@/stores/fileSources'
import {nativeCall} from '@/platform/native'
import {driver} from '@/features/sources/drivers'
import type {SourceEntry} from '@/features/sources/contracts'
import useBookLibrary from './electron/store/booklibrary'
import useMusicLibrary from './electron/store/musiclibrary'
import {buildLibrarySourceId} from './electron/types/librarySource'
import type {IMusicTrack} from './electron/types/music'
export async function scanMediaLibrary(kind:'music'|'book',allow?:Set<string>,folder?:string){
 const sources=useFileSourcesStore(),store=kind==='music'?useMusicLibrary():useBookLibrary();let found=0,scanned=0
 store.isScanning=true;store.scanFound=0;store.scanScanned=0
 try{
 const targets=[...sources.snapshot.localFolders.map(s=>({id:s.id,name:s.name,local:true,path:folder||''})),...sources.accounts.filter(a=>a.providerId!=='boxplayer').map(a=>({id:a.id,name:a.name,local:false,path:folder||''}))].filter(s=>!allow||allow.has(s.id))
 for(const target of targets){const sourceId=buildLibrarySourceId(kind,target.id,target.id,target.path),queue=[target.path],seen=new Set<string>(),ids:string[]=[];store.scanLabel=target.name
 const account=sources.accounts.find(a=>a.id===target.id)
 while(queue.length){if(!store.isScanning)throw Error('扫描已取消');const path=queue.shift()!;if(seen.has(path))continue;if(seen.size>=10000)throw Error('扫描目录超过限制，请选择较小目录');seen.add(path)
 let rows:SourceEntry[]=[]
 if(target.local){const list=await nativeCall<{scanExcluded?:boolean;entries:Array<{name:string;relativePath:string;isDirectory:boolean;size:number}>}>('local_list',{sourceId:target.id,relativePath:path});if(list.scanExcluded)continue;rows=list.entries.map(r=>({id:r.relativePath,name:r.name,isDirectory:r.isDirectory,size:r.size,playable:false}))}
 else{if(!account)throw Error('扫描来源已移除');let cursor:string|undefined;const cursors=new Set<string>();do{const page=await driver(account).list(account,path,cursor);rows.push(...page.entries);cursor=page.nextCursor;if(cursor){if(cursors.has(cursor))throw Error('扫描分页重复');cursors.add(cursor)}}while(cursor)}
 if(!store.isScanning)throw Error('扫描已取消');
 scanned+=rows.length;store.scanScanned=scanned
 if(rows.some(row=>!row.isDirectory&&row.name==='.nomedia'))continue
 const tracks:IMusicTrack[]=[]
 for(const row of rows){if(row.isDirectory){if(!row.name.startsWith('.'))queue.push(row.id);continue}const ext=row.name.split('.').pop()?.toLowerCase()||'';if(sourceMediaKind(row.name)!==kind)continue;const id=JSON.stringify([target.id,row.id]);ids.push(id);tracks.push({id,source_id:sourceId,source_ids:[sourceId],user_id:target.id,drive_id:target.id,file_id:row.id,parent_file_id:path,parent_path:path,file_name:row.name,ext,size:row.size,category:kind==='music'?'audio':'book',scanned_at:Date.now(),thumbnail:row.thumbnail})}
 if(kind==='book')for(let i=0;i<tracks.length;i++)tracks[i]=await enrichSourceBook(tracks[i],target.local,()=>store.isScanning)
 if(tracks.length){if(kind==='music')await useMusicLibrary().appendTracks(tracks);else await useBookLibrary().appendBooks(tracks);found+=tracks.length;store.scanFound=found}
 }
 if(!store.isScanning)throw Error('扫描已取消');
 await store.saveSource({id:sourceId,kind,user_id:target.id,drive_id:target.id,folder_id:target.path,name:target.name,created_at:Date.now(),scanned_at:Date.now(),item_count:ids.length});await store.reconcileSource(sourceId,ids)
 }
 store.lastScanAt=Date.now();await store.loadFromDB();return{found,scanned}
 }finally{store.isScanning=false}
}
