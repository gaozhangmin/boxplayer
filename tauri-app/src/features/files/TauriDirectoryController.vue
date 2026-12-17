<script setup lang="ts">
import { retryWithFocus } from '@/lib/retryFocus'
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import {openPdfTools} from '@/features/intelligence/pdfTools'
import {openDocumentInsight,toDocumentInsightSource} from '@/features/media/electron/services/documents/insight'
import {openMediaFile,fileView} from '@/features/media/openMedia'
import MediaMetadataEditorModal from './electron/MediaMetadataEditorModal.vue'
import MediaPersonalRatingModal from './electron/MediaPersonalRatingModal.vue'
import MediaShareModal from './electron/MediaShareModal.vue'
import MediaCollectionPicker from './electron/MediaCollectionPicker.vue'
import type {MediaLibraryItem} from './electron/mediaTypes'
import {openMediaShare} from './electron/mediaShare'
import FilesFolderToolbar from './electron/FilesFolderToolbar.vue'
import SavedVideoPlaylists from './SavedVideoPlaylists.vue'
import MediaEmptyFolder from './electron/MediaEmptyFolder.vue'
import NativeFilesDialogs from './adapters/NativeFilesDialogs.vue'
import {useFilesPorts} from './adapters/filesPorts'
import MediaPanRight from './electron/MediaPanRight.vue'
import type {BrowserFile} from './electron/MediaPanRight.vue'
import { t as fileText } from './electron/i18n'
import {decodeLocal,encodeLocal,message} from './adapters/sourceServices'
import { toast } from 'vue-sonner'
import { computed, ref, watch, onUnmounted, onMounted } from 'vue'
import { useVideoCatalog,type VideoItem } from '@/features/library/catalog'
import { cachedArtwork } from '@/features/library/artworkCache'
import { useAgentStore } from '@/features/netdisk-agent/state/useAgentStore'
import { useAgentContextBridge } from '@/features/netdisk-agent/state/useAgentContextBridge'
import { normalizeUploadParent } from '@/features/netdisk-agent/tools/uploadPlanner'
import type { BrowseRoute } from '@/features/servers/workspace'
import { useFileBrowseMode } from './browseMode'
import { createDirectoryRequests, directoryConnectionKey } from './directoryRequests'
import { toggleFolderFavorite } from './folderFavorites'
import { useUploadDirectoryRefresh } from './uploadDirectoryRefresh'
import { sortedFiles } from './preferences'
import {matchesFileFilter,entryTimes,timestamp} from './fileSorting'
import { nativeCall } from '@/platform/native'
import { driver, playSource } from '@/features/sources/drivers'
import { isMountedPlaylist, supportsMountedPlaylists } from '@/features/sources/mountedPlaylist'
import type { SourceEntry } from '@/features/sources/contracts'
import { useI18n } from '@/lib/i18n'
import { useFileSourcesStore } from '@/stores/fileSources'
import { asAppError, localList, playLocal } from '@/platform/native'
import type { LocalEntry, LocalListing } from '@/platform/contracts'
import type { FileSidebarEntry } from './sidebar'
const props = defineProps<{ source?: FileSidebarEntry; toolbarTarget?: string; searchQuery?: string; searchRevision?: number; folderCatalog?: { scanFolder(sourceId:string,path:string):Promise<unknown>; removeFolder(sourceId:string,path:string):Promise<unknown> } }>()
const toolbarReady=ref(!props.toolbarTarget)
onMounted(()=>{toolbarReady.value=true})
const emit = defineEmits<{ selectSource: [id: string]; menu: [event: MouseEvent]; serverRoute:[accountId:string,route:BrowseRoute];title:[value:string];canGoBack:[value:boolean];goBack:[]; openFolder: [folder: {sourceId:string;path:string;local:boolean;favoriteId:string}] }>()
const { t } = useI18n()
const sources = useFileSourcesStore()
const catalog=useVideoCatalog()
const agentStore = useAgentStore()
const agentBridge = useAgentContextBridge()
watch(() => agentStore.directoryDirtyRevision, () => {
  const scope = agentStore.lastDirtyScope
  if (!scope || scope.sourceId !== props.source?.sourceId) return
  // A changed ancestor may be restored from navigation history after the current
  // directory refresh. Mark cached snapshots stale so Back re-reads them.
  for (const snapshot of remoteHistory.value) snapshot.stale = true
  for (const snapshot of localHistory.value) snapshot.stale = true
  if (canBrowse.value) {
    void browse(listing.value?.relativePath || '')
    void catalog.load()
  } else if (remoteAccount.value) {
    void browseRemote(remotePath.value, undefined, remoteQuery.value)
  }
})
const stagingBadgeSummary = computed(() => {
  if (!props.source?.sourceId || !agentStore.pendingStagingCount) return ''
  const status = agentStore.activePlanRun?.status
  if (!status || !['awaiting_approval', 'reconciling', 'executing'].includes(status)) return ''
  const match = agentStore.activeHandles.some(h => h.sourceId === props.source?.sourceId) ||
    agentStore.activeDetail?.session.boundContextJson?.includes(props.source.sourceId)
  if (!match) return ''
  return `${agentStore.activePlan?.title || '待审批整理'}（${agentStore.pendingStagingCount} 项）`
})
const gridView=useFileBrowseMode()
const openedBookmark=ref<string>()
const currentBookmark=computed(()=>sources.findBookmark(props.source?.favoriteId||openedBookmark.value))


const selection=ref(false), selected=ref<string[]>([]),assignment=ref<{kind:'playlists'|'series';name:string;names:string[]}>()
function selectedFolderItems(): VideoItem[] {
 const sourceId = props.source?.sourceId
 if (!sourceId) return []
 const local = canBrowse.value
 const selection = new Set(selected.value)
 const rows = local ? localEntries.value : orderedRemoteEntries.value
 return rows.flatMap(row => {
  const fileId = 'relativePath' in row ? row.relativePath : row.id
  if (!row.playable || row.isDirectory || !selection.has(fileId)) return []
  return [firstCatalogFile(fileId) ?? {
   id: JSON.stringify([sourceId, row.id]), sourceId, fileId, fileName: row.name, name: row.name,
   type: 'unmatched', local, addedAt: new Date().toISOString(), genres: [], size: row.size,
   folderPath: local ? listing.value?.relativePath || '' : remotePath.value,
   catalogRoots: [currentBookmark.value?.path || ''],
  }]
 })
}
async function selectedWatched(value:boolean){try{const items=selectedFolderItems();await catalog.update(draft=>{for(const item of items){const stored=draft.items.find(value=>value.id===item.id);if(stored){stored.watched=value;stored.progress=value?100:0}else draft.items.push({...item,watched:value,progress:value?100:0})}})}catch(cause){message.error(asAppError(cause).message)}}
async function playFolder(mode:'play'|'loop'|'shuffle'){
 const source=props.source?.sourceId;if(!source)return
 const sequence=requestSequence
 const local=canBrowse.value;let rows:Array<LocalEntry|SourceEntry>=local?[...localEntries.value]:[...orderedRemoteEntries.value]
 const seenIds=new Set(rows.map(row=>'relativePath'in row?row.relativePath:row.id))
 const controller=new AbortController()
 try{if(!local&&remoteAccount.value&&cursor.value){let next=cursor.value;const seen=new Set<string>();while(next){if(sequence!==requestSequence)return;if(seen.has(next)){message.error('来源分页重复，无法生成播放列表');return}seen.add(next);const page=await (remoteQuery.value&&driver(remoteAccount.value).search?driver(remoteAccount.value).search!(remoteAccount.value,remoteQuery.value,next,controller.signal):driver(remoteAccount.value).list(remoteAccount.value,remotePath.value,next,controller.signal));if(sequence!==requestSequence)return;for(const entry of page.entries){if(!seenIds.has(entry.id)){seenIds.add(entry.id);rows.push(entry)}}if(rows.length>10000){message.error('目录过大，请缩小播放范围');return}next=page.nextCursor||''}}}catch(cause){if(sequence===requestSequence)message.error(asAppError(cause).message);return}
 if(sequence!==requestSequence)return
 const items=rows.filter(row=>row.playable&&!row.isDirectory).map(row=>({id:JSON.stringify([source,row.id]),sourceId:source,fileId:'relativePath'in row?row.relativePath:row.id,fileName:row.name,name:row.name,type:'unmatched' as const,local,addedAt:'',genres:[],size:row.size}))
 try{await catalog.playMany(items,mode)}catch(cause){message.error(asAppError(cause).message)}
}
const filePorts=useFilesPorts((event:string,...args:unknown[])=>{if(event==='selectSource')emit('selectSource',args[0] as string)})
function currentFolderAction(action:string){if(!manageCurrentFavorite.value)return;const card=sources.cards.find(card=>card.id===(currentBookmark.value?.id||props.source?.sourceId));if(card)void filePorts.action((card.favorite||card.local?'folder:':card.server?'server:':'root:')+card.id,action)}
const downloading=ref<string>()
async function download(entry:SourceEntry){const account=remoteAccount.value;if(!account||downloading.value)return;downloading.value=entry.id;try{await nativeCall<boolean>('source_download',{accountId:account.id,fileId:entry.id,name:entry.name})}catch(cause){message.error(asAppError(cause).message)}finally{downloading.value=undefined}}
const bookmarkBusy = ref(false)
const favoritePrompt = ref<{ sourceId: string; path: string; name: string; local: boolean }>()

async function changeBookmark(sourceId: string, path: string, name: string, local: boolean) {
  if (bookmarkBusy.value) return
  if (!isBookmarked(path)) {
    favoritePrompt.value = { sourceId, path, name, local }
    return
  }
  const existing = sources.preferences.favorites.find(f => f.sourceId === sourceId && f.path === path)
  const removedName = existing?.name || name
  bookmarkBusy.value = true
  try {
    await toggleFolderFavorite(sources, props.folderCatalog || catalog, sourceId, path, removedName, local)
    toast.success(`已从收藏夹移除“${removedName}”`, {
      action: {
        label: '撤销',
        onClick: () => {
          void (async () => {
            try {
              if (!sources.preferences.favorites.some(f => f.sourceId === sourceId && f.path === path)) {
                await toggleFolderFavorite(sources, props.folderCatalog || catalog, sourceId, path, removedName, local)
              }
            } catch (restoreCause) {
              message.error(asAppError(restoreCause).message)
            }
          })()
        },
      },
    })
  } catch (cause) {
    message.error(asAppError(cause).message)
  } finally {
    bookmarkBusy.value = false
  }
}

async function saveFavorite() {
  const target = favoritePrompt.value
  const name = target?.name.trim()
  if (!target || !name || bookmarkBusy.value || target.sourceId !== props.source?.sourceId) return
  favoritePrompt.value = undefined
  bookmarkBusy.value = true
  try {
    if (!isBookmarked(target.path)) {
      await toggleFolderFavorite(sources, props.folderCatalog || catalog, target.sourceId, target.path, name, target.local)
    }
  } catch (cause) {
    message.error(asAppError(cause).message)
  } finally {
    bookmarkBusy.value = false
  }
}

function toggleFolder(path:string,name:string,local:boolean){if(props.source?.sourceId)void changeBookmark(props.source.sourceId,path,name,local)}
function isBookmarked(path:string){return sources.preferences.favorites.some(f=>f.sourceId===props.source?.sourceId&&f.path===path)}
function visibleFileRows<T extends LocalEntry|SourceEntry>(rows:T[]):T[]{
 const sourceId=props.source?.sourceId||''
 return rows.filter(row=>matchesFileFilter(row,sources.preferences.filter)).map(row=>{
  const id='relativePath'in row?row.relativePath:row.id
  const item=firstCatalogFile(id)
  const times=entryTimes(row)
  return {...row,added:timestamp(item?.addedAt)||times.added,watched:sources.preferences.watchedFiles[JSON.stringify([sourceId,id])]||timestamp(item?.lastWatched)}
 })
}
const visibleLocalRows = computed(() => {
 const query = props.searchQuery?.toLowerCase()
 return visibleFileRows((listing.value?.entries || []).filter(row => !query || row.name.toLowerCase().includes(query)))
})
const localEntries = computed(() => sortedFiles(visibleLocalRows.value, sources.preferences.sort, sources.preferences.descending))
const presentationIndex = computed(() => {
 const sourceId = props.source?.sourceId || ''
 const files = new Map<string, VideoItem>()
 const firstVersions = new Map<string, VideoItem>()
 const folders = new Map<string, VideoItem>()
 for (const item of catalog.items) {
  if (item.sourceId !== sourceId) continue
  const previous = files.get(item.fileId)
  // Existing duplicates use the first version for sorting and selection and the last for display.
  if (previous && !firstVersions.has(item.fileId)) firstVersions.set(item.fileId, previous)
  files.set(item.fileId, item)
  if (item.type === 'unmatched') continue
  const rootFolder = folders.get('')
  if (!rootFolder || (!rootFolder.poster && item.poster)) folders.set('', item)
  if (item.folderAncestors) {
   for (const ancestor of item.folderAncestors) {
    const current = folders.get(ancestor)
    if (!current || (!current.poster && item.poster)) folders.set(ancestor, item)
   }
  }
  if (item.folderPath !== undefined) {
   const current = folders.get(item.folderPath)
   if (!current || (!current.poster && item.poster)) folders.set(item.folderPath, item)
  }
 }
 return { files, firstVersions, folders }
})
function firstCatalogFile(fileId: string) {
 const { files, firstVersions } = presentationIndex.value
 return firstVersions.get(fileId) ?? files.get(fileId)
}
const browserFiles=computed<BrowserFile[]>(()=>{const sourceId=props.source?.sourceId||'';return (canBrowse.value?localEntries.value:orderedRemoteEntries.value).map(row=>{const local='relativePath'in row,id=local?row.relativePath:row.id;return {file_id:local?encodeLocal(sourceId,id):id,drive_id:local?'local':sourceId,name:row.name,isDir:row.isDirectory,category:row.playable||!local&&isMountedPlaylist(remoteAccount.value,row)?'video':'',thumbnail:'thumbnail'in row&&row.thumbnail?row.thumbnail:'electronModel'in row?row.electronModel?.thumbnail:undefined,size:row.size,sizeStr:size(row.size),timeStr:'modified'in row?modifiedDate(Number(row.modified)||0):'',path:local?encodeLocal(sourceId,id):id}})})
const rawBrowserId=(id:string)=>canBrowse.value?decodeLocal(id)[1]:id
const browserMedia = computed(() => {
 const { files, folders } = presentationIndex.value
 return new Map(browserFiles.value.flatMap(file => {
  const item = (file.isDir ? folders : files).get(rawBrowserId(file.file_id))
  return item ? [[file.file_id, item] as const] : []
 }))
})
const browserPosters = computed(() => new Map([...browserMedia.value].flatMap(([id, item]) => {
  const poster = cachedArtwork(item.poster)
  return poster ? [[id, poster] as const] : []
})))
const browserSelected=computed(()=>selected.value.map(id=>canBrowse.value?encodeLocal(props.source?.sourceId||'',id):id))
const browserFavorites=computed(()=>browserFiles.value.filter(file=>isBookmarked(rawBrowserId(file.file_id))).map(file=>file.file_id))
function selectBrowserFiles(ids:string[]){selected.value=ids.map(rawBrowserId)}
async function openBrowserFile(file:BrowserFile){const id=rawBrowserId(file.file_id);if(canBrowse.value){const row=localEntries.value.find(row=>row.relativePath===id);if(row)await open(row)}else{const row=orderedRemoteEntries.value.find(row=>row.id===id);if(row)await openRemote(row)}}
async function browserAction(action:string,file:BrowserFile){const id=rawBrowserId(file.file_id);selected.value=[id];if(action==='document-ai'||action==='pdf-tools'){const sourceId=props.source?.sourceId||'';const convert=(row:BrowserFile)=>toDocumentInsightSource({...row,file_id:rawBrowserId(row.file_id),drive_id:sourceId,user_id:sourceId},sourceId);const source=convert(file);if(source&&action==='pdf-tools'){openPdfTools(source);return}if(source)openDocumentInsight({sources:[source],availableSources:browserFiles.value.map(convert).filter((row):row is NonNullable<typeof row>=>!!row),scopeName:folderTitle.value});return}if(action==='select'){selection.value=true;return}if(action==='watched'){await selectedWatched(!browserMedia.value.get(file.file_id)?.watched);return}if(action==='playlist'||action==='series'){assignment.value={kind:action==='playlist'?'playlists':'series',name:'',names:[]};return}if(action==='favorite'){toggleFolder(id,file.name,canBrowse.value);return}if(action==='download'){const row=orderedRemoteEntries.value.find(row=>row.id===id);if(row)await download(row);return}if(['play','loop','shuffle'].includes(action)){if(file.isDir){selection.value=false;await openBrowserFile(file);if(!error.value)await playFolder(action as 'play'|'loop'|'shuffle');return}try{const item=await ensureBrowserMedia(file);await catalog.playMany([item],action as 'play'|'loop'|'shuffle')}catch(cause){message.error(asAppError(cause).message)}return}if(action==='continue'){const item=browserMedia.value.get(file.file_id);if(item)await catalog.update(draft=>{const target=draft.items.find(row=>row.id===item.id);if(target){const included=!target.continueHidden&&(target.continueAdded||Number(target.progress)>0);target.continueHidden=!!included;target.continueAdded=!included}});return}const item=await ensureBrowserMedia(file);if(action==='rating')window.dispatchEvent(new CustomEvent('boxplayer:personal-rating',{detail:{...item,type:item.type==='tv'?'tv':'movie'}}));else if(action==='metadata')editingMetadata.value={id:item.id,parentId:'',name:item.name,type:item.type,genres:item.genres,year:item.year,rating:item.rating,overview:item.overview,certification:item.certification,tmdbId:item.tmdbId,posterUrl:item.poster,backdropUrl:item.backdrop,seasons:[],driveFiles:[],addedAt:new Date(item.addedAt)};else if(action==='share')openMediaShare({id:item.id,title:item.name,year:item.year,overview:item.overview,files:[{id:item.fileId,name:item.fileName,userId:item.sourceId,driveId:item.local?'local':item.sourceId,driveServerId:item.sourceId} as never]})}
async function openCatalogMedia(item: VideoItem) {
  try { await catalog.play(item) } catch (cause) { message.error(asAppError(cause).message) }
}
const editingMetadata=ref<MediaLibraryItem>()
const metadataTarget=computed<MediaLibraryItem>(()=>editingMetadata.value||{id:'',parentId:'',name:'',type:'unmatched',genres:[],driveFiles:[],addedAt:new Date(0)})
async function ensureBrowserMedia(file:BrowserFile){const existing=browserMedia.value.get(file.file_id);if(existing)return existing;const item:VideoItem={id:JSON.stringify([props.source?.sourceId,rawBrowserId(file.file_id)]),sourceId:props.source?.sourceId||'',fileId:rawBrowserId(file.file_id),name:file.name,fileName:file.name,type:'unmatched',local:canBrowse.value,addedAt:new Date().toISOString(),genres:[],size:file.size,folderPath:canBrowse.value?listing.value?.relativePath:remotePath.value};await catalog.update(draft=>{if(!draft.items.some(row=>row.id===item.id))draft.items.push(item)});return item}
async function saveMetadata(value:MediaLibraryItem){await catalog.patch(value.id,{name:value.name,type:value.type,year:value.year,rating:value.rating,certification:value.certification,overview:value.overview,poster:value.posterUrl,backdrop:value.backdropUrl,genres:value.genres||[],tmdbId:value.tmdbId,metadataSource:'manual'});editingMetadata.value=undefined}
const collectionName=ref(''),collectionEditing=ref<string|null>(null)
const collectionRows=computed(()=>assignment.value?Object.entries(catalog.data[assignment.value.kind]).map(([name,ids])=>({id:name,title:name,count:ids.length,selected:assignment.value!.names.includes(name)})):[])
async function toggleCollection(name:string){const value=assignment.value;if(!value)return;value.names=value.names.includes(name)?value.names.filter(entry=>entry!==name):[...value.names,name];await saveAssignmentSelection(false)}
async function saveAssignmentSelection(close:boolean){const target=assignment.value;if(!target)return;const items=selectedFolderItems();await catalog.update(draft=>{for(const item of items)if(!draft.items.some(row=>row.id===item.id))draft.items.push(item);for(const [name,ids] of Object.entries(draft[target.kind]))draft[target.kind][name]=target.names.includes(name)?[...new Set([...ids,...items.map(item=>item.id)])]:ids.filter(id=>!items.some(item=>item.id===id))});if(close)assignment.value=undefined}
async function createCollection(){const target=assignment.value,name=collectionName.value.trim();if(!target||!name)return;await catalog.update(draft=>{draft[target.kind][name]||=[]});collectionName.value='';collectionEditing.value=null}
const visibleRemoteRows = computed(() => visibleFileRows(remoteEntries.value))
const orderedRemoteEntries = computed(() => sortedFiles(visibleRemoteRows.value, sources.preferences.sort, sources.preferences.descending))

function closeDetail(){}
onUnmounted(()=>{requestSequence++;directoryRequests.cancel()})
const remoteEntries=ref<SourceEntry[]>([])
const remotePath=ref(''),remoteTitle=ref('')
const remoteHistory=ref<{path:string;query:string;title:string;entries:SourceEntry[];cursor?:string;stale?:boolean}[]>([])
const localHistory=ref<{listing:LocalListing;stale?:boolean}[]>([])
const remoteQuery=ref('')
const cursor=ref<string>()
const directoryPage = ref<{ error?: string }>()
const showDirectoryPager = computed(() => !canBrowse.value && !!cursor.value)
function loadNextDirectoryPage() {
 if (showDirectoryPager.value && !loading.value && cursor.value) {
  void browseRemote(remotePath.value, cursor.value, remoteQuery.value)
 }
}
const retryDirectory=ref<()=>Promise<void>>()
watch(()=>props.source?.sourceId,id=>{if(currentBookmark.value&&currentBookmark.value.sourceId!==id)openedBookmark.value=undefined})
const remoteAccount=computed(()=>sources.accounts.find(a=>a.id===props.source?.sourceId))
const directoryRequests = createDirectoryRequests()
useUploadDirectoryRefresh(
 () => remoteAccount.value ? {sourceId:remoteAccount.value.id,parentId:normalizeUploadParent(remoteAccount.value.providerId,remotePath.value)} : undefined,
 () => browseRemote(remotePath.value,undefined,remoteQuery.value),
 message => {if(!error.value)error.value=message},
)

async function browseRemote(path='',next?:string,query='',title?:string,enterFolder=false){
 const account=remoteAccount.value;if(!account)return
 retryDirectory.value=undefined
 directoryPage.value = next ? {} : undefined
 const sequence=++requestSequence, signal=directoryRequests.start();loading.value=true;error.value=''
 try {
  const protocol = driver(account)
  if (query && !protocol.search) throw new Error('此来源不支持搜索')
  const result = await (query ? protocol.search!(account, query, next, signal) : protocol.list(account, path, next, signal))
  if (sequence !== requestSequence) return
  if (next && result.nextCursor && result.nextCursor === next) throw new Error('来源分页游标未推进，请重试')
  if (enterFolder) remoteHistory.value.push({ path: remotePath.value, query: remoteQuery.value, title: remoteTitle.value, entries: remoteEntries.value, cursor: cursor.value })
  if (next) {
   const seen = new Set(remoteEntries.value.map(entry => entry.id))
   remoteEntries.value = [...remoteEntries.value, ...result.entries.filter(entry => !seen.has(entry.id))]
  } else {
   remoteEntries.value = result.entries
  }
  cursor.value = result.nextCursor
  remotePath.value = path
  remoteQuery.value = query
  if (!next) remoteTitle.value = title || (!path ? props.source?.title || '' : remoteTitle.value)
  directoryPage.value = undefined
 } catch (cause) {
  if (sequence !== requestSequence) return
  const failure = asAppError(cause).message
  if (next) directoryPage.value = { error: failure }
  else {
   retryDirectory.value = () => browseRemote(path, next, query, title, enterFolder)
   error.value = failure
  }
 } finally {
  directoryRequests.finish(signal)
  if (sequence === requestSequence) loading.value = false
 }
}
function remoteBack() {
 const previous = remoteHistory.value.pop()
 if (!previous) return false
 requestSequence++
 directoryRequests.cancel()
 retryDirectory.value = undefined
 directoryPage.value = undefined
 loading.value = false
 error.value = ''
 remotePath.value = previous.path
 remoteQuery.value = previous.query
 remoteTitle.value = previous.title
 if (previous.stale) {
  remoteEntries.value = []
  cursor.value = undefined
  void browseRemote(previous.path,undefined,previous.query,previous.title)
 } else {
  remoteEntries.value = previous.entries
  cursor.value = previous.cursor
 }
 return true
}
let remotePlaybackRevision = 0
async function openRemote(entry: SourceEntry) {
  const playback = ++remotePlaybackRevision
  if (selection.value) {
    selected.value = selected.value.includes(entry.id) ? selected.value.filter(id => id !== entry.id) : [...selected.value, entry.id]
    return
  }
  if (entry.isDirectory) { await browseRemote(entry.id, undefined, '', entry.name, true); return }
  const account = remoteAccount.value
  if (!account) return
  const navigation = requestSequence
  const current = () => navigation === requestSequence && playback === remotePlaybackRevision && remoteAccount.value?.id === account.id
  try {
    if (!isMountedPlaylist(account, entry) && !entry.playable && await openMediaFile({sourceId: account.id, fileId: entry.id, name: entry.name, size: entry.size, parentId: remotePath.value})) return
    if (current()) await playSource(account, entry, remoteEntries.value, current)
  } catch (cause) { if (current()) error.value = asAppError(cause).message }
}
const listing = ref<LocalListing>()
const directoryElement = ref<HTMLElement>()
watch([() => props.source?.id, () => props.source?.sourceId, () => listing.value?.relativePath, remotePath], () => {
  favoritePrompt.value = undefined
 const container = directoryElement.value
 if (container) container.scrollTop = 0
}, { flush: 'post' })
const manageCurrentFavorite = computed(() => {
 const bookmark = currentBookmark.value
 return !!bookmark && (canBrowse.value ? listing.value?.relativePath === bookmark.path
   : remotePath.value === bookmark.path && !remoteQuery.value)
})
const folderTitle=computed(()=>{const root=currentBookmark.value?.path||'',path=listing.value?.relativePath||'';return !props.source?t('files'):canBrowse.value?(path&&path!==root?path.split(/[\\/]/).at(-1)||props.source.title:props.source.title):remoteTitle.value||props.source.title})
const error = ref('')
const loading = ref(false)
let requestSequence = 0
const canBrowse = computed(() => props.source?.kind === 'localFolder' || !!currentBookmark.value?.local)
watch(folderTitle,value=>emit('title',value),{immediate:true})
watch(()=>canBrowse.value?!!listing.value?.relativePath&&listing.value.relativePath!==(currentBookmark.value?.path||''):remoteHistory.value.length>0,value=>emit('canGoBack',value),{immediate:true})
function goBack() {
 if (canBrowse.value && listing.value?.relativePath && listing.value.relativePath !== (currentBookmark.value?.path || '')) {
  const previous = localHistory.value.pop()
  if (previous) {
   requestSequence++
   loading.value = false
   error.value = ''
   if (previous.stale) { listing.value = undefined; void browse(previous.listing.relativePath || '') }
   else listing.value = previous.listing
  } else void browse(listing.value.parentPath || '')
  return true
 }
 if (remoteBack()) return true
 requestSequence++
 directoryRequests.cancel()
 retryDirectory.value = undefined
 directoryPage.value = undefined
 loading.value = false
 emit('goBack')
 return false
}
async function revealTransferLocation(value:{fileId:string;parentId:string;isDirectory:boolean;name:string;providerId:string}){
 const normalize=(id:string)=>{if(value.providerId!=='189'||id.startsWith('{'))return id;if(id.startsWith('cloud189_family:')){const parts=id.split(':');return JSON.stringify({fileId:decodeURIComponent(parts[2]||''),familyId:decodeURIComponent(parts[1]||'')})}return JSON.stringify({fileId:id||'-11'})}
 await browseRemote(normalize(value.isDirectory?value.fileId:value.parentId),undefined,'',value.isDirectory?value.name:undefined)
 if(!value.isDirectory){selection.value=true;selected.value=[normalize(value.fileId)]}
}
defineExpose({goBack,revealTransferLocation})
async function browse(path = '', enterFolder = false) {
  if (!props.source?.sourceId || !canBrowse.value) return
  const sequence = ++requestSequence
  directoryRequests.cancel()
  retryDirectory.value=undefined
  loading.value = true; error.value = ''
  try { const result = await localList(props.source.sourceId, path); if (sequence === requestSequence) { if (enterFolder && listing.value) localHistory.value.push({listing:listing.value}); listing.value = result } }
  catch (e) { if (sequence === requestSequence) {retryDirectory.value=()=>browse(path,enterFolder);error.value = asAppError(e).message} }
  finally { if (sequence === requestSequence) loading.value = false }
}
watch([() => props.source?.id, () => props.source?.sourceId, () => props.searchQuery, () => props.searchRevision,
 () => currentBookmark.value?.id, () => directoryConnectionKey(remoteAccount.value)], (_, previous) => {
 closeDetail()
 requestSequence++
 directoryRequests.cancel()
 retryDirectory.value = undefined
 directoryPage.value = undefined
 loading.value = false
 listing.value = undefined
 error.value = ''
 remoteEntries.value = []
 remoteHistory.value = []
 localHistory.value = []
 remotePath.value = ''
 remoteTitle.value = ''
 remoteQuery.value = ''
 cursor.value = undefined
 if (previous?.[1] !== props.source?.sourceId || previous?.[5] !== directoryConnectionKey(remoteAccount.value)) {
  selected.value = []
  selection.value = false
  assignment.value = undefined
 }
 if (canBrowse.value) void browse(currentBookmark.value?.path || '')
 else if (remoteAccount.value) void browseRemote(currentBookmark.value?.path || '', undefined, props.searchQuery || '')
}, { immediate: true })
async function open(entry: LocalEntry) {if(selection.value){selected.value=selected.value.includes(entry.relativePath)?selected.value.filter(id=>id!==entry.relativePath):[...selected.value,entry.relativePath];return}
  if (entry.isDirectory) { await browse(entry.relativePath, true); return }
  if (!props.source?.sourceId) return
  try{if(!entry.playable&&await openMediaFile({sourceId:props.source.sourceId,fileId:entry.relativePath,name:entry.name,size:entry.size}))return}catch(e){error.value=asAppError(e).message;return}
  if(!entry.playable)return
  try { await playLocal(props.source.sourceId, entry.relativePath) } catch (e) { message.error(asAppError(e).message) }
}
function modifiedDate(value:number){if(!value)return '';return new Date(value<1e12?value*1000:value).toLocaleDateString()}
function size(bytes: number) { return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB` }
watch(
  [
    () => props.source?.sourceId,
    () => props.source?.title,
    () => remoteAccount.value?.providerId,
    () => canBrowse.value,
    () => listing.value?.relativePath,
    () => remotePath.value,
    () => folderTitle.value,
    () => selected.value,
  ],
  () => {
    const sourceId = props.source?.sourceId
    if (!sourceId) return
    const local = canBrowse.value
    const folderId = local ? (listing.value?.relativePath || '') : (remotePath.value || '')
    const rows = local ? localEntries.value : orderedRemoteEntries.value
    const selectedSet = new Set(selected.value)
    const selectedItems = rows
      .filter(row => selectedSet.has('relativePath' in row ? row.relativePath : row.id))
      .map(row => ({
        fileId: 'relativePath' in row ? row.relativePath : row.id,
        name: row.name,
        isDir: row.isDirectory,
        sizeBytes: row.size,
      }))
    agentBridge.publishContext({
      kind: 'files_dir',
      sourceId,
      providerId: local ? 'local' : (remoteAccount.value?.providerId || null),
      sourceName: props.source?.title || remoteAccount.value?.name || sourceId,
      local,
      folderId,
      folderName: folderTitle.value || props.source?.title || sourceId,
      selectedItems,
      updatedAt: new Date().toISOString(),
    })
  },
  { immediate: true, deep: true },
)
function onDirectoryKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (favoritePrompt.value) {
      favoritePrompt.value = undefined
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (selection.value) {
      if (selected.value.length > 0) {
        selected.value = []
      } else {
        selection.value = false
      }
      event.preventDefault()
      event.stopPropagation()
      return
    }
  }
}
</script>
<template>
  <section ref="directoryElement" tabindex="-1" class="files-browser" :aria-label="t('files')" @keydown="onDirectoryKeydown">
    <Teleport v-if="toolbarReady" :to="toolbarTarget||'body'" :disabled="!toolbarTarget"><FilesFolderToolbar :mode="gridView?'grid':'list'" :descending="sources.preferences.descending" :sort="sources.preferences.sort" :filter="sources.preferences.filter" @sort="sources.preferences.sort=$event" @filter="sources.preferences.filter=$event;selected=[]" :selection="selection" :manage-favorite="manageCurrentFavorite" @mode="gridView=$event==='grid'" @direction="sources.preferences.descending=!sources.preferences.descending" @selection="selection=!selection;selected=[]" @play="playFolder" @remove="currentFolderAction('removeFavoriteFolder')" @rename="currentFolderAction('renameCollection')"/><SavedVideoPlaylists v-if="canBrowse && source?.sourceId" :source="{localSourceId:source.sourceId}" :rows="localEntries" :folder="listing?.relativePath" /><SavedVideoPlaylists v-else-if="supportsMountedPlaylists(remoteAccount)" :source="remoteAccount" :rows="orderedRemoteEntries" :folder="remotePath" /></Teleport>
    <div v-if="stagingBadgeSummary" class="na-dir-staging-banner" data-testid="dir-staging-banner">
      <span>网盘助手 Staging Diff：{{ stagingBadgeSummary }}</span>
      <button type="button" @click="agentStore.drawerOpen = true">查看审批 / 执行</button>
    </div>
    <div v-if="selection" class="poster-selection-bar"><span>已选择 {{selected.length}} 项</span><button @click="selection=false;selected=[]">取消</button></div>
    <div v-if="error" class="browser-error" role="alert"><strong>无法显示文件</strong><span>{{error}}</span><button v-if="retryDirectory" data-glass-control="off" type="button" @click="retryWithFocus($event, directoryElement, retryDirectory, '.local-file-card[tabindex]')">{{t('retry')}}</button></div>
    <ContentLoading v-else-if="loading && !directoryPage" class="files-loading" :label="t('loadingFiles')" />
    <MediaEmptyFolder v-else-if="!error&&!browserFiles.length&&!showDirectoryPager"/><MediaPanRight v-else-if="browserFiles.length" :files="browserFiles" :media="browserMedia" :posters="browserPosters" :selected="browserSelected" :favorite-ids="browserFavorites" :favorite-browse="!!currentBookmark||canBrowse" :browse-mode="gridView?'grid':'list'" :browse-selection="selection" :descending="sources.preferences.descending" @enter-folder="openBrowserFile" @open-file="openBrowserFile" @open-media="openCatalogMedia" @select="selectBrowserFiles" @file-action="browserAction"/>
    <div v-if="showDirectoryPager && !error && (!loading || directoryPage)" class="directory-pagination" :aria-busy="loading">
      <span v-if="directoryPage?.error" role="alert">{{ directoryPage.error }}</span>
      <button type="button" :aria-disabled="loading" @click="loadNextDirectoryPage">
        {{ loading ? t('loadingFiles') : directoryPage?.error ? t('retry') : fileText('mediaServer.speedMore') }}
      </button>
    </div>
    <a-modal
      :visible="!!favoritePrompt"
      title="添加到收藏夹"
      ok-text="保存"
      cancel-text="取消"
      :width="400"
      :ok-button-props="{ disabled: !favoritePrompt?.name.trim() }"
      @ok="saveFavorite"
      @cancel="favoritePrompt = undefined"
    >
      <a-form-item v-if="favoritePrompt" label="名称">
        <a-input v-model="favoritePrompt.name" aria-label="名称" autofocus @press-enter="saveFavorite" />
      </a-form-item>
    </a-modal>
    <NativeFilesDialogs :ports="filePorts"/><MediaCollectionPicker :visible="!!assignment" :heading="assignment?.kind==='series'?'系列':'播放列表'" item-title="添加到集合" :rows="collectionRows" :editing="collectionEditing" v-model:name="collectionName" :renamable="false" :removable="false" @toggle="toggleCollection" @create="collectionEditing='new'" @cancel-name="collectionEditing=null" @confirm-name="createCollection" @done="saveAssignmentSelection(true)" @close="assignment=undefined"/><MediaMetadataEditorModal :visible="!!editingMetadata" :item="metadataTarget" @close="editingMetadata=undefined" @save="saveMetadata"/><MediaPersonalRatingModal/><MediaShareModal/>  </section>
</template>

<style scoped>.files-browser{display:flex;flex:1;flex-direction:column;min-height:0;height:100%;overflow-y:auto;overflow-x:hidden;padding:0}.browser-error{flex:1;min-height:220px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:32px;text-align:center;color:var(--muted-text);overflow-wrap:anywhere}.browser-error strong{font-size:15px;color:var(--foreground)}.browser-error button{border:0;border-radius:6px;padding:8px 18px;background:var(--secondary);color:var(--primary);cursor:pointer}.poster-selection-bar{display:flex;justify-content:space-between;padding:10px 20px;font-size:13px}.na-dir-staging-banner{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 16px;font-size:12px;background:color-mix(in srgb,var(--primary) 12%,var(--background));border-bottom:1px solid color-mix(in srgb,var(--primary) 30%,var(--border))}.na-dir-staging-banner button{border:1px solid var(--primary);background:transparent;color:var(--primary);border-radius:6px;padding:2px 9px;font-size:11px;font-weight:600;cursor:pointer}
.directory-pagination{display:grid;justify-items:center;gap:8px;flex:none;padding:12px 16px;overflow-anchor:none;color:var(--muted-text);overflow-wrap:anywhere}
.directory-pagination button{border:0;border-radius:6px;padding:8px 18px;background:var(--secondary);color:var(--primary);cursor:pointer}
.directory-pagination button[aria-disabled="true"]{cursor:wait}
.files-loading{display:grid;place-items:center;flex:1;min-height:240px;color:var(--primary)}
</style>
