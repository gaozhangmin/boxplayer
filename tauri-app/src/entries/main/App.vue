<script setup lang="ts">
import AgentWorkspace from '@/features/netdisk-agent/components/AgentWorkspace.vue'
import FileAgentDrawer from '@/features/netdisk-agent/components/FileAgentDrawer.vue'
import { useAgentStore } from '@/features/netdisk-agent/state/useAgentStore'
import { startBackgroundIndex } from '@/features/netdisk-agent/state/backgroundIndex'
import {startLandingScan} from '@/features/acquisition/startLandingScan'
import {toggleFolderFavorite} from '@/features/files/folderFavorites'
import GlobalSearchWorkspace from '@/features/intelligence/GlobalSearchWorkspace.vue'
import DocumentAIHost from '@/features/intelligence/DocumentAIHost.vue'
import PdfToolsHost from '@/features/intelligence/PdfToolsHost.vue'
import IntelligenceDriveDialogHost from '@/features/files/drive/IntelligenceDriveDialogHost.vue'
import type {GlobalSearchResult} from '@/features/media/electron/utils/globalSearch'
import {defineAsyncComponent,h} from 'vue'
const MediaWorkspace=defineAsyncComponent({
 loader:()=>import('@/features/media/MediaWorkspace.vue').then(module=>module.default),
 errorComponent:{
  props:['error'],
  setup(props:{error?:unknown}){
   return ()=>h('div',{class:'error-banner',role:'alert'},`页面加载失败：${props.error instanceof Error?props.error.message:String(props.error||'未知错误')}`)
  }
 }
})
import { computed, onMounted, onUnmounted, ref, watch, nextTick } from 'vue'
import {createNativeTransferExecutor} from '@/features/files/drive/nativeTransfers'
import {registerTransferEntryExecutor} from '@/features/files/drive/transferEntry'
import {recoverLocalOperations} from '@/features/files/localRecovery'
import {recoverRemoteOperationsWithPrompt as recoverRemoteOperations} from '@/features/files/remoteRecoveryPrompt'
import {createScanScheduler,scanTargets} from '@/features/library/scanScheduler'
import { listen } from '@tauri-apps/api/event'
import FilesHeader from '@/features/files/electron/FilesHeader.vue'
import ElectronModal from '@/components/dialog/ElectronModal.vue'
import { ArrowDownUp, Film, Folder, Heart, Home, Library, Link, PanelLeftClose, PanelLeftOpen, Play, Search, Settings, Sparkles, ChevronLeft, ChevronRight, ArrowUpRight, Music2, Clock3, Tv, CircleUserRound } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import BoxPlayerPro from '@/features/sources/BoxPlayerPro.vue'
import BoxPlayerAccount from '@/features/sources/BoxPlayerAccount.vue'
import { useMembershipStore } from '@/stores/membership'
import { createAutoSigner } from '@/features/sources/autoSign'
import {useVideoCatalog} from '@/features/library/catalog'
import {createQueueSubtitleLookup, type QueueSubtitleRequest} from '@/features/player/catalogQueue'
import { listenForMediaRefresh } from '@/features/player/mediaRefresh'
import type {SubtitleCandidate} from '@/features/player/subtitleCandidates'
import ServerWorkspace from '@/features/servers/ServerWorkspace.vue'
import type {BrowseRoute} from '@/features/servers/workspace'
import {parseMediaDeepLink, resolveMediaDeepLink} from '@/features/servers/mediaDeepLink'
import type {OpenRequest} from '@/platform/contracts'
import LibraryWorkspace from '@/features/library/LibraryWorkspace.vue'
import {libraryTitle} from '@/features/library/navigation'
import { createServerReporter } from '@/features/sources/reporting'
import AppFrame from '@/components/AppFrame.vue'
import WindowBar from '@/components/WindowBar.vue'
import LibraryHeader from '@/features/library/electron/LibraryHeader.vue'
import { Button } from '@/components/ui/button'
import { useSettingsStore } from '@/stores/settings'
import { useFileSourcesStore } from '@/stores/fileSources'
import MainSidebarNav from '@/features/files/MainSidebarNav.vue'
import { resourceModulePrefs, onResourceModulePrefsChanged } from '@/features/files/resourceModulePreferences'
import {cloudDriveEntries,preferredCloudEntry,cloudRoute,lastCloudAccountKey} from '@/features/files/cloudNavigation'
import FileBrowser from '@/features/files/FileBrowser.vue'
import { buildFileSidebarEntries, type FileSidebarEntry } from '@/features/files/sidebar'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { t as tScan, useLocale as useScanLocale } from '@/features/files/electron/i18n'
import { asAppError, isNative, openFile, openWebsite, openWindow, showContextMenu, playFile, nativeCall } from '@/platform/native'
import SavedVideoPlaylists from '@/features/files/SavedVideoPlaylists.vue'
function openTransfers(){void run(()=>openWindow('sources','transfers'))}
const settings = useSettingsStore()
const { t } = useI18n()
const showVideoUrl = ref(false)
const videoUrl = ref('')
const openingVideoUrl = ref(false)
const videoUrlError = ref('')
const playUrlLabel = computed(() => settings.value.language === 'en' ? 'Play URL' : '播放网址')

async function openVideoUrl() {
  if (openingVideoUrl.value || !videoUrl.value.trim()) return
  videoUrlError.value = ''
  openingVideoUrl.value = true
  try {
    await nativeCall('player_open_video_url', { address: videoUrl.value.trim() })
    videoUrl.value = ''
    showVideoUrl.value = false
  } catch (cause) {
    videoUrlError.value = asAppError(cause).message
  } finally {
    openingVideoUrl.value = false
  }
}
type Selection = { key: MessageKey | 'assistant'; source?: FileSidebarEntry; route?:string;serverRoute?:BrowseRoute }
const agentStore = useAgentStore()
const libraryPageTitle=ref(''),serverPageTitle=ref(''),filePageTitle=ref('')
const fileWorkspace=ref<InstanceType<typeof FileBrowser>>(),fileCanBack=ref(false)
const fileNavigationRevision = ref(0)
const serverWorkspace=ref<InstanceType<typeof ServerWorkspace>>(),serverCanBack=ref(false)
const serverNavigationRevision = ref(0)
const libraryDetail=ref(false),serverDetailActive=ref(false)
const showBoxPlayerAccount=ref(false)
const showPro = ref(false)
const sidebarSearchInput = ref<HTMLInputElement>()
const proTrigger = ref<HTMLButtonElement>()
async function closePro() {
  showPro.value = false
  await nextTick()
  proTrigger.value?.focus()
}
function openProAccount() {
  showPro.value = false
  showBoxPlayerAccount.value = true
}
async function openSidebarSearch() {
  if (!collapsed.value) {
    sidebarSearchInput.value?.focus()
    sidebarSearchInput.value?.select()
    return
  }
  if (settings.preview || !settings.ready || settings.saving) {
    search()
    return
  }
  await toggleSidebar()
  await nextTick()
  sidebarSearchInput.value?.focus()
  sidebarSearchInput.value?.select()
}
const membership=useMembershipStore()
let membershipRefreshing=false
async function refreshMembership(){if(!isNative()||membershipRefreshing)return;membershipRefreshing=true;try{await fileSources.refresh();await membership.refresh({maxAgeMs:30_000})}finally{membershipRefreshing=false}}
function onMembershipFocus(){void refreshMembership().catch(()=>{});if(recoveryReady)void scanScheduler.tick()}
watch(()=>membership.selectedId,()=>{if(isNative())void membership.refresh()})
const searchText=ref(''), serverSearch=ref(''), searchRevision=ref(0)
const selected = ref<Selection>({ key: 'home' })
const startupHomeReady = ref(!isNative())
let startupSplashTimer: ReturnType<typeof setTimeout> | undefined
function markStartupHomeReady() {
  if (startupHomeReady.value) return
  startupHomeReady.value = true
  if (startupSplashTimer) {
    clearTimeout(startupSplashTimer)
    startupSplashTimer = undefined
  }
}
watch(() => selected.value.key, (key) => {
  if (key !== 'home') markStartupHomeReady()
})
const contentBody = ref<HTMLElement>()
function resetContentScroll() { if (contentBody.value) contentBody.value.scrollTop = 0 }
watch(() => [selected.value.key, selected.value.source?.id, selected.value.route, selected.value.serverRoute], resetContentScroll, { flush: 'post' })
const mediaPayload=ref<any>(),mediaVisited=ref({music:false,books:false})
const mediaRoute=computed(()=>selected.value.key==='home'&&['music','books'].includes(selected.value.route||'')?selected.value.route:'')
const hasWindowsControls = isNative() && /^win/i.test(navigator.platform)
watch(mediaRoute,route=>{if(route)mediaVisited.value[route as 'music'|'books']=true},{immediate:true})
function showMedia(payload:any){mediaPayload.value=payload;selectCatalog(payload?.view==='bookLibrary'?'books':'music','home')}
function selectSidebarCatalog(route: string, origin?: 'home' | 'library') {
  if (route === 'music' && origin === 'home') mediaPayload.value = { view: 'musicLibrary' }
  selectCatalog(route, origin)
}
let mediaUnlisten:(()=>void)|undefined
const history = ref<Selection[]>([])
const fileSources = useFileSourcesStore()
const videoCatalog=useVideoCatalog()
const scanLocale = useScanLocale()
const globalScanSourceLabel = computed(() => {
  const id = videoCatalog.scanSource
  if (!id) return ''
  return fileSources.accounts.find(source => source.id === id)?.name
    || fileSources.snapshot.localFolders.find(source => source.id === id)?.name
    || ''
})
const globalScanProcessedLabel = computed(() => {
  const { music, book } = videoCatalog.scanMediaCounts
  if (!music && !book) {
    return scanLocale.value === 'zh-CN'
      ? `已处理 ${videoCatalog.scanCount} 个视频`
      : `${videoCatalog.scanCount} videos processed`
  }
  return scanLocale.value === 'zh-CN'
    ? `已发现 ${videoCatalog.scanCount} 个视频、${music} 首歌曲、${book} 本书`
    : `${videoCatalog.scanCount} videos, ${music} tracks, ${book} books found`
})
const autoSigner=createAutoSigner(message=>toast.info(message,{duration:3000}))
let previousAutoSign:boolean|undefined
watch(()=>[settings.ready,settings.value.autoSign,fileSources.accounts.map(a=>a.id).join(',')] as const,([ready,enabled])=>{
  if(!isNative()||!ready)return
  const interactive=previousAutoSign===false&&!!enabled
  previousAutoSign=!!enabled
  void autoSigner(fileSources.accounts,!!enabled,{interactive})
})
const fileEntries = computed(() => buildFileSidebarEntries(fileSources.snapshot, t('directURL')))
watch(fileEntries, entries => {
  const current = selected.value.source
  if (!current) return
  const replacement = entries.find(entry => entry.id === current.id)
  if (replacement) selected.value = { ...selected.value, source: replacement }
  else {
    selected.value = { key: 'files' }
    history.value = history.value.filter(item => !item.source || entries.some(entry => entry.id === item.source?.id))
  }
})
const selectedServer = computed(()=>fileSources.accounts.find(account=>account.id===selected.value.source?.sourceId&&['jellyfin','emby','plex'].includes(account.providerId)))
watch(()=>selected.value.source?.sourceId,()=>{if(selected.value.key==='search')return;if(searchTimer)clearTimeout(searchTimer);searchText.value='';serverSearch.value=''})
let searchTimer:ReturnType<typeof setTimeout>|undefined
function scheduleSearch(){if(searchTimer)clearTimeout(searchTimer);searchTimer=setTimeout(()=>search(),250)}
function search(){if(searchTimer)clearTimeout(searchTimer);if(selectedServer.value){serverSearch.value=searchText.value.trim();searchRevision.value++}else navigate({key:'search'})}
const selectionTitle = computed(() => (selected.value.key==='assistant'||selected.value.route?.startsWith('acquisition:'))?'网盘助手':selected.value.key==='search'?t('searchShort'): (selectedServer.value&&serverPageTitle.value?serverPageTitle.value:selected.value.key==='files'&&selected.value.source&&filePageTitle.value?filePageTitle.value:selected.value.source?.title) ?? (selected.value.key!=='files'?(libraryPageTitle.value||libraryTitle(selected.value.route||selected.value.key)):t(selected.value.key as MessageKey)))
const collapsed = computed(() => settings.value.sidebarCollapsed)
function navigate(next: Selection) {
  if (selected.value.key === next.key && selected.value.source?.id === next.source?.id&&selected.value.route===next.route&&JSON.stringify(selected.value.serverRoute)===JSON.stringify(next.serverRoute)) return
  history.value.push(selected.value)
  selected.value = next
}
function select(key: MessageKey) { libraryPageTitle.value='';if(key==='files'){filePageTitle.value='';fileCanBack.value=false;}navigate({ key }) }
function selectAssistant() { libraryPageTitle.value=''; navigate({ key: 'assistant' }) }
watch(() => agentStore.openWorkspaceSignal.seq, seq => { if (seq > 0) selectAssistant() })
function selectCatalog(route:string,origin?:'home'|'library'){libraryPageTitle.value='';if(route.startsWith('acquisition:')){agentStore.workspaceRightTab='acquisition';navigate({key:'assistant',route});return}if(route==='music'){mediaPayload.value={view:'musicLibrary'};navigate({key:'home',route:'music'});return}navigate({key:origin||(route==='home'?'home':route==='favorites'?'favorites':'library'),route})}
const cloudEntries=computed(()=>cloudDriveEntries(fileEntries.value,fileSources.accounts))
watch(cloudEntries,entries=>{
  if(selected.value.route!==cloudRoute||selected.value.source)return
  const source=preferredCloudEntry(entries,localStorage.getItem(lastCloudAccountKey))
  if(source)selected.value={key:'files',route:cloudRoute,source}
})
function openCloud(id?:string) {
  const source=preferredCloudEntry(cloudEntries.value,id||localStorage.getItem(lastCloudAccountKey))
  if(!source){
    if(id){selectSourceId(id);return}
    filePageTitle.value='';fileCanBack.value=false
    navigate({key:'files',route:cloudRoute})
    return
  }
  if(source?.sourceId)localStorage.setItem(lastCloudAccountKey,source.sourceId)
  filePageTitle.value='';fileCanBack.value=false
  navigate({key:'files',route:cloudRoute,source})
}
function selectSource(source: FileSidebarEntry) {
  if (source.kind === 'mediaServer' || source.kind === 'serverFavorite') {
    openServerSelection(source, source.serverRoute)
    return
  }
  filePageTitle.value = ''
  fileCanBack.value = false
  fileNavigationRevision.value++
  navigate({ key: 'files', source })
}
function openServerSelection(source: FileSidebarEntry, serverRoute?: BrowseRoute) {
  searchText.value = ''
  serverSearch.value = ''
  if (searchTimer) clearTimeout(searchTimer)
  serverNavigationRevision.value++
  navigate({ key: 'files', source, serverRoute })
}
function back() {
  if (selectedServer.value && serverCanBack.value) {
    serverWorkspace.value?.goBack()
    return
  }
  if (selected.value.key === 'files' && !selectedServer.value) {
    if (fileCanBack.value) {
      fileWorkspace.value?.goBack()
      return
    }
    if (selected.value.source) {
      while (history.value.at(-1)?.key === 'files' && history.value.at(-1)?.source) history.value.pop()
      if (history.value.at(-1)?.key === 'files') history.value.pop()
      filePageTitle.value = ''
      selected.value = { key: 'files' }
      return
    }
  }
  const previous = history.value.pop()
  if (previous) selected.value = previous
}
async function run(action: () => Promise<unknown>) { try { await action() } catch (e) { toast.error(asAppError(e).message) } }
async function toggleSidebar() { await settings.save({ sidebarCollapsed: !collapsed.value }) }
function openMenu(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  void run(() => showContextMenu(rect.left, rect.bottom))
}
async function choose() { await run(async () => { const file = await openFile(); if (file) await playFile(file) }) }
function selectSourceId(id: string) { if(selected.value.source?.kind==='favorite'&&selected.value.source.sourceId===id)return;const entry = fileEntries.value.find(entry => entry.sourceId === id && ['localFolder', 'drive', 'mediaServer'].includes(entry.kind)); if (entry) selectSource(entry) }
function openServer(id:string,route:BrowseRoute){const source=fileEntries.value.find(entry=>entry.kind==='mediaServer'&&entry.sourceId===id);if(source)openServerSelection(source,route)}
function selectFolder(folder:{sourceId:string;path:string;local:boolean;favoriteId:string}){
 const entry=fileEntries.value.find(entry=>entry.kind==='favorite'&&entry.sourceId===folder.sourceId&&entry.favoriteId===folder.favoriteId)
 const bookmark=fileSources.findBookmark(folder.favoriteId)
 if(entry)selectSource(entry);else if(bookmark)selectSource({id:JSON.stringify(['favorite',folder.sourceId,folder.favoriteId]),kind:'favorite',sourceId:folder.sourceId,favoriteId:folder.favoriteId,title:bookmark.name})
 else if(folder.local&&!folder.path){const root=fileEntries.value.find(entry=>entry.kind==='localFolder'&&entry.sourceId===folder.sourceId);if(root)selectSource(root)}
}
let scanTimer:ReturnType<typeof setInterval>|undefined
const scanScheduler=createScanScheduler({
 targets:()=>scanTargets(videoCatalog.items,fileSources.preferences.favorites,new Set([...fileSources.snapshot.localFolders.map(s=>s.id),...fileSources.accounts.filter(a=>!['boxplayer','plex','emby','jellyfin'].includes(a.providerId)).map(a=>a.id)])),
 interval:()=>settings.value.libraryScanMinutes||0,busy:()=>videoCatalog.scanning,
 scan:async target=>{const completed=await videoCatalog.scan(target.sourceId,target.root);if(!completed)throw new Error('扫描已取消');if(videoCatalog.error)throw new Error(videoCatalog.error)},now:()=>Date.now(),
 read:key=>Number(localStorage.getItem('tauri.scan.last:'+key)||0),write:(key,time)=>localStorage.setItem('tauri.scan.last:'+key,String(time)),error:()=>{}
})
watch(()=>settings.value.libraryScanMinutes,()=>{scanScheduler.invalidate();if(isNative()&&recoveryReady)void scanScheduler.tick()})
let recoveryReady=false
const addedLocalScans = new Set<string>()
let stopAddedLocalScan: (() => void) | undefined
let scanningAddedLocal = false
async function scanAddedLocalFolders() {
  if (!recoveryReady || scanningAddedLocal || videoCatalog.scanning) return
  scanningAddedLocal = true
  try {
    for (const sourceId of addedLocalScans) {
      try {
        await fileSources.refresh()
        if (videoCatalog.scanning) break
        addedLocalScans.delete(sourceId)
        if (fileSources.snapshot.localFolders.some(folder => folder.id === sourceId)) {
          await videoCatalog.scanFolder(sourceId, '')
        }
      } catch (error) {
        addedLocalScans.delete(sourceId)
        toast.error(`文件夹已添加，扫描失败：${asAppError(error).message}`)
      }
    }
  } finally {
    scanningAddedLocal = false
  }
}
watch(() => videoCatalog.scanning, busy => {
  if (!busy && addedLocalScans.size) void scanAddedLocalFolders()
})
let recoveryNotice:string|number|undefined
async function recoverFileState(){
 try{
  await recoverRemoteOperations(fileSources);await recoverLocalOperations(fileSources)
  recoveryReady=true
  if (addedLocalScans.size) void scanAddedLocalFolders()
  if(recoveryNotice!==undefined)toast.dismiss(recoveryNotice)
  if(!scanTimer)scanTimer=setInterval(()=>{if(recoveryReady)void scanScheduler.tick()},30000)
  return true
 }catch(cause){
  recoveryReady=false
  if(recoveryNotice!==undefined)toast.dismiss(recoveryNotice)
  recoveryNotice=toast.error(asAppError(cause).message,{duration:Infinity,action:{label:'重试恢复',onClick:()=>{void run(async()=>{if(await recoverFileState()){await fileSources.refresh();await videoCatalog.load();void scanScheduler.tick()}})}}})
  return false
 }
}
let transferSystemUnlisten:(()=>void)|undefined,transferShutdownUnlisten:(()=>void)|undefined,transferShutdownCancelledUnlisten:(()=>void)|undefined
let transferRevealUnlisten:(()=>void)|undefined
let stopTransfers:(()=>void)|undefined
let unlisten: (() => void) | undefined
let openRequestsReady = false
let openRequests = Promise.resolve()
function drainOpenRequests() {
  openRequests = openRequests.then(() => run(async () => {
    if (mainDisposed) return
    const requests = await nativeCall<OpenRequest[]>('take_open_requests')
    for (const request of requests) {
      if (mainDisposed) return
      await run(async () => {
        if (request.kind === 'file') { await playFile(request.value); return }
        const link = parseMediaDeepLink(request.value)
        if (!link) { toast.info(t('requests')); return }
        await fileSources.refresh()
        const account = fileSources.accounts.find(value => value.id === link.sourceId && ['jellyfin', 'emby', 'plex'].includes(value.providerId))
        if (!account) throw new Error(t('sourcePending'))
        const result = await resolveMediaDeepLink(account, link)
        if (mainDisposed || !fileSources.accounts.some(value => value.id === account.id && value.providerId === account.providerId && value.userId === account.userId && value.baseUrl === account.baseUrl)) return
        if (result.kind === 'search') {
          openServer(account.id, { kind: 'search', title: result.query, query: result.query })
          return
        }
        const { item } = result
        openServer(account.id, { kind: 'detail', id: item.id, title: item.name })
        if (result.autoplay) {
          await videoCatalog.play({ id: JSON.stringify([account.id, item.id]), sourceId: account.id,
            fileId: item.id, fileName: item.name, name: item.name, type: item.kind === 'movie' ? 'movie' : 'tv',
            local: false, addedAt: '', genres: item.genres, size: item.size })
        }
      })
    }
  }))
  return openRequests
}
function startOpenRequests() {
  if (mainDisposed || openRequestsReady) return
  openRequestsReady = true
  void drainOpenRequests()
}
let catalogUnlisten:(()=>void)|undefined
let libraryUnlisten: (() => void) | undefined
let stopLandingScan:(()=>void)|undefined
let stopBackgroundIndex:(()=>void)|undefined
let favoriteHandoffUnlisten:(()=>void)|undefined
let mainDisposed=false
let refreshUnlisten: (() => void) | undefined
let subtitleUnlisten: (() => void) | undefined
const lookupQueueSubtitles = createQueueSubtitleLookup()
const reportServer = createServerReporter(() => fileSources.accounts, e => {const error=asAppError(e);if(error.code!=='ACCOUNT_MISSING')toast.error(error.message)})
let reportUnlisten: (() => void) | undefined
onMounted(async () => {
  window.addEventListener('boxplayer:open-transfers',openTransfers)
  if (!isNative()) return
  stopTransfers=registerTransferEntryExecutor(createNativeTransferExecutor())
  window.addEventListener('focus',onMembershipFocus)
  try {
    mediaUnlisten=await listen('main:media',event=>showMedia(event.payload))
    favoriteHandoffUnlisten=await listen<string>('files:favorite-request',event=>{void (async()=>{
      const id=event.payload
      let request:{sourceId:string;path:string;name:string;local:boolean;expected:boolean;rescan?:boolean}
      try{request=await nativeCall('favorite_handoff_claim',{id})}catch{return}
      let message:string|null=null
      try{
        if(!recoveryReady)throw new Error('主窗口正在恢复文件状态，请稍后重试')
        await fileSources.refresh()
        const known=request.local?fileSources.snapshot.localFolders.some(folder=>folder.id===request.sourceId):fileSources.accounts.some(account=>account.id===request.sourceId)
        if(!known)throw new Error('来源已不可用，请刷新后重试')
        const current=request.local&&!request.path?!fileSources.preferences.hiddenLocalRoots[request.sourceId]:fileSources.preferences.favorites.some(folder=>folder.sourceId===request.sourceId&&folder.path===request.path)
        if(current!==request.expected)throw new Error('收藏状态已变化，请刷新后重试')
        if(request.rescan){
          if(!await videoCatalog.scanFolder(request.sourceId,request.path))throw new Error('扫描已取消')
        }else await toggleFolderFavorite(fileSources,videoCatalog,request.sourceId,request.path,request.name,request.local)
      }catch(error){message=asAppError(error).message}
      await nativeCall('favorite_handoff_complete',{id,message}).catch(()=>{})
    })()})
    const stopOpenRequests = await listen('shell:open', () => { if (openRequestsReady) void drainOpenRequests() })
    if (mainDisposed) { stopOpenRequests(); return }
    unlisten = stopOpenRequests
    reportUnlisten = await listen<import('@/platform/contracts').PlayerSnapshot>('player:state', event => {void reportServer(event.payload);void videoCatalog.recordProgress(event.payload).catch(()=>{})})
    catalogUnlisten=await listen<number>('catalog:changed',({payload})=>void videoCatalog.handleCatalogChanged(payload))
    libraryUnlisten = await listen('library:changed', () => void run(() => fileSources.refresh()))
    stopAddedLocalScan = await listen<string>('library:scan-added-local', ({ payload }) => {
      addedLocalScans.add(payload)
      void scanAddedLocalFolders()
    })
    const stopMediaRefresh = await listenForMediaRefresh(fileSources)
    if (mainDisposed) { stopMediaRefresh(); return }
    refreshUnlisten = stopMediaRefresh
    subtitleUnlisten = await listen<QueueSubtitleRequest>('media:subtitle-request', ({ payload }) => {
      void run(async () => {
        let subtitles: SubtitleCandidate[] = []
        try {
          let account = fileSources.accounts.find(value => value.id === payload.accountId)
          if (!account) {
            await fileSources.refresh()
            account = fileSources.accounts.find(value => value.id === payload.accountId)
          }
          if (account) subtitles = await lookupQueueSubtitles(account, payload)
        } catch {
          // A directory lookup failure leaves the video and any known tracks playable.
        } finally {
          await nativeCall('media_subtitles_complete', {requestId: payload.requestId, subtitles})
        }
      })
    })
    startOpenRequests()
    await recoverFileState()
    transferSystemUnlisten=await listen<{message:string}>('transfer:system-error',event=>toast.error(event.payload.message))
    transferShutdownUnlisten=await listen<number>('transfer:shutdown-pending',()=>toast.warning(settings.value.language==='en'?'All transfers completed. Shutting down in 60 seconds.':'传输已完成，将在 60 秒后关机。',{id:'transfer-shutdown',duration:Infinity,action:{label:settings.value.language==='en'?'Cancel':'取消关机',onClick:()=>{void nativeCall('transfer_cancel_shutdown').then(()=>toast.dismiss('transfer-shutdown')).catch(error=>toast.error(asAppError(error).message))}}}))
    transferShutdownCancelledUnlisten=await listen('transfer:shutdown-cancelled',()=>toast.dismiss('transfer-shutdown'))
    transferRevealUnlisten=await listen<{accountId:string;fileId:string;parentId:string;isDirectory:boolean;name:string;providerId:string}>('transfer:reveal-source',event=>{void run(async()=>{selectSourceId(event.payload.accountId);await nextTick();await fileWorkspace.value?.revealTransferLocation(event.payload)})})
    await fileSources.refresh()
    if (!mainDisposed) stopBackgroundIndex = startBackgroundIndex()
    await videoCatalog.ensureLoaded()
    const stopScan=await startLandingScan(videoCatalog);if(mainDisposed)stopScan();else stopLandingScan=stopScan
    if(recoveryReady)void scanScheduler.tick()
    await membership.refresh()
  } catch (e) { toast.error(asAppError(e).message) }
  finally { startOpenRequests() }
})
function openSearchResult(event:Event){const result=(event as CustomEvent<GlobalSearchResult>).detail;void run(async()=>{if(result.source==='media_server'&&result.mediaServerId){openServer(result.mediaServerId,{kind:'detail',id:result.file_id,title:result.name});return}selectSourceId(result.user_id);await nextTick();await fileWorkspace.value?.revealTransferLocation({fileId:result.file_id,parentId:result.parent_file_id,isDirectory:result.isDir,name:result.name,providerId:result.provider})})}
function isEditableElement(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && !!target.closest('input, textarea, select, [contenteditable="true"]')
}
function isElementVisible(element: Element): boolean {
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (current.hasAttribute('hidden')) return false
    const style = getComputedStyle(current)
    if (style.display === 'none' || style.visibility === 'hidden') return false
  }
  return true
}
function hasOpenModalOverlay(): boolean {
  const overlays = document.querySelectorAll('.electron-modal, [role="dialog"][aria-modal="true"], [aria-modal="true"], .arco-modal-wrapper')
  for (const overlay of overlays) {
    if (isElementVisible(overlay)) return true
  }
  return false
}
function canNavigateBackInMain(): boolean {
  if (selectedServer.value) return serverCanBack.value || history.value.length > 0
  if (selected.value.key === 'files') return fileCanBack.value || !!selected.value.source || history.value.length > 0
  return history.value.length > 0
}
function onMainKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  const key = event.key.toLowerCase()
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && key === 'i') {
    if (selected.value.key !== 'files' || selectedServer.value) return
    event.preventDefault()
    agentStore.drawerOpen = !agentStore.drawerOpen
    return
  }
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && key === 'f') {
    if (hasOpenModalOverlay()) return
    if (isEditableElement(event.target) && event.target !== sidebarSearchInput.value) return
    event.preventDefault()
    void run(openSidebarSearch)
    return
  }
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === ',') {
    if (hasOpenModalOverlay()) return
    event.preventDefault()
    void run(() => openWindow('settings'))
    return
  }
  if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.key === 'ArrowLeft') {
    if (isEditableElement(event.target) || hasOpenModalOverlay()) return
    if (!canNavigateBackInMain()) return
    event.preventDefault()
    back()
    return
  }
  if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey) {
    if (isEditableElement(event.target) || hasOpenModalOverlay()) return
    if (selected.value.key === 'files' && !selectedServer.value && agentStore.drawerOpen) {
      event.preventDefault()
      agentStore.drawerOpen = false
      return
    }
    if (selected.value.key === 'files' && (fileCanBack.value || !!selected.value.source) && !selectedServer.value) {
      event.preventDefault()
      back()
    } else if (selectedServer.value && serverCanBack.value) {
      event.preventDefault()
      back()
    } else if (history.value.length > 0) {
      event.preventDefault()
      back()
    }
  }
}
onMounted(()=>{if(!startupHomeReady.value){startupSplashTimer=setTimeout(markStartupHomeReady,1600)}window.addEventListener('boxplayer:search-open-result',openSearchResult);window.addEventListener('keydown',onMainKeydown);void agentStore.init()})
let stopSidebarModulePrefs: (() => void) | undefined
onMounted(() => { stopSidebarModulePrefs = onResourceModulePrefsChanged(() => {}) })
onUnmounted(() => { stopSidebarModulePrefs?.() })
onUnmounted(() => { if (startupSplashTimer) { clearTimeout(startupSplashTimer); startupSplashTimer = undefined } stopAddedLocalScan?.(); addedLocalScans.clear() })
onUnmounted(()=>{window.removeEventListener('boxplayer:search-open-result',openSearchResult);window.removeEventListener('keydown',onMainKeydown);agentStore.dispose()})
onUnmounted(() => {mainDisposed=true;favoriteHandoffUnlisten?.();stopBackgroundIndex?.();stopLandingScan?.();window.removeEventListener('boxplayer:open-transfers',openTransfers);mediaUnlisten?.();transferSystemUnlisten?.();transferShutdownUnlisten?.();transferShutdownCancelledUnlisten?.();transferRevealUnlisten?.();stopTransfers?.();scanScheduler.stop();if(scanTimer)clearInterval(scanTimer);if(searchTimer)clearTimeout(searchTimer); window.removeEventListener('focus',onMembershipFocus);catalogUnlisten?.();reportUnlisten?.(); unlisten?.(); libraryUnlisten?.(); refreshUnlisten?.(); subtitleUnlisten?.() })
</script>
<template>
  <AppFrame>
    <WindowBar v-if="hasWindowsControls" standalone-title-bar>
      <span class="main-window-title">BoxPlayer</span>
    </WindowBar>
    <div class="main-layout" :class="{ collapsed, 'with-window-title-bar': hasWindowsControls }">
      <aside class="sidebar">
        <template v-if="resourceModulePrefs.searchTab">
          <form v-if="!collapsed" class="search-box" role="search" @submit.prevent="search">
            <Search :size="16" /><input ref="sidebarSearchInput" v-model="searchText" @input="scheduleSearch" :placeholder="selectedServer ? '搜索 '+selectedServer.name : t('searchShort')" :aria-label="t('search')" />
          </form>
          <button v-else class="sidebar-search-trigger" type="button" :aria-label="t('search')" :title="t('searchShort')" @click="run(openSidebarSearch)"><Search :size="19" /></button>
        </template>
        <MainSidebarNav :cloud-entries="cloudEntries" @open-cloud="openCloud" :entries="fileEntries" :collapsed="collapsed" :selected-key="selected.key === 'assistant' ? 'search' : selected.key" :selected-route="selected.route" :selected-source-id="selected.source?.id" @select="select" @catalog="selectSidebarCatalog" @server="openServer" @select-source="selectSource" />
        <footer class="sidebar-footer">
          <div class="sidebar-actions">
            <Button v-if="!collapsed" variant="ghost" size="icon" :aria-label="t('transfers')" :title="t('transfers')" @click="openTransfers"><ArrowDownUp :size="18" /></Button>
            <Button variant="ghost" size="icon" :disabled="settings.preview || !settings.ready || settings.saving" :aria-label="collapsed ? t('expand') : t('collapse')" :title="collapsed ? t('expand') : t('collapse')" @click="run(toggleSidebar)"><component :is="collapsed ? PanelLeftOpen : PanelLeftClose" :size="18" /></Button>
            <template v-if="!collapsed">
              <Button variant="ghost" size="icon" :aria-label="playUrlLabel" :title="playUrlLabel"
                      @click="videoUrlError = ''; showVideoUrl = true"><Link :size="18" /></Button>
              <Button variant="ghost" size="icon" :aria-label="t('settings')" :title="t('settings')" @click="run(() => openWindow('settings'))"><Settings :size="18" /></Button>
              <Button variant="ghost" size="icon" :aria-label="t('account')" :title="t('account')" @click="showBoxPlayerAccount = true"><CircleUserRound :size="18" /></Button>
            </template>
          </div>
          <button ref="proTrigger" type="button" class="pro-card" :aria-label="membership.membership?.isPro ? t('account') : t('upgradeTo') + ' BoxPlayer Pro'" @click="membership.membership?.isPro ? showBoxPlayerAccount = true : showPro = true">
            <strong v-if="collapsed">PRO</strong>
            <template v-else>
              <span><small>{{ membership.membership?.isPro ? t('account') : t('upgradeTo') }}</small><strong>BoxPlayer Pro</strong></span><ChevronRight :size="16" />
            </template>
          </button>
        </footer>
      </aside>
      <main class="main-content">
        <WindowBar v-show="!mediaRoute && !libraryDetail && !(selectedServer && serverDetailActive)" :controls="!hasWindowsControls" :class="{'electron-files-window-bar':!selectedServer}">
          <FilesHeader v-if="selected.key==='files'&&!selectedServer" :title="selectionTitle" @back="selected.source||history.length||fileCanBack?back():select('home')"><button type="button" class="files-agent-toggle" :class="{ active: agentStore.drawerOpen }" title="展开/收起网盘助手 (⌘I / Ctrl+I)" data-testid="files-agent-toggle" @click="agentStore.drawerOpen = !agentStore.drawerOpen"><Sparkles :size="14" /><span>AI 助手</span></button><div id="file-toolbar-actions"/></FilesHeader><LibraryHeader v-else-if="selected.key!=='files'" v-show="!(selected.key==='library'&&!selected.route)" :title="selectionTitle" :home="(selected.route||selected.key)==='home'" @back="back"><div id="library-toolbar-actions"/></LibraryHeader><div v-else class="toolbar"><Button v-if="(selected.route||selected.key)!=='home'&&(history.length||(selected.key==='files'&&(selectedServer?serverCanBack:fileCanBack)))" class="toolbar-back" variant="outline" size="icon" :aria-label="t('back')" @click="back"><ChevronLeft :size="20" /></Button><span class="toolbar-title">{{ selectionTitle }}</span><div class="toolbar-spacer" /><div v-if="selected.key === 'files'" id="file-toolbar-actions" /><div v-else id="library-toolbar-actions"/></div>
        </WindowBar>
        <div ref="contentBody" class="content-body" :class="{'files-content':selected.key==='files'&&!selectedServer,'server-content':selected.key==='files'&&!!selectedServer,'media-content':!!mediaRoute,'library-detail-content':libraryDetail,'assistant-content':selected.key==='assistant'||!!selected.route?.startsWith('acquisition:')}">
          <MediaWorkspace v-if="mediaVisited.music" v-show="mediaRoute==='music'" kind="music" :active="mediaRoute==='music'" embedded :payload="mediaPayload?.view!=='bookLibrary'?mediaPayload:undefined"/>
          <MediaWorkspace v-if="mediaVisited.books" v-show="mediaRoute==='books'" kind="reader" embedded :payload="mediaPayload?.view==='bookLibrary'?mediaPayload:undefined"/>
          <template v-if="!mediaRoute">
          <AgentWorkspace v-if="selected.key==='assistant'||selected.route?.startsWith('acquisition:')" /><GlobalSearchWorkspace v-else-if="selected.key==='search'" :query="searchText"/><ServerWorkspace v-else-if="selected.key==='files'&&selectedServer" ref="serverWorkspace" :key="selectedServer.id" :account="selectedServer" :initial-route="selected.serverRoute" :navigation-revision="serverNavigationRevision" :search-query="serverSearch" :search-revision="searchRevision" toolbar-target="#file-toolbar-actions" @navigate="resetContentScroll" @detail-active="serverDetailActive=$event" @title="serverPageTitle=$event" @can-go-back="serverCanBack=$event" @go-back="back" @account-updated="run(()=>fileSources.refresh())" @switch-account="id=>openServer(id,{kind:'home',title:'主屏幕'})"/>
          <div v-else-if="selected.key === 'files'" class="files-with-agent-shell">
            <div class="files-main-pane">
              <FileBrowser :manage-drive="selected.route===cloudRoute" ref="fileWorkspace" @title="filePageTitle=$event" @can-go-back="fileCanBack=$event" @go-back="back" :key="selected.source ? JSON.stringify([selected.source.id, fileNavigationRevision]) : 'files'" :source="selected.source" :search-query="serverSearch" :search-revision="searchRevision" toolbar-target="#file-toolbar-actions" @menu="openMenu" @select-source="selectSourceId" @open-folder="selectFolder" @server-route="openServer" />
            </div>
            <FileAgentDrawer :open="agentStore.drawerOpen" @close="agentStore.drawerOpen = false" />
          </div>

          </template>
          <KeepAlive :max="2">
          <LibraryWorkspace v-if="!mediaRoute&&selected.key!=='files'&&selected.key!=='search'&&selected.key!=='assistant'&&!selected.route?.startsWith('acquisition:')" :key="(selected.route||selected.key)==='home'?'home':'browse'" :origin="selected.key==='home'?'home':'library'" :route="selected.route||selected.key" :query="searchText" toolbar-target="#library-toolbar-actions" @navigate="selectCatalog" @media="showMedia" @source="selectSourceId" @cloud="openCloud" @server="openServer" @folder="selectFolder" @title="libraryPageTitle=$event" @detail-active="libraryDetail=$event" @home-ready="markStartupHomeReady"/>
          </KeepAlive>
        </div>
        <div
          v-if="videoCatalog.scanning"
          class="global-scan-bottom-bar"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="global-scan-progress-bar"
        >
          <div class="global-scan-meta">
            <span class="global-scan-dot" aria-hidden="true" />
            <span class="global-scan-label">{{ tScan('scan.scanning') }}<template v-if="globalScanSourceLabel"> {{ globalScanSourceLabel }}</template> · {{ globalScanProcessedLabel }}</span>
          </div>
          <div class="global-scan-track" aria-hidden="true">
            <div class="global-scan-fill" />
          </div>
          <button type="button" class="global-scan-stop" :aria-label="tScan('scan.stop')" @click="videoCatalog.cancelScan">
            {{ tScan('scan.stop') }}
          </button>
        </div>
      </main>
    </div>
    <DocumentAIHost/>
    <PdfToolsHost/>
    <IntelligenceDriveDialogHost/>
    <ElectronModal v-if="showVideoUrl" :title="playUrlLabel" :busy="openingVideoUrl" @close="showVideoUrl = false">
      <form class="video-url-form" @submit.prevent="openVideoUrl">
        <input v-model="videoUrl" type="url" :aria-label="playUrlLabel" placeholder="https://"
               required :disabled="openingVideoUrl" maxlength="4096" />
        <Button type="submit" :disabled="openingVideoUrl || !videoUrl.trim()">{{ playUrlLabel }}</Button>
        <p v-if="videoUrlError" role="alert">{{ videoUrlError }}</p>
      </form>
      <SavedVideoPlaylists :source="{web:true}" embedded @played="showVideoUrl = false" />
    </ElectronModal>
    <BoxPlayerPro v-if="showPro" @close="closePro" @account="openProAccount" />
    <BoxPlayerAccount v-if="showBoxPlayerAccount" @close="showBoxPlayerAccount=false"/>
    <Transition name="startup-splash-fade">
      <div v-if="!startupHomeReady" class="startup-splash-overlay" data-testid="startup-splash-overlay" aria-busy="true">
        <div class="startup-splash-inner">
          <div class="startup-splash-mark"><Play :size="30" /></div>
          <span class="startup-splash-label">BoxPlayer</span>
        </div>
      </div>
    </Transition>
  </AppFrame>
</template>

<style scoped>.media-content{padding:0!important;overflow:hidden!important}.media-content>.media-workspace-frame{flex:1;height:100%;min-height:0}</style>
<style scoped>.library-detail-content,.assistant-content{padding:0!important;overflow:hidden!important}</style>
<style scoped>
.with-window-title-bar .sidebar { padding-top: 10px; }
.main-window-title { font-size: var(--bp-type-compact-size); font-weight: var(--bp-weight-semibold); }
.video-url-form { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--bp-space-3); }
.video-url-form input { min-width: 0; height: 36px; padding: 0 10px; border: 1px solid var(--border); border-radius: var(--bp-radius-sm); }
.video-url-form p { grid-column: 1 / -1; color: var(--destructive); }
.files-agent-toggle{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border:1px solid var(--border);border-radius:999px;background:var(--secondary);color:var(--foreground);font-size:12px;font-weight:600;cursor:pointer}
.files-agent-toggle.active,.files-agent-toggle:hover{border-color:var(--primary);color:var(--primary)}
.files-with-agent-shell{display:flex;flex:1;min-width:0;min-height:0;height:100%;overflow:hidden;position:relative}
.files-main-pane{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.global-scan-bottom-bar{display:flex;align-items:center;gap:12px;flex-shrink:0;padding:8px 16px;border-top:1px solid var(--border);background:var(--card,var(--background));color:var(--foreground);font-size:12px}
.global-scan-meta{display:flex;align-items:center;gap:8px;min-width:0}
.global-scan-dot{width:8px;height:8px;border-radius:999px;background:var(--primary);flex-shrink:0;animation:global-scan-pulse 1.2s ease-in-out infinite}
.global-scan-label{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.global-scan-track{flex:1 1 auto;min-width:80px;height:4px;border-radius:999px;background:var(--secondary);overflow:hidden;position:relative}
.global-scan-fill{position:absolute;top:0;bottom:0;width:32%;border-radius:999px;background:var(--primary);animation:global-scan-slide 1.3s ease-in-out infinite}
.global-scan-stop{flex-shrink:0;padding:3px 10px;border-radius:var(--bp-radius-xs);border:1px solid var(--border);background:transparent;color:var(--foreground);font-size:12px;cursor:pointer}
.startup-splash-overlay{position:fixed;inset:0;z-index:4000;display:grid;place-items:center;background:var(--background,#0f1117)}
.startup-splash-inner{display:flex;flex-direction:column;align-items:center;gap:12px}
.startup-splash-mark{width:64px;height:64px;border-radius:16px;display:grid;place-items:center;background:var(--bp-brand-primary,#f97316);color:#fff;box-shadow:0 10px 28px rgba(0,0,0,0.28)}
.startup-splash-label{font-size:14px;font-weight:600;letter-spacing:0.02em;color:var(--muted-foreground,rgba(255,255,255,0.72))}
.startup-splash-fade-leave-active{transition:opacity 0.2s ease}
.startup-splash-fade-leave-to{opacity:0}
.global-scan-stop:hover{border-color:var(--destructive,#ef4444);color:var(--destructive,#ef4444)}
@keyframes global-scan-pulse{0%,100%{opacity:1}50%{opacity:0.35}}
@keyframes global-scan-slide{0%{left:-32%}100%{left:100%}}
</style>
