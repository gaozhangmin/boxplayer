import {acquisitionDescriptor,type AcquisitionMetadata} from './acquisitionMetadata'
import {createSourceMediaIndex,removeSourceMedia,sourceMediaKind,type DiscoveredMediaFile} from '@/features/media/sourceMediaIndex'
import {catalogQueueEntries} from '@/features/player/catalogQueue'
import {discExtraLayout,extraScanDirectory,folderExtraLayout,isFolderExtraVideo,readExtraDirectory,supportsFolderExtras} from './folderExtras'
import { computed,ref,shallowRef } from 'vue'
import {defineStore} from 'pinia'
import {nativeCall,isNative,localList} from '@/platform/native'
import {useFileSourcesStore} from '@/stores/fileSources'
import {useSettingsStore} from '@/stores/settings'
import {driver} from '@/features/sources/drivers'
import {aliFileDisplayPath} from '@/features/sources/alipan'
import type {Account, SourceEntry} from '@/features/sources/contracts'
import {serverMetadata} from '@/features/sources/serverMetadata'
import type {LocalEntry, PlayerSnapshot} from '@/platform/contracts'
import {mediaFileNormalizer} from './mediaFileNormalizer'
import {tmdbCertification} from './tmdbCertification'
import type {TmdbRankedEntry} from './recommendations'
import {cachedLocalArtworkUrl} from './artworkCache'
import {rawRequest} from '@/features/sources/transport'
import {logScrapeEvent,nextScrapeScanId,safeScrapeName,safeScrapeValue,scrapeArtworkKind,scrapeErrorKind} from './videoScrapeDiagnostics'
import {
  ARTWORK_MAX_BYTES,
  NFO_MAX_BYTES,
  buildDirectorySidecarIndex,
  isArtworkFileName,
  isNfoFileName,
  isSeasonDirectoryName,
  matchDirectorySidecars,
  mergeShowAndEpisodeNfo,
  parseNfoXml,
  stableNfoSyntheticId,
  type DirectorySidecarIndex,
  type MatchedVideoSidecars,
  type ParsedNfoMetadata
} from './nfoParser'
export const SCAN_BATCH_SIZE=32
export const SCAN_FLUSH_INTERVAL_MS=3000
const SCAN_CONCURRENCY=6
export interface VideoItem {serverResume?:{position:number;duration:number};communityTvdbId?:string;imdbId?:string;tracks?:import('@/features/servers/workspace').StreamSelection;originalMetadata?:import('@/features/files/electron/mediaTypes').MediaLibraryItem;id:string;sourceId:string;fileId:string;fileName:string;name:string;type:'movie'|'tv'|'unmatched';local:boolean;addedAt:string;year?:string;releaseDate?:string;rating?:number;genres:string[];certification?:string;overview?:string;poster?:string;backdrop?:string;duration?:number;mediaSubtype?:string;isMiniseries?:boolean;networks?:string[];watched?:boolean;favorite?:boolean;progress?:number;lastWatched?:string;size:number;height?:number;tmdbId?:number;collectionMovies?:VideoItem[];seriesId?:string;seriesName?:string;seasonNumber?:number;episodeNumber?:number;folderPath?:string;folderAncestors?:string[];catalogRoots?:string[];personalRating?:number;continueHidden?:boolean;continueAdded?:boolean;collectionId?:number;collectionName?:string;metadataSource?:'tmdb'|'manual'|'filename'|'nfo'|'server';scrapeRetrying?:boolean}
interface Snapshot{schemaVersion:1;revision:number;items:VideoItem[];playlists:Record<string,string[]>;series:Record<string,string[]>}
const blank=():Snapshot=>({schemaVersion:1,revision:0,items:[],playlists:{},series:{}})
function applyItemsToSnapshot(snapshot:Snapshot,upserts:VideoItem[],revision:number):Snapshot{
 const nextItems=snapshot.items.slice()
 const index=new Map<string,number>()
 for(let i=0;i<nextItems.length;i++)index.set(nextItems[i]!.id,i)
 for(const item of upserts){
  const pos=index.get(item.id)
  if(pos!==undefined)nextItems[pos]=item
  else{index.set(item.id,nextItems.length);nextItems.push(item)}
 }
 return {...snapshot,revision,items:nextItems}
}
function sourceFingerprint(account:Account|undefined,row:any):{fingerprintNamespace:string;fingerprint:string;fileSize:number}|undefined{
 if(!account||!row||typeof row.contentHash!=='string')return undefined
 const fingerprint=row.contentHash.trim()
 if(!fingerprint||typeof row.size!=='number'||!Number.isFinite(row.size)||row.size<=0)return undefined
 if(account.providerId==='aliyun'||account.providerId==='alipan-open'){
  const hashName=typeof row.contentHashName==='string'&&row.contentHashName.trim()?row.contentHashName.trim().toLowerCase():'sha1'
  return {fingerprintNamespace:`aliyun:${hashName}`,fingerprint,fileSize:row.size}
 }
 return undefined
}
export const useVideoCatalog=defineStore('video-catalog',()=>{
 const data=shallowRef<Snapshot>(blank()),loading=ref(false),error=ref(''),scanning=ref(false),scanCount=ref(0),scanMediaCounts=ref({music:0,book:0}),scanSource=ref('')
 const sources=useFileSourcesStore();let generation=0,scanGeneration=0;let writes=Promise.resolve();let loaded=false,initialLoad:Promise<void>|undefined;let pendingCommitTargetRevision:number|undefined
 let latestRead=0
 type CancelReceipt={phase:'cancelled'|'committed'}
 type NativeScan={token:Promise<string>;closing?:Promise<CancelReceipt>}
 let activeScan:NativeScan|undefined;let scanStopNotice=''
 const closeScan=(run:NativeScan)=>run.closing??(run.closing=run.token.then(token=>nativeCall<CancelReceipt>('catalog_scan_cancel',{token})))
 const dailyRanking=ref<TmdbRankedEntry[]>([]);let rankingDay=''
 async function loadRanking(){const day=new Date().toISOString().slice(0,10);if(!isNative()||rankingDay===day)return;try{const values=await Promise.all(['daily-movies','daily-tv'].map(async(kind)=>{const rows:TmdbRankedEntry[]=[];for(let page=1;page<=5;page++){const result=await nativeCall<Record<string,any>>('catalog_metadata',{kind,query:'',year:null,tmdbId:null,page});const payload=result.data??result;if(!Array.isArray(payload.results))throw new Error('每日精选响应无效');for(const row of payload.results)if(Number.isSafeInteger(row.id)&&row.id>0)rows.push({id:row.id,type:kind==='daily-movies'?'movie':'tv'});if(page>=Number(payload.total_pages||1)||!payload.results.length)break}return rows}));dailyRanking.value=values.flat();rankingDay=day}catch{/* Electron daily picks can rotate matched catalog entries while ranking is offline. */}}
 async function readSnapshot(knownRevision?: number) {
  if(!isNative())return
  const current=++generation
  latestRead=current
  loading.value=true
  try {
   const result=knownRevision===undefined
    ? await nativeCall<Snapshot>('catalog_load')
    : await nativeCall<Snapshot|null>('catalog_load',{knownRevision})
   if(current!==generation)return
   if(result!==null)data.value=result
   loaded=true
   error.value=scanStopNotice
  } catch(e) {
   if(current===generation)error.value=(e as Error).message
  } finally {
   if(current===latestRead)loading.value=false
  }
 }
 function load(){return readSnapshot()}
 async function ensureLoaded(){if(loaded)return;if(!initialLoad)initialLoad=load().finally(()=>{initialLoad=undefined});await initialLoad}
 function refreshIfChanged(){return loaded?readSnapshot(data.value.revision):ensureLoaded()}
 function update(action:(draft:Snapshot)=>void,stillCurrent:()=>boolean=()=>true):Promise<void>{return enqueueUpdate(action,stillCurrent)}
 function enqueueUpdate(action:(draft:Snapshot)=>void,stillCurrent:()=>boolean,beforeWrite?:()=>Promise<void>,save?:(fresh:Snapshot,draft:Snapshot)=>Promise<Snapshot>):Promise<void>{
  const work=writes.then(async()=>{
   if(!stillCurrent())return
   if(!isNative())throw new Error('请在Tauri应用中操作媒体库')
   for(let attempt=0;attempt<3;attempt++){
    if(beforeWrite)await beforeWrite();if(!stillCurrent())return
    const fresh=await nativeCall<Snapshot>('catalog_load');if(!stillCurrent())return;const draft=structuredClone(fresh);action(draft)
    pendingCommitTargetRevision=fresh.revision+1
    try{const saved=await (save?save(fresh,draft):nativeCall<Snapshot>('catalog_save',{expectedRevision:fresh.revision,catalog:draft}));if(stillCurrent()&&saved.revision>=data.value.revision){generation++;data.value=saved;loaded=true;error.value=scanStopNotice}return}
    catch(cause){if((cause as {code?:string}).code!=='CATALOG_CONFLICT'||attempt===2)throw cause}
    finally{pendingCommitTargetRevision=undefined}
   }
  });writes=work.catch(()=>{});return work
 }
 function handleCatalogChanged(revision?:number){
  if(typeof revision==='number'&&(revision<=data.value.revision||revision===pendingCommitTargetRevision))return Promise.resolve()
  return load()
 }

 function patch(id:string,patch:Partial<VideoItem>){return update(draft=>{const item=draft.items.find(item=>item.id===id);if(!item)throw new Error('媒体条目已移除');Object.assign(item,patch)})}
 async function remove(ids: string | readonly string[]) {
  const removed = new Set(typeof ids === 'string' ? [ids] : ids)
  if (!removed.size) return
  await update(draft => {
   draft.items = draft.items.filter(item => !removed.has(item.id))
   for (const groups of [draft.playlists, draft.series]) {
    for (const [name, members] of Object.entries(groups)) {
     groups[name] = members.filter(id => !removed.has(id))
    }
   }
  })
 }
 function collection(kind:'playlists'|'series',name:string,ids:string[]){name=name.trim();if(!name)return Promise.reject(new Error('请输入名称'));return update(draft=>{const known=new Set(draft.items.map(item=>item.id));draft[kind][name]=[...new Set([...(draft[kind][name]||[]),...ids.filter(id=>known.has(id))])]})}
 function cancelScan(){
  const run=activeScan,current=++scanGeneration;scanning.value=false
  logScrapeEvent('scan_finish',{status:'cancelling',hasRun:Boolean(run)},{level:'warn'})
  if(run){scanStopNotice='停止请求处理中，尚未获得原生确认';error.value=scanStopNotice}
  if(run)void closeScan(run).then(async receipt=>{
   if(current!==scanGeneration)return
   logScrapeEvent('scan_finish',{status:receipt.phase==='committed'?'cancelled_late_commit':'cancelled'},{level:'warn'})
   if(receipt.phase==='committed'){await load();if(current===scanGeneration){scanStopNotice='停止过迟：扫描已进入最终提交，已提交的清理未撤回';error.value=scanStopNotice}}
   else{scanStopNotice='';error.value=''}
  }).catch(()=>{if(current===scanGeneration){scanStopNotice='停止请求未获原生确认，不能保证后续提交已阻止';error.value=scanStopNotice}})
 }
 async function scan(sourceId:string,rootPath='',metadata?:AcquisitionMetadata){
  if(scanning.value)throw new Error('已有扫描任务');const current=++scanGeneration;scanning.value=true;scanSource.value=sourceId;scanCount.value=0;scanMediaCounts.value={music:0,book:0};scanStopNotice='';error.value='';let run:NativeScan|undefined
  const scanId=nextScrapeScanId(),scanStart=Date.now(),stats={discovered:0,matched:0,unmatched:0,reused:0,retryPending:0};let scanError:unknown=null
  try{await sources.refresh();const local=sources.snapshot.localFolders.some(source=>source.id===sourceId);const account=sources.accounts.find(account=>account.id===sourceId);if(!local&&!account)throw new Error('来源已移除')
   if(current!==scanGeneration)return
   const nfoEnabled=Boolean(useSettingsStore().value.nfoScrapingEnabled)
   logScrapeEvent('scan_start',{scan:scanId,sourceId:safeScrapeValue(sourceId),kind:local?'local':safeScrapeValue(account?.providerId),nfoEnabled,root:safeScrapeName(rootPath||account?.name),hasHint:Boolean(metadata?.tmdbId)})
   const sourceIdentity=()=>local?(sources.snapshot.localFolders.some(source=>source.id===sourceId)?'local':undefined):(()=>{const live=sources.accounts.find(value=>value.id===sourceId);return live?JSON.stringify([live.providerId,live.userId,live.baseUrl,live.deviceId]):undefined})()
   const identity=sourceIdentity(),stillCurrent=()=>current===scanGeneration&&sourceIdentity()===identity
   const validateSource=async()=>{if(current!==scanGeneration)return;await sources.refresh();if(current===scanGeneration&&sourceIdentity()!==identity)throw new Error('扫描期间来源已移除或账号已变化')}
   run={token:nativeCall<string>('catalog_scan_begin',{sourceId,expectedAccount:account?JSON.parse(JSON.stringify(account)):null})};activeScan=run
   const token=await run.token;if(current!==scanGeneration)return
   await load();if(current!==scanGeneration)return;if(error.value)throw new Error(error.value)
   // Only this source participates in scan reuse and reconciliation. Keep a
   // detached baseline for conflict checks while edits to the catalog continue.
   const sourceItems = data.value.items.filter(item => item.sourceId === sourceId)
   const scanBaseline: VideoItem[] = JSON.parse(JSON.stringify(sourceItems))
   const previousFiles = new Map(scanBaseline.map(item => [item.id, item]))
   const metadataCache=new Map<string,Record<string,any>>();
   const metadataInFlight=new Map<string,Promise<Record<string,any>>>();
   const cachedMetadata=async(args:{kind:string;query:string;year:string|null;tmdbId:string|null;page:null;season?:number|null;fingerprintNamespace?:string;fingerprint?:string;fileSize?:number;fileName?:string}):Promise<Record<string,any>>=>{
    const fpKey=args.kind==='movie'&&!args.tmdbId&&args.fingerprintNamespace&&args.fingerprint?`|fp:${args.fingerprintNamespace}:${args.fingerprint}`:''
    const key=`${args.kind}|${args.tmdbId?`id:${args.tmdbId}`:`q:${args.query.trim().toLowerCase()}`}|y:${args.year||''}|s:${args.season??''}${fpKey}`;
    const hit=metadataCache.get(key);if(hit){logScrapeEvent('tmdb_cache_hit',{scan:scanId,kind:args.kind,key:safeScrapeValue(key)});return hit;}
    const active=metadataInFlight.get(key);if(active)return active;
    const payloadArgs:Record<string,any>={kind:args.kind,query:args.query,year:args.year,tmdbId:args.tmdbId,page:args.page,...(args.season!==undefined?{season:args.season}:{}),...(args.fingerprintNamespace&&args.fingerprint&&args.fileSize?{fingerprintNamespace:args.fingerprintNamespace,fingerprint:args.fingerprint,fileSize:args.fileSize}:{}),...(args.fileName?{fileName:args.fileName}:{})};
    const promise=(async()=>{
     const res=await nativeCall<Record<string,any>>('catalog_metadata',payloadArgs);
     if(res&&res.code!==undefined&&res.code!==0&&res.code!==404)throw new Error('元数据服务暂不可用');
     if(res){if(metadataCache.size>=1024)metadataCache.delete(metadataCache.keys().next().value!);metadataCache.set(key,res);}
     return res;
    })().finally(()=>metadataInFlight.delete(key));
    metadataInFlight.set(key,promise);
    return promise;
   };
   type SidecarRef={id:string;name:string;size:number;rawRow:any}
   const showSidecarParents=new Map<string,DirectorySidecarIndex<SidecarRef>>()
   const nfoCache=new Map<string,Promise<ParsedNfoMetadata|null>>()
   const artworkKeyCache=new Map<string,Promise<string|undefined>>()
   const readSidecarBytes=async(ref:SidecarRef,maxBytes:number):Promise<number[]|undefined>=>{
    if(ref.size>maxBytes)return undefined
    if(account&&account.providerId==='webdav'){
     const response=await rawRequest(account,'GET',ref.id,undefined,{},15000)
     if(response.status<200||response.status>=300||response.body.length>maxBytes)return undefined
     return response.body
    }
    if(account&&account.providerId==='alist'){
     const resolved=await driver(account).resolve(account,ref.rawRow)
     const res=await fetch(resolved.url,{headers:resolved.headers,signal:AbortSignal.timeout(15000)})
     if(!res.ok)return undefined
     const len=Number(res.headers.get('content-length')||'0')
     if(len>maxBytes)return undefined
     const buf=new Uint8Array(await res.arrayBuffer())
     if(buf.byteLength>maxBytes)return undefined
     return Array.from(buf)
    }
    return undefined
   }
   const readParsedNfo=(ref:SidecarRef|undefined):Promise<ParsedNfoMetadata|null>=>{
    if(!ref)return Promise.resolve(null)
    const hit=nfoCache.get(ref.id);if(hit)return hit
    const task=(async()=>{
     try{
      if(ref.size>NFO_MAX_BYTES)return null
      let xml=''
      if(local){
       xml=await nativeCall<string>('local_read_text',{sourceId,relativePath:ref.id,maxBytes:NFO_MAX_BYTES})
      }else if(account&&['smb','nfs','ftp'].includes(account.providerId)){
       xml=await nativeCall<string>('network_share_read_text',{accountId:account.id,fileId:ref.id,maxBytes:NFO_MAX_BYTES})
      }else if(account&&['webdav','alist'].includes(account.providerId)){
       const bytes=await readSidecarBytes(ref,NFO_MAX_BYTES)
       if(bytes?.length)xml=new TextDecoder('utf-8').decode(new Uint8Array(bytes))
      }
      if(!xml)return null
      const parsed=parseNfoXml(xml)
      if(!parsed)logScrapeEvent('nfo_error',{scan:scanId,stage:'parse_nfo',file:safeScrapeName(ref.name),error:'InvalidOrUnsupportedRoot'},{level:'warn'})
      return parsed
     }catch(err){logScrapeEvent('nfo_error',{scan:scanId,stage:'read_nfo',file:safeScrapeName(ref.name),error:scrapeErrorKind(err)},{level:'warn'});return null}
    })()
    nfoCache.set(ref.id,task);return task
   }
   const resolveLocalArtwork=(ref:SidecarRef|undefined):Promise<string|undefined>=>{
    if(!ref)return Promise.resolve(undefined)
    const hit=artworkKeyCache.get(ref.id);if(hit)return hit
    const task=(async()=>{
     try{
      if(ref.size>ARTWORK_MAX_BYTES)return undefined
      let key:string|undefined
      if(local){
       key=await nativeCall<string>('local_cache_artwork',{sourceId,relativePath:ref.id})
      }else if(account&&['smb','nfs','ftp'].includes(account.providerId)){
       key=await nativeCall<string>('network_share_cache_artwork',{accountId:account.id,fileId:ref.id})
      }else if(account&&['webdav','alist'].includes(account.providerId)){
       const bytes=await readSidecarBytes(ref,ARTWORK_MAX_BYTES)
       if(bytes?.length)key=await nativeCall<string>('catalog_cache_artwork_bytes',{bytes})
      }
      if(!key)return undefined
      return cachedLocalArtworkUrl(key)
     }catch(err){logScrapeEvent('nfo_error',{scan:scanId,stage:'artwork_read',file:safeScrapeName(ref.name),error:scrapeErrorKind(err)},{level:'warn'});return undefined}
    })()
    artworkKeyCache.set(ref.id,task);return task
   }
   const mediaIndex=account&&['jellyfin','emby','plex'].includes(account.providerId)?undefined:createSourceMediaIndex(sourceId,account?.name||sources.snapshot.localFolders.find(folder=>folder.id===sourceId)?.name||'',rootPath,stillCurrent)
   const MEDIA_FLUSH_BATCH_SIZE=512
   const MEDIA_FLUSH_INTERVAL_MS=5000
   let pendingMediaFiles:DiscoveredMediaFile[]=[]
   let lastMediaCommit=0
   const seenMedia=new Set<string>()
   const flushMedia=async()=>{
    if(!mediaIndex||!pendingMediaFiles.length)return
    await validateSource();if(!stillCurrent())return
    const batch=pendingMediaFiles;pendingMediaFiles=[]
    await mediaIndex.append(batch)
    lastMediaCommit=Date.now()
   }
   let rootDisplay=rootPath
   if(!local&&account&&['aliyun','alipan-open'].includes(account.providerId)&&rootPath.startsWith('{')){
    try{rootDisplay=await aliFileDisplayPath(account,rootPath)}catch{rootDisplay=''}
   }
   const pending=[rootPath],parents=new Map<string,string[]>([[rootPath,[]]]),displayPaths=new Map<string,string>([[rootPath,rootDisplay]]),visited=new Set<string>();let batch:VideoItem[]=[];let committed=false,lastCommit=Date.now(),flushing=false;const seen=new Set<string>();const addedAt=new Date().toISOString()
   const excludedDirectories=new Set<string>()
   const folderExtras=local || (account && supportsFolderExtras(account.providerId))
   const extraFolders=new Set<string>()
   const excludedWrites=new Map<string,VideoItem>()
   let activeDirectory=rootPath
   let directoryWrites=new Map<string,VideoItem>()
   const flush=async(complete=false)=>{
    if(current!==scanGeneration||!batch.length&&!complete)return
    if(sourceIdentity()!==identity)throw new Error('扫描期间来源已移除或账号已变化')
    const pendingItems=batch.splice(0,batch.length),flushStart=Date.now()
    flushing=true
    try{
     if(complete){
      let removedCount=0
      await enqueueUpdate(draft=>{
       const existing=new Map(draft.items.map(item=>[item.id,item]))
       for(const item of pendingItems){const merged=mergeScanItem(item,existing.get(item.id),previousFiles.get(item.id),rootPath);if(merged)existing.set(item.id,merged)}
       const removed=new Set<string>()
       // Only a complete traversal can remove an unchanged membership that existed at scan start.
       // Concurrent additions/edits and all other roots remain outside this cleanup set.
       const cleanupCandidates = new Map([...previousFiles, ...excludedWrites])
       for(const [id,before]of cleanupCandidates){const item=existing.get(id);if(before.sourceId!==sourceId||seen.has(id)||!item||!(before.catalogRoots||['']).includes(rootPath)||JSON.stringify(item)!==JSON.stringify(before))continue
        const roots=(item.catalogRoots||['']).filter(root=>root!==rootPath);if(roots.length)existing.set(id,{...item,catalogRoots:roots});else{existing.delete(id);removed.add(id)}
       }
       removedCount=removed.size
       draft.items=[...existing.values()];for(const groups of [draft.playlists,draft.series])for(const name of Object.keys(groups))groups[name]=groups[name]!.filter(id=>!removed.has(id))
      },stillCurrent,validateSource,(fresh,draft)=>nativeCall<Snapshot>('catalog_scan_commit',{token,expectedRevision:fresh.revision,catalog:draft,complete:true}))
      logScrapeEvent('commit_batch',{scan:scanId,count:pendingItems.length,complete:true,elapsedMs:Date.now()-flushStart})
      logScrapeEvent('scan_reconcile',{scan:scanId,executed:true,removed:removedCount})
     }else{
      const work=writes.then(async()=>{
       if(!stillCurrent())return
       if(!isNative())throw new Error('请在Tauri应用中操作媒体库')
       for(let attempt=0;attempt<3;attempt++){
        await validateSource();if(!stillCurrent())return
        const base=attempt===0?data.value:await nativeCall<Snapshot>('catalog_load')
        if(!stillCurrent())return
        const existing=new Map(base.items.map(item=>[item.id,item]))
        const toUpsert:VideoItem[]=[]
        for(const item of pendingItems){
         const merged=mergeScanItem(item,existing.get(item.id),previousFiles.get(item.id),rootPath)
         if(merged){existing.set(item.id,merged);toUpsert.push(merged)}
        }
        pendingCommitTargetRevision=base.revision+1
        try{
         const receipt=await nativeCall<{revision:number}>('catalog_scan_commit_batch',{token,expectedRevision:base.revision,items:toUpsert})
         for(const item of toUpsert)if(item.folderPath===activeDirectory)directoryWrites.set(item.id,item)
         if(stillCurrent()&&receipt.revision>=data.value.revision){generation++;data.value=applyItemsToSnapshot(base,toUpsert,receipt.revision);loaded=true;error.value=scanStopNotice}
         return
        }catch(cause){if((cause as {code?:string}).code!=='CATALOG_CONFLICT'||attempt===2)throw cause}
        finally{pendingCommitTargetRevision=undefined}
       }
      });writes=work.catch(()=>{});await work
      logScrapeEvent('commit_batch',{scan:scanId,count:pendingItems.length,complete:false,elapsedMs:Date.now()-flushStart})
     }
     if(current===scanGeneration&&sourceIdentity()!==identity)throw new Error('扫描期间来源已移除或账号已变化')
     if(stillCurrent()){committed=true;lastCommit=Date.now()}
    }catch(err){
     if(current===scanGeneration&&pendingItems.length)batch.unshift(...pendingItems)
     throw err
    }finally{
     flushing=false
    }
   }
   directories: while(pending.length){if(current!==scanGeneration)return;const parent=pending.shift()!;if(visited.has(parent))continue;visited.add(parent);if(visited.size>10000)throw new Error('目录超过扫描上限，请选择更小的来源')
    if((parents.get(parent)||[]).some(ancestor=>excludedDirectories.has(ancestor)))continue
    activeDirectory=parent
    directoryWrites=new Map()
    const directoryVideoIds=new Set<string>()
    const directoryMedia:DiscoveredMediaFile[]=[]
    const displayParent=displayPaths.get(parent)??parent
    const dirStart=Date.now();let dirVideos=0,dirReused=0,dirSubdirs=0
    const dirSidecarRefs:SidecarRef[]=[];const parentShowIndex=showSidecarParents.get(parent);const seasonChildren:string[]=[]
    const isExtraFolder=extraFolders.has(parent)
    let cursor:string|undefined;const cursors=new Set<string>();do{
     if(current!==scanGeneration)return
     const page=local?await localList(sourceId,parent):await driver(account!).list(account!,parent,cursor)
     if(current!==scanGeneration)return
     if (('scanExcluded' in page && page.scanExcluded) ||
         page.entries.some(row => !row.isDirectory && row.name === '.nomedia')) {
      excludedDirectories.add(parent)
      for(const id of directoryVideoIds)seen.delete(id)
      for(const [id,item] of directoryWrites)excludedWrites.set(id,item)
      batch=batch.filter(item=>!directoryVideoIds.has(item.id))
      for(const file of directoryMedia)seenMedia.delete(file.id)
      scanCount.value=seen.size
      continue directories
     }
     const layout=folderExtras && !isExtraFolder ? folderExtraLayout<LocalEntry|SourceEntry>(page.entries) : undefined
     const extraIds=new Set(layout?.extras.map(row=>row.id))
     if(layout && !cursor && !('nextCursor' in page && page.nextCursor)){
      const provider=local?'local':account!.providerId
      const directory=extraScanDirectory(local?undefined:account,parent)
      const disc=await discExtraLayout<LocalEntry|SourceEntry>(provider,directory,page.entries,path=>
       readExtraDirectory(sourceId,account,local,path,()=>{if(!stillCurrent())throw new Error('Scan cancelled')})
      ).catch(()=>undefined)
      if(!stillCurrent())return
      for(const extra of disc?.extras??[])extraIds.add(extra.id)
      for(const folder of disc?.folders??layout.folders){
       extraFolders.add('relativePath' in folder ? folder.relativePath : folder.id)
      }
     }
     for(const row of page.entries){
      if(row.isDirectory)continue
      const refId='relativePath'in row?row.relativePath:row.id
      const kind=mediaIndex&&sourceMediaKind(row.name)
      if(kind&&!seenMedia.has(refId)){
       seenMedia.add(refId)
       if(seenMedia.size>100000)throw new Error('音乐和书籍数量超过上限，请缩小扫描范围')
       directoryMedia.push({id:refId,name:row.name,parent,size:row.size,thumbnail:'thumbnail'in row?row.thumbnail:undefined})
      }
      if(nfoEnabled&&(isNfoFileName(row.name)||isArtworkFileName(row.name)))dirSidecarRefs.push({id:refId,name:row.name,size:row.size||0,rawRow:row})
     }
     const dirIndex=nfoEnabled?buildDirectorySidecarIndex(dirSidecarRefs):undefined
     const pageVideos:Array<(typeof page.entries)[number]>=[]
     for(const row of page.entries){if(current!==scanGeneration)return;if(row.isDirectory){dirSubdirs++;const child='relativePath'in row?row.relativePath:row.id;pending.push(child);if(!parents.has(child))parents.set(child,[...(parents.get(parent)||[]),parent]);if(!displayPaths.has(child)){const base=displayPaths.get(parent)??'';displayPaths.set(child,local?child:(base?`${base.replace(/\/+$/,'')}/${row.name}`:row.name))}if(isSeasonDirectoryName(row.name))seasonChildren.push(child);continue}if(!row.playable||mediaIndex&&sourceMediaKind(row.name))continue
      const id=JSON.stringify([sourceId,row.id]);if(seen.has(id))continue
      if(extraIds.has(row.id) || (isExtraFolder && isFolderExtraVideo(row))){
       if(previousFiles.has(id)){seen.add(id);directoryVideoIds.add(id)}
       continue
      }
      seen.add(id);directoryVideoIds.add(id);stats.discovered++;dirVideos++;pageVideos.push(row)
     }
     const allowSharedMovieSidecars=dirVideos<=1&&!('nextCursor' in page && page.nextCursor)
     const processVideoRow=async(row:(typeof page.entries)[number])=>{
      if(current!==scanGeneration)return
      const fileId='relativePath'in row?row.relativePath:row.id;const id=JSON.stringify([sourceId,row.id])
      const item:VideoItem={id,sourceId,fileId,fileName:row.name,name:row.name,type:'unmatched',local,addedAt,genres:[],size:row.size,folderPath:parent,folderAncestors:[...(parents.get(parent)||[]),parent],catalogRoots:[rootPath]}
      const previous=previousFiles.get(id)
      if(previous&&previous.size===row.size&&((previous.fileName===row.name&&previous.type!=='unmatched')||previous.metadataSource==='manual')&&!previous.scrapeRetrying){stats.reused++;dirReused++;Object.assign(item,structuredClone(previous),{fileName:row.name,fileId,size:row.size,folderPath:parent,folderAncestors:[...(parents.get(parent)||[]),parent],catalogRoots:[rootPath]})}
      else if(account&&['jellyfin','emby','plex'].includes(account.providerId)){
       const info=await serverMetadata(account,row.id);Object.assign(item,info);item.metadataSource='server'
      }else{
       const {normalized,hint}=acquisitionDescriptor(row.name,parent,rootPath,metadata,displayParent);item.seasonNumber=normalized.seasonNumber;item.episodeNumber=normalized.episodeNumber
       const sidecars:MatchedVideoSidecars<SidecarRef>|undefined=(nfoEnabled&&dirIndex&&(dirSidecarRefs.length||parentShowIndex))?matchDirectorySidecars(dirIndex,row.name,parentShowIndex,allowSharedMovieSidecars):undefined
       let nfo:ParsedNfoMetadata|null=null
       if(sidecars&&(sidecars.videoNfo||sidecars.movieNfo||sidecars.tvshowNfo)){
        const epOrMovieNfo=await readParsedNfo(sidecars.videoNfo)
        const isTvHint=Boolean(hint?hint.mediaType==='tv':normalized.episodeNumber!==undefined)||epOrMovieNfo?.kind==='episodedetails'||(!epOrMovieNfo&&Boolean(sidecars.tvshowNfo)&&!sidecars.movieNfo)
        nfo=isTvHint?mergeShowAndEpisodeNfo(await readParsedNfo(sidecars.tvshowNfo),epOrMovieNfo):(epOrMovieNfo||await readParsedNfo(sidecars.movieNfo))
       }
       if(nfo||sidecars?.posterFile||sidecars?.fanartFile||sidecars?.thumbFile){
        logScrapeEvent('nfo_resolved',{scan:scanId,file:safeScrapeName(row.name),kind:nfo?safeScrapeValue(nfo.kind):'artwork_only',hasTitle:Boolean(nfo?.title),tmdbId:nfo?.tmdbId??'',year:nfo?.year??'',season:nfo?.season??'',ep:nfo?.episode??'',hasPoster:Boolean(sidecars?.posterFile),hasFanart:Boolean(sidecars?.fanartFile),hasThumb:Boolean(sidecars?.thumbFile)})
       }
       if(nfo&&item.episodeNumber===undefined&&nfo.episode&&nfo.episode>0){item.seasonNumber=nfo.season??1;item.episodeNumber=nfo.episode}
       const lookupQuery=normalized.searchTitle||nfo?.title||nfo?.originalTitle||''
       const isEpisodeOnlyNfo=nfo?.kind==='episodedetails'
       const effectiveTmdbId=hint?String(hint.tmdbId):((!isEpisodeOnlyNfo&&nfo?.tmdbId)?String(nfo.tmdbId):null)
       const effectiveYear=hint?null:(normalized.releaseYear?String(normalized.releaseYear):(!isEpisodeOnlyNfo?(nfo?.year||null):null))
       logScrapeEvent('file_parse',{scan:scanId,file:safeScrapeName(row.name),kind:hint?hint.mediaType:(item.episodeNumber!==undefined?'tv':(lookupQuery?'movie':'unknown')),primary:safeScrapeValue(lookupQuery),year:effectiveYear??'',season:item.seasonNumber??0,ep:item.episodeNumber??0,tmdbIdHint:effectiveTmdbId??''})
       if(lookupQuery||hint||effectiveTmdbId){
        let matchedViaTmdb=false,transientFailure=false
        const fp=sourceFingerprint(account,row)
        const fpArgs=fp?{...fp,fileName:row.name}:{}
        try{
         const isTv=hint?hint.mediaType==='tv':(item.episodeNumber!==undefined||nfo?.kind==='tvshow'||nfo?.kind==='episodedetails'&&Boolean(item.episodeNumber))
         const kind=hint?.mediaType||(isTv?'tv':'movie')
         const requestedSeason=hint?.mediaType==='tv'?hint.seasonNumber:(isTv?item.seasonNumber:undefined)
         const candidateTitles=effectiveTmdbId?[lookupQuery]:[...new Set([lookupQuery,...(normalized.searchTitles||[]),nfo?.title,nfo?.originalTitle].filter((v):v is string=>Boolean(v&&v.trim())))]
         let payload:Record<string,any>={code:404},result:Record<string,any>={},info:Record<string,any>|undefined
         for(const candidate of candidateTitles){
          const candidateYear=effectiveTmdbId||!effectiveYear||candidate.includes(effectiveYear)?null:effectiveYear
          payload=await cachedMetadata({kind,query:effectiveTmdbId?'':candidate,year:candidateYear,tmdbId:effectiveTmdbId,page:null,...(requestedSeason!==undefined?{season:requestedSeason}:{}),...fpArgs})
          result=payload.data??payload;info=result.tv||result
          if(payload.code!==404&&info?.id)break
         }
         if((payload.code===404||!info?.id)&&isTv&&!effectiveTmdbId&&effectiveYear&&candidateTitles.length>0&&!candidateTitles[0]!.includes(effectiveYear)){
          payload=await cachedMetadata({kind,query:candidateTitles[0]!,year:null,tmdbId:null,page:null,...(requestedSeason!==undefined?{season:requestedSeason}:{}),...fpArgs})
          result=payload.data??payload;info=result.tv||result
         }
         if((payload.code===404||!info?.id)&&isTv&&!effectiveTmdbId&&requestedSeason!==undefined&&requestedSeason>1&&item.episodeNumber&&item.episodeNumber>0){
          const targetEpisode=item.episodeNumber
          let splitPayload:Record<string,any>={code:404},splitResult:Record<string,any>={},splitInfo:Record<string,any>|undefined
          const isSplitMatch=(p:Record<string,any>,r:Record<string,any>,i:Record<string,any>|undefined)=>{
           if(p.code===404||!i?.id)return false
           if(Number(i.number_of_seasons??i.numberOfSeasons??1)>=requestedSeason)return false
           const s1=r.current_season||r.currentSeason||(r.season_number!==undefined&&Array.isArray(r.episodes)?r:undefined)
           return Boolean(s1&&Array.isArray(s1.episodes)&&s1.episodes.some((ep:any)=>ep.episode_number===targetEpisode))
          }
          for(const candidate of candidateTitles){
           const candidateYear=!effectiveYear||candidate.includes(effectiveYear)?null:effectiveYear
           const tryPayload=await cachedMetadata({kind:'tv',query:candidate,year:candidateYear,tmdbId:null,page:null,season:1,...fpArgs})
           const tryResult=tryPayload.data??tryPayload;const tryInfo=tryResult.tv||tryResult
           if(isSplitMatch(tryPayload,tryResult,tryInfo)){splitPayload=tryPayload;splitResult=tryResult;splitInfo=tryInfo;break}
          }
          if(!splitInfo&&effectiveYear&&candidateTitles.length>0&&!candidateTitles[0]!.includes(effectiveYear)){
           const tryPayload=await cachedMetadata({kind:'tv',query:candidateTitles[0]!,year:null,tmdbId:null,page:null,season:1,...fpArgs})
           const tryResult=tryPayload.data??tryPayload;const tryInfo=tryResult.tv||tryResult
           if(isSplitMatch(tryPayload,tryResult,tryInfo)){splitPayload=tryPayload;splitResult=tryResult;splitInfo=tryInfo}
          }
          if(splitInfo?.id){
           payload=splitPayload;result=splitResult;info=splitInfo;item.seasonNumber=1
           logScrapeEvent('tv_split_cour_fallback',{scan:scanId,file:safeScrapeName(row.name),requestedSeason,resolvedSeason:1,ep:targetEpisode,tmdbId:splitInfo.id})
          }
         }
         if(payload.code===404){/* confirmed miss */}else if(info?.id){
          if(hint&&Number(info.id)!==hint.tmdbId)throw new Error('获取元数据身份不一致')
          let inlineSeason=result.current_season||(result.season_number!==undefined&&Array.isArray(result.episodes)?result:undefined)
          if(hint?.mediaType==='tv'){
           if(!inlineSeason){
            const hintedSeasonResponse=await cachedMetadata({kind:'tv',query:'',year:null,tmdbId:String(hint.tmdbId),page:null,season:hint.seasonNumber})
            const seasonData=hintedSeasonResponse.data??hintedSeasonResponse
            inlineSeason=seasonData.current_season||seasonData
           }
           if(!inlineSeason||inlineSeason.season_number!==hint.seasonNumber||!(inlineSeason.episodes||[]).some((ep:any)=>ep.episode_number===normalized.episodeNumber))throw new Error('获取季集元数据不一致')
          }
          applyMetadata(item,info,isTv);matchedViaTmdb=true
          if(!item.poster&&sidecars){item.poster=(await resolveLocalArtwork(sidecars.posterFile))||nfo?.thumbUrl}
          if(!item.backdrop&&sidecars){item.backdrop=(await resolveLocalArtwork(sidecars.fanartFile))||nfo?.fanartUrl}
          if(item.type==='tv'&&item.seasonNumber!==undefined){
           let details=inlineSeason
           if(!details){
            const seasonResponse=await cachedMetadata({kind:'tv',query:'',year:null,tmdbId:String(item.tmdbId),page:null,season:item.seasonNumber})
            if(seasonResponse.code!==404){const seasonData=seasonResponse.data??seasonResponse;details=seasonData.current_season||seasonData}
           }
           if(details){
            const episode=(details.episodes||[]).find((entry:any)=>entry.episode_number===item.episodeNumber)
            const fallbackStill=!episode?.still_path&&sidecars?((await resolveLocalArtwork(sidecars.thumbFile))||item.backdrop||item.poster):undefined
            item.originalMetadata={...item.originalMetadata!,seasons:[{id:Number(details.id||item.seasonNumber),seasonNumber:item.seasonNumber,name:details.name||'Season '+item.seasonNumber,episodeCount:details.episode_count||details.episodes?.length||0,overview:details.overview,posterPath:details.poster_path,airDate:details.air_date,credits:details.credits,episodes:episode?[{id:episode.id,seasonNumber:item.seasonNumber,episodeNumber:episode.episode_number,name:episode.name,overview:episode.overview,stillPath:episode.still_path||fallbackStill,airDate:episode.air_date,runtime:episode.runtime,crew:episode.crew,driveFiles:[]}]:[]}]}
            if(episode?.runtime)item.duration=episode.runtime*60
           }
          }
         }
        }catch(lookupErr){transientFailure=true;logScrapeEvent('tmdb_error',{scan:scanId,file:safeScrapeName(row.name),error:scrapeErrorKind(lookupErr)},{level:'warn'})}
        if(!matchedViaTmdb){
         if(nfo?.title){
          const isTv=nfo.kind==='tvshow'||nfo.kind==='episodedetails'||item.episodeNumber!==undefined
          const resolvedId=(!isEpisodeOnlyNfo&&nfo.tmdbId)||stableNfoSyntheticId(`${sourceId}|${isTv?'tv':'movie'}|${isTv?nfo.title:id}|${nfo.year||''}`)
          logScrapeEvent('nfo_fallback',{scan:scanId,file:safeScrapeName(row.name),mediaType:isTv?'tv':'movie',id:resolvedId,reason:transientFailure?'tmdb_error':'tmdb_miss'})
          const posterUrl=sidecars?((await resolveLocalArtwork(sidecars.posterFile))||nfo.thumbUrl):nfo.thumbUrl
          const backdropUrl=sidecars?((await resolveLocalArtwork(sidecars.fanartFile))||nfo.fanartUrl):nfo.fanartUrl
          const thumbUrl=sidecars?((await resolveLocalArtwork(sidecars.thumbFile))||backdropUrl||posterUrl):(backdropUrl||posterUrl)
          item.type=isTv?'tv':'movie'
          item.metadataSource='nfo'
          item.scrapeRetrying=false
          item.tmdbId=resolvedId
          item.name=nfo.title
          item.seriesName=isTv?nfo.title:undefined
          item.overview=nfo.overview
          item.year=nfo.year
          item.releaseDate=nfo.releaseDate
          item.rating=nfo.rating
          item.genres=nfo.genres
          item.certification=nfo.mpaa
          if(nfo.runtime)item.duration=nfo.runtime*60
          item.poster=posterUrl
          item.backdrop=backdropUrl
          item.originalMetadata={id:item.id,parentId:'',type:item.type,name:item.name,genres:item.genres,overview:item.overview,posterUrl:item.poster,backdropUrl:item.backdrop,year:item.year,releaseDate:item.releaseDate,rating:item.rating,certification:item.certification,tmdbId:item.tmdbId,imdbId:nfo.imdbId,metadataSource:'nfo',addedAt:new Date(item.addedAt),driveFiles:[],...(isTv&&item.seasonNumber!==undefined?{seasons:[{id:resolvedId*100-item.seasonNumber,seasonNumber:item.seasonNumber,name:'第 '+item.seasonNumber+' 季',episodeCount:1,episodes:item.episodeNumber!==undefined?[{id:stableNfoSyntheticId(`${resolvedId}|S${item.seasonNumber}E${item.episodeNumber}`),seasonNumber:item.seasonNumber,episodeNumber:item.episodeNumber,name:nfo.episodeTitle||`第 ${item.episodeNumber} 集`,overview:nfo.overview,stillPath:thumbUrl,airDate:nfo.releaseDate,runtime:nfo.runtime,driveFiles:[]}]:[]}]}:{})}
         }else if(transientFailure){item.scrapeRetrying=true}
        }
       }
       if(nfo?.imdbId && /^tt\d{1,12}$/i.test(nfo.imdbId.trim())) item.imdbId=nfo.imdbId.trim().toLowerCase()
       if(nfo?.tvdbId && /^[1-9][0-9]{0,17}$/.test(nfo.tvdbId) && (
         (item.type==='movie' && nfo.kind==='movie') ||
         (item.type==='tv' && nfo.kind==='tvshow' && (item.episodeNumber??0)>0 && (normalized.episodeNumbers?.length??0)<=1)
       )) item.communityTvdbId=nfo.tvdbId
       if(item.type==='unmatched'){if(item.scrapeRetrying)stats.retryPending++;else stats.unmatched++}else{stats.matched++}
       logScrapeEvent('file_outcome',{scan:scanId,file:safeScrapeName(row.name),status:item.scrapeRetrying?'retry_pending':(item.type==='unmatched'?'unmatched':'matched'),mediaType:item.type,provider:item.metadataSource||'',tmdbId:item.tmdbId??'',poster:scrapeArtworkKind(item.poster),backdrop:scrapeArtworkKind(item.backdrop)})
      }
      if(current!==scanGeneration)return
      batch.push(item);scanCount.value=seen.size;if(seen.size>100000)throw new Error('媒体数量超过上限，请缩小扫描范围')
      if(!flushing&&(!committed||batch.length>=SCAN_BATCH_SIZE||Date.now()-lastCommit>=SCAN_FLUSH_INTERVAL_MS))await flush()
     }
     if(!committed&&pageVideos.length>0)await processVideoRow(pageVideos.shift()!)
     if(current!==scanGeneration)return
     if(pageVideos.length>0){
      let nextIdx=0,poolError:unknown=null
      const workers=Array.from({length:Math.min(SCAN_CONCURRENCY,pageVideos.length)},async()=>{
       while(!poolError&&current===scanGeneration){
        const idx=nextIdx++
        if(idx>=pageVideos.length)break
        try{await processVideoRow(pageVideos[idx]!)}
        catch(err){if(!poolError)poolError=err}
       }
      })
      await Promise.all(workers)
      if(poolError)throw poolError
     }
     if(current!==scanGeneration)return
     cursor='nextCursor'in page?page.nextCursor:undefined;if(cursor){if(cursors.has(cursor))throw new Error('来源分页重复，扫描已停止');cursors.add(cursor)}
     if(cursor&&batch.length)await flush()
    }while(cursor)
    for(const file of directoryMedia){
     const kind=sourceMediaKind(file.name)
     if(kind)scanMediaCounts.value[kind]++
     pendingMediaFiles.push(file)
     if(pendingMediaFiles.length>=MEDIA_FLUSH_BATCH_SIZE)await flushMedia()
    }
    if(pendingMediaFiles.length&&(lastMediaCommit===0||Date.now()-lastMediaCommit>=MEDIA_FLUSH_INTERVAL_MS))await flushMedia()
    logScrapeEvent('dir_list',{scan:scanId,dir:safeScrapeName(displayParent||parent||rootPath),videos:dirVideos,reused:dirReused,subdirs:dirSubdirs,sidecars:dirSidecarRefs.length,elapsedMs:Date.now()-dirStart})
    if(nfoEnabled&&seasonChildren.length){
     const completedIndex=buildDirectorySidecarIndex(dirSidecarRefs)
     for(const child of seasonChildren)showSidecarParents.set(child,completedIndex)
    }
   }
   if(current!==scanGeneration)return
   await validateSource();if(!stillCurrent())return
   if(batch.length)await flush()
   if(current!==scanGeneration)return
   await flushMedia()
   if(stillCurrent())await mediaIndex?.finish()
   await flush(true)
   return stillCurrent()
  }catch(e){scanError=e;logScrapeEvent('dir_error',{scan:scanId,error:scrapeErrorKind(e)},{level:'warn'});if(current===scanGeneration){error.value=(e as Error).message;throw e}}finally{
   logScrapeEvent('scan_finish',{scan:scanId,status:scanError?'failed':(current!==scanGeneration?'cancelled':'done'),discovered:stats.discovered,matched:stats.matched,unmatched:stats.unmatched,reused:stats.reused,retryPending:stats.retryPending,elapsedMs:Date.now()-scanStart,error:scrapeErrorKind(scanError)},{level:scanError?'warn':'info'})
   if(run)try{await closeScan(run)}catch{if(current===scanGeneration&&!error.value)error.value='关闭扫描提交令牌失败，请刷新后重试'}
   if(activeScan===run)activeScan=undefined
   if(current===scanGeneration)scanning.value=false
  }
 }
 async function scanFolder(sourceId:string,path:string,metadata?:AcquisitionMetadata){
  const account=sources.accounts.find(account=>account.id===sourceId);if(account&&['jellyfin','emby','plex'].includes(account.providerId))throw new Error('媒体服务器使用服务端元数据，不执行目录刮削')
  return scan(sourceId,path,metadata)
 }
 async function removeFolder(sourceId:string,path:string){if(scanning.value&&scanSource.value===sourceId)cancelScan();await update(draft=>{
  const removed=new Set<string>();draft.items=draft.items.filter(item=>{if(item.sourceId!==sourceId)return true;const roots=item.catalogRoots||[''];item.catalogRoots=roots.filter(root=>root!==path);const belongs=item.folderPath===path||item.folderAncestors?.includes(path)||path==='';if(belongs&&!item.catalogRoots.length){removed.add(item.id);return false}return true})
  for(const groups of [draft.playlists,draft.series])for(const name of Object.keys(groups))groups[name]=groups[name]!.filter(id=>!removed.has(id))
 });await removeSourceMedia(sourceId,path)}
 async function play(item:VideoItem,siblings:VideoItem[]=[item]){const rows=siblings.some(value=>value.id===item.id)?siblings:[item];await nativeCall('player_open_catalog_queue',{entries:catalogQueueEntries(rows),index:rows.findIndex(value=>value.id===item.id),loopPlayback:false})}
 async function playMany(items:VideoItem[],mode:'play'|'loop'|'shuffle'='play'){
  const rows=[...items];if(!rows.length)throw new Error('没有可播放的视频');if(rows.length>1000)throw new Error('播放列表超过1000项，请缩小范围')
  if(mode==='shuffle')for(let index=rows.length-1;index>0;index--){const target=Math.floor(Math.random()*(index+1));[rows[index],rows[target]]=[rows[target]!,rows[index]!]}
  await nativeCall('player_open_catalog_queue',{entries:catalogQueueEntries(rows),index:0,loopPlayback:mode==='loop'})
 }
 let lastProgressKey='',lastProgressTime=0
 async function recordProgress(snapshot:PlayerSnapshot){
  if(!Number.isFinite(snapshot.duration)||!Number.isFinite(snapshot.position)||snapshot.duration<=0||snapshot.position<0||!['playing','paused','ended'].includes(snapshot.state))return
  const item=data.value.items.find(item=>item.sourceId===snapshot.sourceId&&(item.fileId===snapshot.itemId||item.id===JSON.stringify([snapshot.sourceId,snapshot.itemId])));sources.recordPlayback(snapshot,[item?.folderPath||'',...(item?.folderAncestors||[])]);if(!item)return
  const now=Date.now(),key=snapshot.sessionId+':'+snapshot.state
  if(key===lastProgressKey&&now-lastProgressTime<15000)return
  lastProgressKey=key;lastProgressTime=now
  const progress=Math.min(100,Math.max(0,snapshot.position/snapshot.duration*100))
  await patch(item.id,{progress,lastWatched:new Date().toISOString(),watched:snapshot.state==='ended'||progress>=90?true:item.watched})
 }
 const items=computed(()=>data.value.items)
 return{data,items,loading,error,scanning,scanCount,scanMediaCounts,scanSource,dailyRanking,loadRanking,load,ensureLoaded,refreshIfChanged,handleCatalogChanged,update,patch,remove,collection,scan,scanFolder,removeFolder,cancelScan,play,playMany,recordProgress}
})
/** Merge a scan candidate against the latest persisted item, never its captured mutable snapshot. */
function mergeScanItem(candidate:VideoItem,latest:VideoItem|undefined,before:VideoItem|undefined,root:string):VideoItem|undefined {
 if(!latest)return before?undefined:{...candidate,catalogRoots:[root]} // Respect a concurrent user deletion.
 const physical=['fileId','fileName','size','folderPath','folderAncestors'] as const
 if(before&&physical.some(key=>JSON.stringify(latest[key])!==JSON.stringify(before[key])))return latest
 if(before&&(before.catalogRoots||['']).includes(root)&&!(latest.catalogRoots||['']).includes(root))return latest
 const preserveMetadata=!before||latest.metadataSource==='manual'||latest.type!=='unmatched'&&candidate.type==='unmatched'
 const merged:VideoItem=preserveMetadata?{...candidate,...latest}:{...candidate}
 // User choices belong to the latest snapshot, including explicit clearing to undefined.
 for(const key of ['addedAt','watched','favorite','progress','lastWatched','personalRating','continueHidden','continueAdded','tracks'] as const)(merged as any)[key]=latest[key]
 if(before)for(const key of new Set([...Object.keys(before),...Object.keys(latest)]))if(JSON.stringify((latest as any)[key])!==JSON.stringify((before as any)[key]))(merged as any)[key]=(latest as any)[key]
 for(const key of physical)(merged as any)[key]=candidate[key]
 merged.catalogRoots=[...new Set([...(latest.catalogRoots||['']),root])]
 return merged
}

export function applyMetadata(item:VideoItem,info:Record<string,any>,tv:boolean){
 const tmdbId=Number(info.id)
 if(item.tmdbId!==tmdbId||item.type!==(tv?'tv':'movie')){delete item.communityTvdbId;delete item.imdbId}
 const rawImdb=info.external_ids?.imdb_id ?? info.imdb_id
 if(typeof rawImdb==='string' && /^tt\d{1,12}$/i.test(rawImdb.trim())){
  item.imdbId=rawImdb.trim().toLowerCase()
 }
 if(tv){
  const externalIds=info.external_ids
  const tvdbId=externalIds?.tvdb_id
  if((item.episodeNumber??0)<=0||(mediaFileNormalizer.normalize(item.fileName).episodeNumbers?.length??0)>1){
   delete item.communityTvdbId
  }else if(Number.isSafeInteger(tvdbId)&&tvdbId>0&&(externalIds.id==null||externalIds.id===tmdbId)){
   item.communityTvdbId=String(tvdbId)
  }
 }
 item.backdrop=info.backdrop_path?'https://api.boxplayer.cc/api/tmdb/image/w780/'+String(info.backdrop_path).replace(/^\//,''):undefined;item.duration=Number(info.runtime||info.episode_run_time?.[0]||0)*60||item.duration;item.tmdbId=Number(info.id);item.name=info.title||info.name||item.name;item.type=tv?'tv':'movie';item.metadataSource='tmdb';item.year=String(info.release_date||info.first_air_date||'').slice(0,4)||item.year;item.releaseDate=info.release_date||info.first_air_date;item.rating=typeof info.vote_average==='number'?info.vote_average:undefined;item.overview=info.overview;item.genres=(info.genres||[]).map((genre:any)=>typeof genre==='string'?genre:genre.name).filter(Boolean);item.poster=info.poster_path?'https://api.boxplayer.cc/api/tmdb/image/w500/'+String(info.poster_path).replace(/^\//,''):undefined;item.certification=tmdbCertification(info,tv);item.networks=(info.networks||[]).map((network:any)=>network.name);item.isMiniseries=info.type==='Miniseries';item.collectionId=info.belongs_to_collection?.id;item.collectionName=info.belongs_to_collection?.name;item.scrapeRetrying=false;item.originalMetadata={...(item.originalMetadata||{}),id:item.id,parentId:'',type:item.type,name:item.name,genres:item.genres,addedAt:new Date(item.addedAt),driveFiles:[],credits:info.credits,productionCountries:(info.production_countries||[]).map((country:any)=>country.name||country.iso_3166_1).filter(Boolean),logoUrl:info.logo_path?'https://api.boxplayer.cc/api/tmdb/image/w500/'+String(info.logo_path).replace(/^\//,''):item.originalMetadata?.logoUrl,expectedSeasons:tv?(info.seasons||[]).filter((season:any)=>season.season_number>0).map((season:any)=>({seasonNumber:season.season_number,episodeCount:season.episode_count||0,airDate:season.air_date})):undefined}
}
