<script setup lang="ts">
import {computed,ref,onMounted,onUnmounted,watch,nextTick} from 'vue'
import {Folder,Network,Play,RefreshCw,Shuffle,Star,Pencil,Eye,EyeOff,Move,Image,Trash2,List,SquareCheck,ListPlus,GalleryVerticalEnd,Grid2X2,ChevronDown,Ellipsis,Plus,LockKeyhole,ChevronRight,Cloud,HardDrive,Server,Link2,Tv,Film,ArrowLeft,NotebookPen,ArrowUpDown,ListVideo,CircleCheck,Circle} from 'lucide-vue-next'
import {Dropdown as ADropdown,Doption as ADoption} from '@arco-design/web-vue'
import LibraryObjectActions from './LibraryObjectActions.vue'
import MediaServerIcon from './MediaServerIcon.vue'
import NetworkProtocolBadge from '../NetworkProtocolBadge.vue'
import { networkProtocolBadgeLabel } from '../sourcePresentation'
import NativeFilesDialogs from '../adapters/NativeFilesDialogs.vue'
import AddFileSourceModal from '../adapters/SourceWindowEntry.vue'
import SourceEmptyState from './SourceEmptyState.vue'
import {asAppError,nativeCall} from '@/platform/native'
import SavedVideoPlaylists from '../SavedVideoPlaylists.vue'
import {saveVideoPlaylist,type SavedVideoPlaylist} from '@/features/sources/savedVideoPlaylists'
import {message} from '../adapters/sourceServices'
import {t} from './i18n'
import {filesOverviewCards,filterSourceOverview,mergeVisibleSourceOrder,type SourceFilter} from '../sourceOverview'
import {resourceModulePrefs,onResourceModulePrefsChanged,LIBRARY_OPEN_MODULE_EVENT,consumePendingLibraryModule,type LibraryModuleTarget} from '../resourceModulePreferences'
import VideoNotesWorkspace from '@/features/video-notes/VideoNotesWorkspace.vue'
import FilesNameSortButton from './FilesNameSortButton.vue'
import {reorderFileSourceIds,applyFileSourceOrder} from './fileSourceOrder'
import {useFilesPorts} from '../adapters/filesPorts'
const props=defineProps<{toolbarTarget?:string;menusOnly?:boolean}>()
const toolbarReady=ref(!props.toolbarTarget)
onMounted(()=>{toolbarReady.value=true})
const emit=defineEmits<{reorderFavorites:[];selectSource:[id:string];openFolder:[folder:{sourceId:string;path:string;local:boolean;favoriteId:string}];serverRoute:[accountId:string,route:import('@/features/servers/workspace').BrowseRoute]}>()
const ports=useFilesPorts(emit,{loadCatalog:!props.menusOnly})
const {sourceOverrides,collectionMode,connectedFileRoots,rootIsFavorite,favoriteCover,section,app}=ports
const {folderFavoriteCards,libraryBookmarks,media,registry,isConnectedRootFolder,rootFavoriteDriveName,openConnectedFileRoot,showFolder,showServer,categoryBookmarkTitle,showCatalog,getDriveProviderById,getDriveProviderIcon}=ports.originalModel
const fileSourceDescending=ports.descending
const fileSourceCards = computed(() => [
 ...folderFavoriteCards.value.map(card => ({ ...card, server: null, providerIcon: '', icon: Folder })),
 ...libraryBookmarks.favorites.filter(route => route.startsWith('home-entry/')).map(route => ({ key: 'server-category:' + route, title: libraryBookmarks.titles[route] || categoryBookmarkTitle(route), server: null, providerIcon: '', icon: Folder, action: () => showCatalog(route) })),...connectedFileRoots.value.map(root => ({ key: `root:${root.value}`, title: sourceOverrides.value[`root:${root.value}`]?.name || root.label, server: null, providerIcon: root.providerIcon || '', icon: root.driveServerId === 'webdav' ? Network : Folder, action: () => { void openConnectedFileRoot(root) } })), ...registry.servers.map(server => ({ key: 'server:' + server.id, title: server.name, server, providerIcon: '', icon: Star, action: () => showServer(server.id) })), ...media.folders.filter(folder => (!isConnectedRootFolder(folder) || folder.isDriveRootFavorite) && folder.isFavorite !== false).map(folder => ({ key: 'folder:' + folder.id, title: folder.name, subtitle: folder.isDriveRootFavorite ? rootFavoriteDriveName(folder) : '', server: null, providerIcon: folder.isDriveRootFavorite || ['/', '0', 'root', 'quark_root', 'baidu_root'].includes(folder.fileId) ? getDriveProviderIcon(getDriveProviderById(folder.driveId || folder.driveServerId)) : '', icon: Star, action: () => { void showFolder(folder) } }))].map(card=>({...card,...ports.describeSource(card.key)})).sort((a,b)=>ports.compareSources(a.key,b.key)))
const overviewCards = computed(()=>filesOverviewCards(fileSourceCards.value))
function overviewLabel(id:SourceFilter|'connections'|'favorites'){return t(`filesOverview.${id}`)}
const sourceFilter = ref<SourceFilter>('all')
const activeModulePage = ref<'media' | 'private' | 'photos' | 'network' | 'iptv' | 'video-notes' | null>(null)
const DIRECT_URLS_KEY = 'boxplayer.savedDirectURLs.v1'
type ModuleSortMode = 'manual' | 'name-asc' | 'name-desc'
function readStoredDirectUrls(): string[] {
  try {
    const raw = localStorage.getItem(DIRECT_URLS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())) : []
  } catch { return [] }
}
function persistDirectUrls(urls: string[]) {
  try { localStorage.setItem(DIRECT_URLS_KEY, JSON.stringify(urls)) } catch {}
}
const directUrlInput = ref('')
const directUrlInputEl = ref<HTMLInputElement | null>(null)
const savedDirectUrls = ref<string[]>(readStoredDirectUrls())
const directUrlError = ref('')
const directUrlBusy = ref(false)
const networkPlaylistRefreshKey = ref(0)
const directUrlGrid = ref(false)
const directUrlSort = ref<ModuleSortMode>('manual')
const directUrlSelecting = ref(false)
const selectedDirectUrls = ref<string[]>([])
const iptvGrid = ref(false)
const iptvSort = ref<ModuleSortMode>('manual')
const iptvSelecting = ref(false)
const selectedIptvKeys = ref<string[]>([])

const isPlaylistDirectUrl = computed(() => {
  const raw = directUrlInput.value.trim()
  if (!raw || raw.length > 4096) return false
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (!parsed.hostname || parsed.username || parsed.password) return false
    return /\.m3u8?$/i.test(parsed.pathname)
  } catch { return false }
})
function displayTitleForUrl(urlString: string): string {
  try {
    const parsed = new URL(urlString)
    const last = parsed.pathname.split('/').filter(Boolean).pop()
    return last || parsed.hostname || urlString
  } catch { return urlString }
}
function isValidDirectUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return ['http:', 'https:', 'rtsp:', 'rtmp:'].includes(parsed.protocol) && Boolean(parsed.hostname)
  } catch { return false }
}
const displayDirectUrls = computed(() => {
  const list = [...savedDirectUrls.value]
  if (directUrlSort.value === 'name-asc') list.sort((a, b) => displayTitleForUrl(a).localeCompare(displayTitleForUrl(b)))
  if (directUrlSort.value === 'name-desc') list.sort((a, b) => displayTitleForUrl(b).localeCompare(displayTitleForUrl(a)))
  return list
})
const iptvModuleCards = computed(() => {
  const list = overviewCards.value.filter(card => {
    const label = `${card.providerName || ''} ${card.title || ''}`.toLowerCase()
    return label.includes('iptv') || label.includes('m3u')
  })
  if (iptvSort.value === 'name-asc') return [...list].sort((a, b) => a.title.localeCompare(b.title))
  if (iptvSort.value === 'name-desc') return [...list].sort((a, b) => b.title.localeCompare(a.title))
  return list
})
function saveDirectUrl(raw: string) {
  const value = raw.trim()
  if (!value) return
  if (!savedDirectUrls.value.includes(value)) {
    savedDirectUrls.value = [value, ...savedDirectUrls.value]
    persistDirectUrls(savedDirectUrls.value)
  }
}
function removeDirectUrl(url: string) {
  savedDirectUrls.value = savedDirectUrls.value.filter(item => item !== url)
  selectedDirectUrls.value = selectedDirectUrls.value.filter(item => item !== url)
  persistDirectUrls(savedDirectUrls.value)
}
function deleteSelectedDirectUrls() {
  if (!selectedDirectUrls.value.length) return
  const victims = new Set(selectedDirectUrls.value)
  savedDirectUrls.value = savedDirectUrls.value.filter(item => !victims.has(item))
  selectedDirectUrls.value = []
  directUrlSelecting.value = false
  persistDirectUrls(savedDirectUrls.value)
}
function toggleDirectUrlSelection(url: string) {
  selectedDirectUrls.value = selectedDirectUrls.value.includes(url)
    ? selectedDirectUrls.value.filter(item => item !== url)
    : [...selectedDirectUrls.value, url]
}
async function submitDirectUrl() {
  const value = directUrlInput.value.trim()
  if (!value || directUrlBusy.value) return
  if (!isValidDirectUrl(value)) {
    directUrlError.value = '请输入有效的 HTTP / HTTPS / RTSP / RTMP 链接'
    return
  }
  directUrlError.value = ''
  directUrlBusy.value = true
  try {
    if (isPlaylistDirectUrl.value) {
      const list = await nativeCall<SavedVideoPlaylist>('remote_video_playlist_snapshot', { address: value })
      saveVideoPlaylist({ web: true }, list)
      directUrlInput.value = ''
      networkPlaylistRefreshKey.value++
    } else {
      saveDirectUrl(value)
      await nativeCall('player_open_video_url', { address: value })
      directUrlInput.value = ''
    }
  } catch (cause) {
    directUrlError.value = asAppError(cause).message
  } finally {
    directUrlBusy.value = false
  }
}
async function playSavedDirectUrl(url: string) {
  directUrlError.value = ''
  try {
    await nativeCall('player_open_video_url', { address: url })
  } catch (cause) {
    directUrlError.value = asAppError(cause).message
  }
}
function addOrFocusDirectUrl() {
  const value = directUrlInput.value.trim()
  if (value && isValidDirectUrl(value) && !isPlaylistDirectUrl.value) {
    saveDirectUrl(value)
    directUrlInput.value = ''
    directUrlError.value = ''
    return
  }
  directUrlInputEl.value?.focus()
}
function toggleIptvSelection(key: string) {
  selectedIptvKeys.value = selectedIptvKeys.value.includes(key)
    ? selectedIptvKeys.value.filter(item => item !== key)
    : [...selectedIptvKeys.value, key]
}
async function deleteSelectedIptvSources() {
  if (!selectedIptvKeys.value.length) return
  if (await ports.removeSelected(selectedIptvKeys.value)) {
    selectedIptvKeys.value = []
    iptvSelecting.value = false
  }
}
watch(activeModulePage, value => { window.dispatchEvent(new CustomEvent('boxplayer:module-subpage-active', { detail: Boolean(value) })) }, { immediate: true })
onUnmounted(() => { window.dispatchEvent(new CustomEvent('boxplayer:module-subpage-active', { detail: false })) })
watch(directUrlInput, () => { if (directUrlError.value) directUrlError.value = '' })
function applyLibraryModuleTarget(target: LibraryModuleTarget) {
  if (target === 'local') { activeModulePage.value = null; sourceFilter.value = 'local'; return }
  if (target === 'network') { activeModulePage.value = 'network'; return }
  activeModulePage.value = target
}
function onOpenLibraryModuleEvent(event: Event) {
  const target = (event as CustomEvent<LibraryModuleTarget>).detail
  if (target) applyLibraryModuleTarget(target)
}
let stopModulePrefs: (() => void) | undefined
onMounted(() => {
  stopModulePrefs = onResourceModulePrefsChanged(() => {})
  window.addEventListener(LIBRARY_OPEN_MODULE_EVENT, onOpenLibraryModuleEvent)
  const pending = consumePendingLibraryModule()
  if (pending) applyLibraryModuleTarget(pending)
})
onUnmounted(() => {
  stopModulePrefs?.()
  window.removeEventListener(LIBRARY_OPEN_MODULE_EVENT, onOpenLibraryModuleEvent)
})
const builtInModules = computed(() => {
  const items = [
    resourceModulePrefs.localFiles ? { id: 'local' as const, title: t('libraryModules.localFiles'), subtitle: '', tag: t('libraryModules.tagLocal'), tone: 'amber', icon: Folder, action: () => { activeModulePage.value = null; sourceFilter.value = 'local' } } : null,
    resourceModulePrefs.mediaLibrary ? { id: 'media' as const, title: t('libraryModules.mediaLibrary'), subtitle: t('libraryModules.mediaLibrarySubtitle'), tag: t('libraryModules.mediaLibrary'), tone: 'blue', icon: Folder, action: () => { activeModulePage.value = 'media' } } : null,
    resourceModulePrefs.privateSpace ? { id: 'private' as const, title: t('libraryModules.privateSpace'), subtitle: '', tag: t('libraryModules.tagPrivate'), tone: 'gold', icon: LockKeyhole, action: () => { activeModulePage.value = 'private' } } : null,
    resourceModulePrefs.photoVideos ? { id: 'photos' as const, title: t('libraryModules.photoVideos'), subtitle: '', tag: t('libraryModules.tagAlbum'), tone: 'green', icon: Film, action: () => { activeModulePage.value = 'photos' } } : null,
    resourceModulePrefs.networkLinks ? { id: 'network' as const, title: t('libraryModules.networkLinks'), subtitle: '', tag: t('libraryModules.networkLinks'), tone: 'cyan', icon: Link2, action: () => { activeModulePage.value = 'network' } } : null,
    resourceModulePrefs.iptv ? { id: 'iptv' as const, title: t('libraryModules.iptv'), subtitle: '', tag: t('libraryModules.iptv'), tone: 'indigo', icon: Tv, action: () => { activeModulePage.value = 'iptv' } } : null,
    resourceModulePrefs.videoNotes ? { id: 'video-notes' as const, title: t('libraryModules.videoNotes'), subtitle: '', tag: t('libraryModules.tagNotes'), tone: 'purple', icon: NotebookPen, action: () => { activeModulePage.value = 'video-notes' } } : null,
  ]
  return items.filter((item): item is NonNullable<typeof item> => item !== null)
})
const favoriteModuleCards = computed(() => overviewCards.value.filter(card => card.favorite))
const sourceFilters: {id:SourceFilter; icon:typeof Cloud}[] = [
 {id:'all',icon:Grid2X2},{id:'cloud',icon:Cloud},{id:'network',icon:Network},{id:'server',icon:Server},{id:'local',icon:HardDrive}
]
const sourceGroups = computed(() => {
 const groups=filterSourceOverview(overviewCards.value,sourceFilter.value)
 // Scraped/favorite folders live inside the Media Library built-in card when enabled.
 const favorites = resourceModulePrefs.mediaLibrary ? [] : groups.favorites
 return [{id:'connections' as const,cards:groups.connections},{id:'favorites' as const,cards:favorites}].filter(group=>group.cards.length)
})
watch(sourceFilter,()=>{selectedFileSources.value=[];fileSourceSelection.value=false;finishSourceReordering()})
function sourceServer(key: string) { return registry.servers.find(server => key === 'source:server:' + server.id) }

const showAddFileSource=ref(false),sourceDialog=ref(''),sourceMenu=ref<{key:string;x:number;y:number}|null>(null),favoriteSourceMenu=ref(false)
async function sourceAction(id:string){const key=sourceMenu.value?.key;sourceMenu.value=null;if(!key)return;if(id==='reorder'){if(props.menusOnly)emit('reorderFavorites');else startSourceReordering();return}await ports.action(key,id)}
async function deleteSelectedFileSource(){if(await ports.removeSelected(selectedFileSources.value)){selectedFileSources.value=[];fileSourceSelection.value=false}}

const categoryMenu = ref<{ route: string; x: number; y: number; favoriteCard?: boolean }>()
function openCategoryMenu(event: MouseEvent, route: string, favoriteCard = false) { if (route.startsWith('source:')) { openSourceMenu(event, route.slice(7)); return }; event.preventDefault(); categoryMenu.value = { route, favoriteCard, x: Math.max(8, Math.min(event.clientX, window.innerWidth - 240)), y: Math.max(8, Math.min(event.clientY, window.innerHeight - 280)) } }
const serverFolderMenu=ref<{item:{id:string;serverId:string;isFavorite?:boolean};x:number;y:number}>()
function openFolderFavoriteMenu(event: MouseEvent, key: string) {
 const card = folderFavoriteCards.value.find(card => card.key === key)
 if (!card) return
 serverFolderMenu.value = { item: card.item, x: Math.max(8, Math.min(event.clientX, window.innerWidth - 240)), y: Math.max(8, Math.min(event.clientY, window.innerHeight - 450)) }
}
function openFileCardMenu(event: MouseEvent, key: string) {
 if (key.startsWith('server-folder:')) openFolderFavoriteMenu(event, key)
 else if (key.startsWith('server-category:')) openCategoryMenu(event, key.slice('server-category:'.length), true)
 else void openSourceMenu(event, key)
}

function serverFolderFavoriteKey(item:{id:string;serverId:string}){return ports.originalModel.folderFavoriteCards.value.find(card=>card.item.id===item.id&&card.item.serverId===item.serverId)?.key||''}
function openFavoriteCoverDialog(key:string){void ports.action(key,'cover')}
function serverPosterAction(item:{id:string;serverId:string},action:string){const key=serverFolderFavoriteKey(item);void ports.action(key,action==='loop'?'loopPlay':action==='shuffle'?'shufflePlay':action==='favorite'?'toggleServerFavorite':action)}
function categoryAction(event:Event){const detail=(event as CustomEvent).detail;if(!detail?.route?.startsWith('home-entry/'))return;const actions:Record<string,string>={loop:'loopPlay',shuffle:'shufflePlay',removeFavorite:'removeFavoriteFolder',renameFavorite:'renameCollection',hideFavorite:'hideFavoriteOnHome',showFavorite:'showFavoriteOnHome',favoriteCover:'cover'};void ports.action('server-category:'+detail.route,actions[detail.action]||detail.action)}
onMounted(()=>window.addEventListener('boxplayer:library-object-action',categoryAction));onUnmounted(()=>window.removeEventListener('boxplayer:library-object-action',categoryAction))
const startFavoriteReordering=()=>startSourceReordering()
const fileSourceSelection = ref(false)
const fileSourceReordering = ref(false)
const sourceDragKey = ref('')
const sourceDropKey = ref('')
const sourceDragOffset = ref({ x: 0, y: 0 })
let sourceRowBounds: { key: string; top: number; height: number }[] = []
let sourceDragSuppressClick = false
let sourceDragClickTimer: ReturnType<typeof setTimeout> | undefined
let sourcePointer: { key: string; x: number; y: number; id: number } | undefined
function startSourcePointer(event: PointerEvent, key: string) {
  if (event.button !== 0) return
  event.preventDefault()
  sourcePointer = { key, x: event.clientX, y: event.clientY, id: event.pointerId }
  sourceRowBounds = Array.from((event.target as HTMLElement).closest('.file-source-browser')?.querySelectorAll<HTMLElement>('.file-source-card') || []).map(row => {
    const bounds = row.getBoundingClientRect()
    return { key: row.dataset.sourceKey || '', top: bounds.top, height: bounds.height }
  })
  sourceDragOffset.value = { x: 0, y: 0 }
  document.addEventListener('pointermove', moveSourcePointer)
  document.addEventListener('pointerup', finishSourcePointer)
  document.addEventListener('pointercancel', cancelSourcePointer)
}
function moveSourcePointer(event: PointerEvent) {
  if (!sourcePointer || event.pointerId !== sourcePointer.id) return
  if (!sourceDragKey.value && Math.hypot(event.clientX - sourcePointer.x, event.clientY - sourcePointer.y) < 5) return
  clearTimeout(sourceDragClickTimer)
  sourceDragSuppressClick = true
  sourceDragKey.value = sourcePointer.key
  sourceDragOffset.value = { x: collectionMode.value === 'list' ? 0 : event.clientX - sourcePointer.x, y: event.clientY - sourcePointer.y }
  if (collectionMode.value === 'list') {
    const dragged = sourceRowBounds.find(row => row.key === sourcePointer?.key)
    const center = (dragged?.top || 0) + (dragged?.height || 0) / 2 + sourceDragOffset.value.y
    sourceDropKey.value = sourceRowBounds.reduce((nearest, row) => Math.abs(row.top + row.height / 2 - center) < Math.abs(nearest.top + nearest.height / 2 - center) ? row : nearest, sourceRowBounds[0])?.key || ''
  } else sourceDropKey.value = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.file-source-card')?.dataset.sourceKey || ''
  event.preventDefault()
}
function finishSourcePointer(event: PointerEvent) {
  if (!sourcePointer || event.pointerId !== sourcePointer.id) return
  if (sourceDragKey.value && sourceDropKey.value) commitVisibleSourceOrder(sourceDragKey.value, sourceDropKey.value)
  cancelSourcePointer()
}
function cancelSourcePointer() {
  sourcePointer = undefined
  document.removeEventListener('pointermove', moveSourcePointer)
  document.removeEventListener('pointerup', finishSourcePointer)
  document.removeEventListener('pointercancel', cancelSourcePointer)
  if (sourceDragKey.value) endSourceDrag()
  sourceRowBounds = []
}
function sourceDragStyle(key: string) {
  if (!sourceDragKey.value) return undefined
  if (key === sourceDragKey.value) return { transform: `translate3d(${sourceDragOffset.value.x}px, ${sourceDragOffset.value.y}px, 0)` }
  if (collectionMode.value !== 'list') return undefined
  const from = sourceRowBounds.findIndex(row => row.key === sourceDragKey.value)
  const to = sourceRowBounds.findIndex(row => row.key === sourceDropKey.value)
  const index = sourceRowBounds.findIndex(row => row.key === key)
  if (from < 0 || to < 0) return undefined
  const distance = sourceRowBounds[from].height
  const offset = from < to && index > from && index <= to ? -distance : from > to && index >= to && index < from ? distance : 0
  return { transform: `translateY(${offset}px)` }
}
function startSourceReordering() { fileSourceReordering.value = true; fileSourceSelection.value = false; selectedFileSources.value = []; sourceDialog.value = '' }
function finishSourceReordering() { cancelSourcePointer(); fileSourceReordering.value = false; sourceDragKey.value = ''; sourceDropKey.value = '' }
function commitSourceOrder(ids: string[]) {
  const next = applyFileSourceOrder(sourceOverrides.value, ids)
  try { ports.commitOrder(ids); sourceOverrides.value = next }
  catch (error) { message.error(asAppError(error).message) }
}
function endSourceDrag() {
  sourceDragKey.value = ''; sourceDropKey.value = ''
  clearTimeout(sourceDragClickTimer)
  sourceDragClickTimer = setTimeout(() => { sourceDragSuppressClick = false }, 150)
}
function sourceReorderKeydown(event: KeyboardEvent, key: string) {
  const previous = ['ArrowUp', 'ArrowLeft'].includes(event.key)
  const next = ['ArrowDown', 'ArrowRight'].includes(event.key)
  if (!previous && !next) return
  event.preventDefault(); event.stopPropagation(); moveSource(key, previous ? -1 : 1)
}
function sourceReorderEscape(event: KeyboardEvent) { if (event.key === 'Escape') finishSourceReordering() }
onMounted(() => document.addEventListener('keydown', sourceReorderEscape))
onUnmounted(() => { cancelSourcePointer(); clearTimeout(sourceDragClickTimer); document.removeEventListener('keydown', sourceReorderEscape) })
watch([() => app.mediaLibrarySection, collectionMode], finishSourceReordering)
const selectedFileSources = ref<string[]>([])
const visibleSourceCards = computed(()=>sourceGroups.value.flatMap(group=>group.cards))
const allFileSourcesSelected = computed(() => visibleSourceCards.value.length > 0 && visibleSourceCards.value.every(card => selectedFileSources.value.includes(card.key)))
function toggleFileSourceSelection() { fileSourceSelection.value = !fileSourceSelection.value; selectedFileSources.value = [] }
function toggleAllFileSources() { selectedFileSources.value = allFileSourcesSelected.value ? [] : visibleSourceCards.value.map(card => card.key) }
const contextOptions = computed(() => sourceMenu.value?.key.startsWith('root:')
  ? [{ id: connectedFileRoots.value.some(root => `root:${root.value}` === sourceMenu.value?.key && rootIsFavorite(root)) ? 'removeRootFavorite' : 'addToFavorites', icon: Star }, { id: 'reorder', icon: Move }, { id: 'editShare', icon: Pencil }, { id: 'delete', icon: Trash2 }]
  : sourceMenu.value?.key.startsWith('server:')
  ? [{ id: 'reorder', icon: Move }, { id: 'editShare', icon: Pencil }, { id: 'cover', icon: Image }, { id: 'endpoint', icon: RefreshCw }, { id: 'delete', icon: Trash2 }]
  : [{ id: 'play', icon: Play }, { id: 'loopPlay', icon: RefreshCw }, { id: 'shufflePlay', icon: Shuffle }, { id: 'removeFavoriteFolder', icon: Star }, { id: 'renameCollection', icon: Pencil }, { id: sourceOverrides.value[sourceMenu.value?.key || '']?.hiddenOnHome ? 'showFavoriteOnHome' : 'hideFavoriteOnHome', icon: Eye }, { id: 'reorder', icon: Move }, { id: 'cover', icon: Image }])
async function openSourceMenu(event: MouseEvent, key: string, fromFavorite = false) {
  event.preventDefault()
  favoriteSourceMenu.value = fromFavorite
  sourceMenu.value = { key, x: Math.max(8, Math.min(event.clientX, window.innerWidth - 170)), y: event.clientY }
  await nextTick()
  const menu = document.querySelector<HTMLElement>('.source-context-menu')
  if (sourceMenu.value && menu) sourceMenu.value.y = Math.max(8, Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8))
  document.querySelector<HTMLButtonElement>('.source-context-menu button')?.focus()
}
function commitVisibleSourceOrder(key: string, target: string) {
  const group = sourceGroups.value.find(group => group.cards.some(card => card.key === key))
  if (!group || !group.cards.some(card => card.key === target)) return
  const visible = group.cards.map(card => card.key)
  const reordered = reorderFileSourceIds(visible, key, target)
  commitSourceOrder(mergeVisibleSourceOrder(fileSourceCards.value.map(card => card.key), visible, reordered))
}
function moveSource(key: string, offset: number) {
  const cards = sourceGroups.value.find(group => group.cards.some(card => card.key === key))?.cards || []
  const index = cards.findIndex(card => card.key === key), target = index + offset
  if (index < 0 || target < 0 || target >= cards.length) return
  commitVisibleSourceOrder(key, cards[target].key)
}
const failedProviderIcons = ref(new Set<string>())
function markProviderIconFailed(key: string) { failedProviderIcons.value = new Set([...failedProviderIcons.value, key]) }
function openFileSource(card: typeof fileSourceCards.value[number]) { if (fileSourceReordering.value || sourceDragKey.value || sourceDragSuppressClick) return; if (!fileSourceSelection.value) { card.action(); return }; selectedFileSources.value = selectedFileSources.value.includes(card.key) ? selectedFileSources.value.filter(key => key !== card.key) : [...selectedFileSources.value, card.key] }

defineExpose({coverForKey:favoriteCover,openMenu:openFileCardMenu,openAdd:()=>{showAddFileSource.value=true}})
</script>
<template><Teleport v-if="toolbarReady&&!menusOnly&&!activeModulePage" :to="toolbarTarget||'body'" :disabled="!toolbarTarget"><div class="electron-files-toolbar"><button class="round-button" :aria-label="collectionMode === 'grid' ? t('mediaServer.listView') : t('mediaServer.gridView')" @click="collectionMode = collectionMode === 'grid' ? 'list' : 'grid'"><Grid2X2 v-if="collectionMode === 'grid'" :size="18"/><List v-else :size="18"/></button><a-dropdown trigger="click" position="br"><button class="round-button more-button" :aria-label="t('media.manager')"><Ellipsis :size="18"/><ChevronDown :size="10"/></button><template #content><FilesNameSortButton :descending="fileSourceDescending" :sort="ports.sort.value" manual @select="value=>ports.selectSort(value as import('../fileSorting').SourceSort)" @toggle="ports.toggleDirection"/>            <template v-if="section === 'files'">
              <a-doption class="unified-action-option server-root-option" @click="startSourceReordering"><template #icon><Move :size="14" /></template>{{ t('unified.sourceReorder') }}</a-doption>
              <a-doption class="unified-action-option server-root-option" @click="toggleFileSourceSelection"><template #icon><SquareCheck :size="14" /></template>{{ t('unified.selectItems') }}</a-doption>
              <a-doption class="unified-action-option server-root-option" disabled><template #icon><Star :size="14" /></template>{{ t('unified.addToFavorites') }}</a-doption>
              <a-doption class="unified-action-option server-root-option" disabled><template #icon><LockKeyhole :size="14" /></template>{{ t('unified.enablePasswordLock') }}</a-doption>
            </template>
</template></a-dropdown><button class="add-source file-source-add" @click="showAddFileSource=true"><Plus :size="16"/>{{t('unified.addSource')}}</button></div></Teleport>      <div v-if="!menusOnly&&section === 'files'" class="files-overview">
        <div v-if="activeModulePage" class="library-module-subpage">
          <div class="library-module-subpage-header">
            <button type="button" class="library-module-back" @click="activeModulePage=null"><ArrowLeft :size="15"/><span>{{t('libraryModules.back')}}</span></button>
            <div class="library-module-title-group">
              <h2>{{activeModulePage==='media'?t('libraryModules.mediaLibrary'):activeModulePage==='private'?t('libraryModules.privateSpace'):activeModulePage==='photos'?t('libraryModules.photoVideos'):activeModulePage==='network'?t('libraryModules.networkLinks'):activeModulePage==='video-notes'?t('libraryModules.videoNotes'):t('libraryModules.iptv')}}</h2>
              <p v-if="activeModulePage==='network'" class="library-module-subtitle">支持 HTTP / HTTPS / RTSP / RTMP 直链，输入 M3U / M3U8 地址自动切换为导入播放列表</p>
              <p v-else-if="activeModulePage==='iptv'" class="library-module-subtitle">M3U / M3U8</p>
              <p v-else-if="activeModulePage==='video-notes'" class="library-module-subtitle">查看并管理视频关键画面与时间点笔记</p>
            </div>
            <div class="library-module-toolbar">
              <template v-if="activeModulePage==='network'">
                <button v-if="directUrlSelecting && selectedDirectUrls.length" type="button" class="module-pill-danger" @click="deleteSelectedDirectUrls"><Trash2 :size="15"/><span>删除 ({{selectedDirectUrls.length}})</span></button>
                <button v-if="displayDirectUrls.length" type="button" class="round-button" :class="{'is-active':directUrlSelecting}" :aria-label="directUrlSelecting?'完成':'选择'" :title="directUrlSelecting?'完成':'选择'" @click="directUrlSelecting=!directUrlSelecting; if(!directUrlSelecting) selectedDirectUrls=[]"><SquareCheck :size="17"/></button>
                <button type="button" class="round-button" :aria-label="directUrlGrid?t('mediaServer.listView'):t('mediaServer.gridView')" :title="directUrlGrid?t('mediaServer.listView'):t('mediaServer.gridView')" @click="directUrlGrid=!directUrlGrid"><List v-if="directUrlGrid" :size="17"/><Grid2X2 v-else :size="17"/></button>
                <a-dropdown trigger="click" position="br">
                  <button type="button" class="round-button" aria-label="排序" title="排序"><ArrowUpDown :size="16"/></button>
                  <template #content>
                    <a-doption @click="directUrlSort='manual'">{{directUrlSort==='manual'?'✓ ':''}}默认排序</a-doption>
                    <a-doption @click="directUrlSort='name-asc'">{{directUrlSort==='name-asc'?'✓ ':''}}名称 A–Z</a-doption>
                    <a-doption @click="directUrlSort='name-desc'">{{directUrlSort==='name-desc'?'✓ ':''}}名称 Z–A</a-doption>
                  </template>
                </a-dropdown>
                <button type="button" class="round-button module-add-circle" aria-label="添加" title="添加" @click="addOrFocusDirectUrl"><Plus :size="17"/></button>
              </template>
              <template v-else-if="activeModulePage==='iptv'">
                <button v-if="iptvSelecting && selectedIptvKeys.length" type="button" class="module-pill-danger" @click="deleteSelectedIptvSources"><Trash2 :size="15"/><span>删除 ({{selectedIptvKeys.length}})</span></button>
                <button v-if="iptvModuleCards.length" type="button" class="round-button" :class="{'is-active':iptvSelecting}" :aria-label="iptvSelecting?'完成':'选择'" :title="iptvSelecting?'完成':'选择'" @click="iptvSelecting=!iptvSelecting; if(!iptvSelecting) selectedIptvKeys=[]"><SquareCheck :size="17"/></button>
                <button type="button" class="round-button" :aria-label="iptvGrid?t('mediaServer.listView'):t('mediaServer.gridView')" :title="iptvGrid?t('mediaServer.listView'):t('mediaServer.gridView')" @click="iptvGrid=!iptvGrid"><List v-if="iptvGrid" :size="17"/><Grid2X2 v-else :size="17"/></button>
                <a-dropdown trigger="click" position="br">
                  <button type="button" class="round-button" aria-label="排序" title="排序"><ArrowUpDown :size="16"/></button>
                  <template #content>
                    <a-doption @click="iptvSort='manual'">{{iptvSort==='manual'?'✓ ':''}}默认排序</a-doption>
                    <a-doption @click="iptvSort='name-asc'">{{iptvSort==='name-asc'?'✓ ':''}}名称 A–Z</a-doption>
                    <a-doption @click="iptvSort='name-desc'">{{iptvSort==='name-desc'?'✓ ':''}}名称 Z–A</a-doption>
                  </template>
                </a-dropdown>
                <button type="button" class="round-button" :class="{'module-add-circle':iptvModuleCards.length>0}" :aria-label="t('unified.addSource')" :title="t('unified.addSource')" @click="showAddFileSource=true"><Plus :size="17"/></button>
              </template>
            </div>
          </div>

          <section v-if="activeModulePage==='network'" class="library-module-body">
            <form class="module-url-composer" @submit.prevent="submitDirectUrl">
              <div class="module-url-input-wrap">
                <Link2 :size="16" class="module-url-icon" aria-hidden="true"/>
                <input ref="directUrlInputEl" v-model="directUrlInput" type="url" placeholder="https://example.com/video.mp4" aria-label="网络链接" :disabled="directUrlBusy" maxlength="4096"/>
              </div>
              <button type="submit" class="module-url-submit" :disabled="directUrlBusy || !directUrlInput.trim()">
                <ListVideo v-if="isPlaylistDirectUrl" :size="15" aria-hidden="true"/>
                <Play v-else :size="14" aria-hidden="true"/>
                <span>{{ isPlaylistDirectUrl ? (directUrlBusy ? '导入中…' : '导入播放列表') : '播放网址' }}</span>
              </button>
              <p v-if="directUrlError" class="module-url-error" role="alert">{{directUrlError}}</p>
            </form>

            <div v-if="!displayDirectUrls.length" class="module-empty-card">
              <Link2 :size="40" class="module-empty-icon"/>
              <h3>暂无常用链接</h3>
              <p>请在上方输入视频直链或 M3U / M3U8 播放列表地址</p>
            </div>
            <div v-else class="module-items-section">
              <div class="module-section-heading">
                <h3>{{t('libraryModules.networkLinks')}}</h3>
                <span>{{displayDirectUrls.length}} 项</span>
              </div>
              <div v-if="directUrlGrid" class="module-items-grid">
                <div v-for="url in displayDirectUrls" :key="url" class="module-grid-card" :class="{'is-selected':directUrlSelecting&&selectedDirectUrls.includes(url)}" @click="directUrlSelecting?toggleDirectUrlSelection(url):playSavedDirectUrl(url)">
                  <div class="module-grid-card-top">
                    <Link2 :size="20" class="module-item-accent-icon"/>
                    <CircleCheck v-if="directUrlSelecting&&selectedDirectUrls.includes(url)" :size="18" class="module-item-accent-icon"/>
                    <Circle v-else-if="directUrlSelecting" :size="18" class="module-item-muted-icon"/>
                    <button v-else type="button" class="module-row-action" aria-label="删除" title="删除" @click.stop="removeDirectUrl(url)"><Trash2 :size="13"/></button>
                  </div>
                  <strong :title="url">{{displayTitleForUrl(url)}}</strong>
                  <small :title="url">{{url}}</small>
                </div>
              </div>
              <div v-else class="module-items-list">
                <div v-for="url in displayDirectUrls" :key="url" class="module-list-row" :class="{'is-selected':directUrlSelecting&&selectedDirectUrls.includes(url)}">
                  <button type="button" class="module-list-main" @click="directUrlSelecting?toggleDirectUrlSelection(url):playSavedDirectUrl(url)">
                    <CircleCheck v-if="directUrlSelecting&&selectedDirectUrls.includes(url)" :size="18" class="module-item-accent-icon"/>
                    <Circle v-else-if="directUrlSelecting" :size="18" class="module-item-muted-icon"/>
                    <Play v-else :size="16" class="module-item-accent-icon"/>
                    <div class="module-list-copy">
                      <strong>{{displayTitleForUrl(url)}}</strong>
                      <small>{{url}}</small>
                    </div>
                  </button>
                  <button v-if="!directUrlSelecting" type="button" class="module-row-action" aria-label="删除" title="删除" @click="removeDirectUrl(url)"><Trash2 :size="14"/></button>
                </div>
              </div>
            </div>

            <div class="module-playlists-wrap">
              <SavedVideoPlaylists :source="{web:true}" embedded hide-web-import :refresh-key="networkPlaylistRefreshKey" />
            </div>
          </section>

          <section v-else-if="activeModulePage==='iptv'" class="library-module-body">
            <div v-if="!iptvModuleCards.length" class="module-empty-card">
              <Tv :size="42" class="module-empty-icon"/>
              <h3>{{t('libraryModules.emptyIPTV')}}</h3>
              <p>添加 M3U 或 M3U8 直播源后即可在此快速浏览与播放</p>
              <button type="button" class="module-primary-cta" @click="showAddFileSource=true"><Plus :size="15"/><span>添加 IPTV</span></button>
            </div>
            <div v-else-if="iptvGrid" class="module-items-grid">
              <div v-for="card in iptvModuleCards" :key="card.key" class="module-grid-card" :class="{'is-selected':iptvSelecting&&selectedIptvKeys.includes(card.key)}" @click="iptvSelecting?toggleIptvSelection(card.key):openFileSource(card)">
                <div class="module-grid-card-top">
                  <Tv :size="20" class="module-item-accent-icon"/>
                  <CircleCheck v-if="iptvSelecting&&selectedIptvKeys.includes(card.key)" :size="18" class="module-item-accent-icon"/>
                  <Circle v-else-if="iptvSelecting" :size="18" class="module-item-muted-icon"/>
                </div>
                <strong :title="card.title">{{card.title}}</strong>
                <small>{{card.sourceName || 'M3U / M3U8'}}</small>
              </div>
            </div>
            <div v-else class="module-items-list">
              <div v-for="card in iptvModuleCards" :key="card.key" class="module-list-row" :class="{'is-selected':iptvSelecting&&selectedIptvKeys.includes(card.key)}">
                <button type="button" class="module-list-main" @click="iptvSelecting?toggleIptvSelection(card.key):openFileSource(card)">
                  <CircleCheck v-if="iptvSelecting&&selectedIptvKeys.includes(card.key)" :size="18" class="module-item-accent-icon"/>
                  <Circle v-else-if="iptvSelecting" :size="18" class="module-item-muted-icon"/>
                  <Tv v-else :size="18" class="module-item-accent-icon"/>
                  <div class="module-list-copy">
                    <strong>{{card.title}}</strong>
                    <small>{{card.sourceName || 'M3U / M3U8'}}</small>
                  </div>
                </button>
                <button v-if="!iptvSelecting" type="button" class="module-row-action" :aria-label="t('filesOverview.more',{name:card.title})" @click="openFileCardMenu($event,card.key)"><Ellipsis :size="15"/></button>
              </div>
            </div>
          </section>

          <VideoNotesWorkspace v-else-if="activeModulePage==='video-notes'" />
          <template v-else-if="activeModulePage==='media'">
            <div v-if="!favoriteModuleCards.length" class="module-empty-card"><Folder :size="40" class="module-empty-icon"/><h3>{{t('libraryModules.emptyMedia')}}</h3></div>
            <div v-else class="file-source-browser" :class="{'file-source-list':collectionMode==='list'}">
              <div v-for="card in favoriteModuleCards" :key="card.key" class="file-source-shell">
                <button :data-source-key="card.key" class="file-source-card" data-tone="gold" @click="openFileSource(card)" @contextmenu.prevent="openFileCardMenu($event,card.key)">
                  <div class="file-source-art">
                    <img v-if="favoriteCover(card.key)" :src="favoriteCover(card.key)" alt="" draggable="false"/>
                    <component v-else :is="card.icon" :size="26"/>
                  </div>
                  <div class="file-source-copy"><strong :title="card.title">{{card.title}}</strong><small>{{card.sourceName}}</small></div>
                  <span class="file-source-tag">{{card.providerName||overviewLabel(card.category)}}</span>
                </button>
                <button class="file-source-more" :aria-label="t('filesOverview.more',{name:card.title})" @click="openFileCardMenu($event,card.key)"><Ellipsis :size="18"/></button>
              </div>
            </div>
          </template>
          <div v-else class="module-empty-card">
            <LockKeyhole v-if="activeModulePage==='private'" :size="40" class="module-empty-icon"/>
            <Film v-else :size="40" class="module-empty-icon"/>
            <h3>{{activeModulePage==='private'?t('libraryModules.emptyPrivate'):t('libraryModules.emptyPhotos')}}</h3>
            <button v-if="activeModulePage!=='private'" type="button" class="module-primary-cta" @click="showAddFileSource=true"><Plus :size="15"/><span>{{t('unified.addSource')}}</span></button>
          </div>
        </div>
        <template v-else>
        <nav class="source-filters" :aria-label="t('unified.files')">
          <button v-for="filter in sourceFilters" :key="filter.id" :aria-pressed="sourceFilter===filter.id" :class="{active:sourceFilter===filter.id}" @click="sourceFilter=filter.id">
            <component :is="filter.icon" :size="16" /><span>{{overviewLabel(filter.id)}}</span>
            <small>{{overviewCards.filter(card=>!card.favorite&&(filter.id==='all'||card.category===filter.id)).length}}</small>
          </button>
        </nav>
        <div v-if="fileSourceReordering" class="source-reorder-hint" role="status"><span>{{ t('unified.dragSourceHint') }}</span><button @click="finishSourceReordering">{{ t('unified.reorderDone') }}</button></div>
        <SourceEmptyState v-if="!overviewCards.length && !builtInModules.length" @add="showAddFileSource=true" />
        <div v-else-if="!sourceGroups.length && !(sourceFilter==='all'&&builtInModules.length)" class="source-filter-empty"><Cloud :size="36"/><h2>{{t('filesOverview.emptyFilter')}}</h2><p>{{t('filesOverview.emptyFilterHint')}}</p><button @click="showAddFileSource=true"><Plus :size="16"/>{{t('unified.addSource')}}</button></div>
        <section v-else-if="!sourceGroups.length && sourceFilter==='all' && builtInModules.length" class="source-overview-section">
          <div class="file-source-browser" :class="{'file-source-list':collectionMode==='list'}">
            <div v-for="item in builtInModules" :key="'builtin:'+item.id" class="file-source-shell">
              <button type="button" class="file-source-card" :data-tone="item.tone" @click="item.action()">
                <div class="file-source-art"><component :is="item.icon" class="library-builtin-icon" :size="26"/></div>
                <div class="file-source-copy"><strong>{{item.title}}</strong><small v-if="item.subtitle">{{item.subtitle}}</small></div>
                <span class="file-source-tag">{{item.tag}}</span>
              </button>
            </div>
          </div>
        </section>
        <section v-for="(group, groupIndex) in sourceGroups" :key="group.id" class="source-overview-section" :data-source-group="group.id">
          <header v-if="group.id==='favorites'" class="source-section-heading"><h2>{{overviewLabel(group.id)}} <span>{{group.cards.length}}</span></h2><p>{{t('filesOverview.favoriteHint')}}</p></header>
          <div class="file-source-browser" :class="{'file-source-list':collectionMode==='list','is-reordering':fileSourceReordering}">
            <template v-if="groupIndex===0 && sourceFilter==='all'">
              <div v-for="item in builtInModules" :key="'builtin:'+item.id" class="file-source-shell">
                <button type="button" class="file-source-card" :data-tone="item.tone" @click="item.action()">
                  <div class="file-source-art"><component :is="item.icon" class="library-builtin-icon" :size="26"/></div>
                  <div class="file-source-copy"><strong>{{item.title}}</strong><small v-if="item.subtitle">{{item.subtitle}}</small></div>
                  <span class="file-source-tag">{{item.tag}}</span>
                </button>
              </div>
            </template>
            <div v-for="card in group.cards" :key="card.key" class="file-source-shell">
              <button :data-source-key="card.key" class="file-source-card" :data-tone="card.favorite?'gold':card.category==='server'?'green':card.category==='cloud'?'blue':card.category==='network'?'cyan':'amber'" :style="sourceDragStyle(card.key)" :class="{ 'source-selected':fileSourceSelection&&selectedFileSources.includes(card.key),'source-dragging':sourceDragKey===card.key,'source-drop-target':sourceDropKey===card.key&&sourceDragKey!==card.key }" :aria-pressed="fileSourceSelection?selectedFileSources.includes(card.key):undefined" @pointerdown="fileSourceReordering&&startSourcePointer($event,card.key)" @keydown="fileSourceReordering&&sourceReorderKeydown($event,card.key)" @click="openFileSource(card)" @contextmenu.prevent="openFileCardMenu($event,card.key)">
                <div class="file-source-art">
                  <NetworkProtocolBadge v-if="networkProtocolBadgeLabel(card.providerIcon)" class="file-source-provider-icon" :label="networkProtocolBadgeLabel(card.providerIcon)!" />
                  <img v-else-if="card.providerIcon&&!failedProviderIcons.has(card.key)" class="file-source-provider-icon" :src="card.providerIcon" alt="" draggable="false" @error="markProviderIconFailed(card.key)"/>
                  <img v-else-if="card.favorite&&favoriteCover(card.key)" :src="favoriteCover(card.key)" alt="" draggable="false"/>
                  <MediaServerIcon v-else-if="card.server" :server="card.server" :size="30"/>
                  <HardDrive v-else-if="card.category==='local'&&!card.favorite" :size="26"/>
                  <component v-else :is="card.icon" :size="26"/>
                </div>
                <div class="file-source-copy"><strong :title="card.title">{{card.title}}</strong><small>{{card.favorite?card.sourceName:(card.category==='cloud'?overviewLabel(card.category):(card.providerName||overviewLabel(card.category)))}}</small><span v-if="!card.favorite" class="source-browse-link">{{t(card.category==='server'?'filesOverview.openLibrary':'filesOverview.browse')}}<ChevronRight :size="12"/></span></div>
                <span class="file-source-tag">{{card.favorite?card.sourceName:(card.providerName||overviewLabel(card.category))}}</span>
                <SquareCheck v-if="fileSourceSelection&&selectedFileSources.includes(card.key)" class="source-check" :size="20"/>
                <span v-else-if="fileSourceReordering" class="source-check"><Move :size="18"/></span>
              </button>
              <button v-if="!fileSourceSelection&&!fileSourceReordering" class="file-source-more" :aria-label="t('filesOverview.more',{name:card.title})" @click="openFileCardMenu($event,card.key)"><Ellipsis :size="18"/></button>
            </div>
          </div>
        </section>
        </template>
      </div>
      <div v-if="section === 'files' && fileSourceSelection" class="file-source-selection-bar">
        <span>{{ t('posterMenu.selectedCount', { count: selectedFileSources.length }) }}</span>
        <button @click="toggleAllFileSources"><SquareCheck :size="17" />{{ t(allFileSourcesSelected ? 'book.unselectAll' : 'scan.selectAll') }}</button>
        <button :disabled="!selectedFileSources.length" @click="startSourceReordering"><Move :size="17" />{{ t('unified.sourceReorder') }}</button>
        <button disabled :title="t('pan.unsupportedFeature')"><Eye :size="17" />{{ t('mediaServer.markWatched') }}</button>
        <button disabled :title="t('pan.unsupportedFeature')"><EyeOff :size="17" />{{ t('mediaServer.markUnwatched') }}</button>
        <button disabled :title="t('pan.unsupportedFeature')"><ListPlus :size="17" />{{ t('media.playlist') }}</button>
        <button disabled :title="t('pan.unsupportedFeature')"><GalleryVerticalEnd :size="17" />{{ t('unified.series') }}</button>
        <button :disabled="!selectedFileSources.length || selectedFileSources.some(key => key.startsWith('root:'))" class="danger" @click="deleteSelectedFileSource"><Trash2 :size="17" />{{ t('common.delete') }}</button>
        <button @click="toggleFileSourceSelection">{{ t('music.done') }}</button>
      </div>
<Teleport to="body">      <div v-if="serverFolderMenu" class="source-context-dismiss" @pointerdown="serverFolderMenu = undefined" @contextmenu.prevent="serverFolderMenu = undefined" @keydown.esc="serverFolderMenu = undefined">
        <div class="source-context-menu" :style="{ left: serverFolderMenu.x + 'px', top: serverFolderMenu.y + 'px' }" @pointerdown.stop>
          <!-- A series card in Favorites: play like a folder, toggle the account's favorite, choose a cover. -->
          <button role="menuitem" @click="serverPosterAction(serverFolderMenu.item, 'play'); serverFolderMenu = undefined"><Play :size="17" />{{ t('unified.play') }}</button>
          <button role="menuitem" @click="serverPosterAction(serverFolderMenu.item, 'loop'); serverFolderMenu = undefined"><RefreshCw :size="17" />{{ t('unified.loopPlay') }}</button>
          <button role="menuitem" @click="serverPosterAction(serverFolderMenu.item, 'shuffle'); serverFolderMenu = undefined"><Shuffle :size="17" />{{ t('unified.shufflePlay') }}</button>
          <button role="menuitem" @click="serverPosterAction(serverFolderMenu.item, 'favorite'); serverFolderMenu = undefined"><Star :size="17" />{{ t(serverFolderMenu.item.isFavorite === false ? 'mediaServer.addFavorite' : 'mediaServer.removeFavorite') }}</button>
          <button role="menuitem" @click="openFavoriteCoverDialog(serverFolderFavoriteKey(serverFolderMenu.item)); serverFolderMenu = undefined"><Image :size="17" />{{ t('unified.cover') }}</button>
        </div>
      </div>
      <div v-if="categoryMenu" class="source-context-dismiss" @pointerdown="categoryMenu = undefined" @contextmenu.prevent="categoryMenu = undefined" @keydown.esc="categoryMenu = undefined"><div class="source-context-menu" role="menu" :style="{ left: categoryMenu.x + 'px', top: categoryMenu.y + 'px' }" @pointerdown.stop>
        <template v-if="categoryMenu.favoriteCard && categoryMenu.route === 'library'">
          <button role="menuitem" @click="startFavoriteReordering"><Move :size="17" />{{ t('unified.sourceReorder') }}</button>
        </template>
        <LibraryObjectActions :route="categoryMenu.route" :hidden-on-home="!!sourceOverrides[categoryMenu.route]?.hiddenOnHome" @action="categoryMenu = undefined" />
      </div></div>
      <div v-if="sourceMenu" class="source-context-dismiss" @pointerdown="sourceMenu = null" @contextmenu.prevent="sourceMenu = null" @keydown.esc="sourceMenu = null">
        <div class="source-context-menu" role="menu" :style="{ left: sourceMenu.x + 'px', top: sourceMenu.y + 'px' }" @pointerdown.stop>
          <button v-for="option in contextOptions" :key="option.id" role="menuitem" @click="sourceAction(option.id)"><component :is="option.icon" :size="17" />{{ t(('unified.' + (option.id === 'reorder' ? 'sourceReorder' : option.id === 'removeRootFavorite' ? 'removeFavoriteFolder' : option.id)) as Parameters<typeof t>[0]) }}</button>
        </div>
      </div>
</Teleport><NativeFilesDialogs :ports="ports"/><AddFileSourceModal v-if="showAddFileSource" :visible="true" :device-name="ports.deviceName" :sources="ports.savedSources.value" @close="showAddFileSource=false" @connected="ports.refresh"/></template>
<style scoped>
.source-reorder-hint{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:16px;color:var(--bp-text-secondary);font-size:13px}
.source-reorder-hint button{background:transparent;border:0;color:var(--bp-brand-primary);font:inherit;cursor:pointer;padding:8px 12px}
.file-source-handle{display:flex;align-items:center;justify-content:center;min-width:40px;min-height:40px;cursor:grab;touch-action:none}
.file-source-handle:active,.is-reordering .file-source-card:active{cursor:grabbing}
.is-reordering:not(.file-source-list) .file-source-card{cursor:grab;animation:source-card-wiggle .24s ease-in-out infinite alternate;transform-origin:50% 55%}
.is-reordering:not(.file-source-list) .file-source-card:nth-child(even){animation-delay:-.12s}
.file-source-card.source-dragging{position:relative;z-index:10;opacity:1;animation:none!important;transition:none!important;pointer-events:none;cursor:grabbing;background:var(--bp-surface-canvas);box-shadow:var(--bp-elevation-overlay);border-radius:var(--bp-radius-md)}
.file-source-list .file-source-card{transition:transform .16s ease;user-select:none}
.file-source-card.source-drop-target .file-source-art{outline:2px solid var(--bp-brand-primary);outline-offset:3px}
@keyframes source-card-wiggle{from{transform:rotate(-.7deg)}to{transform:rotate(.7deg)}}
.file-source-browser.file-sources-empty{display:flex;align-items:stretch}.file-sources-empty>.source-empty-state{flex:1;min-height:0}
.file-source-browser{flex:1;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(var(--bp-grid-source-min),100%),1fr));align-content:start;gap:22px;padding:22px var(--bp-space-page-x)}.file-source-card{padding:0;border:0;background:transparent;color:var(--bp-text-primary);text-align:left}.file-source-art{position:relative;aspect-ratio:var(--bp-poster-ratio-portrait);border-radius:var(--bp-card-radius-md);background:var(--bp-surface-subtle);border:1px solid var(--bp-border-subtle);display:grid;place-items:center;color:var(--bp-brand-primary)}.file-source-art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit}.file-source-art input{position:absolute;top:8px;right:8px}.file-source-card strong{display:block;font-size:13px;margin-top:10px}.file-source-list{display:flex;flex-direction:column;padding:0 16px;gap:0}.file-source-list .file-source-card{display:flex;align-items:center;gap:16px;padding:16px;border-bottom:1px solid var(--bp-border-subtle)}.file-source-list .file-source-art{width:86px;height:129px;flex-shrink:0;border-radius:var(--bp-card-radius-sm)}.file-source-list strong{margin:0;font-size:var(--bp-type-body-strong-size)}.file-source-subtitle{display:block;margin-top:4px;font-size:var(--bp-type-supporting-size);font-weight:400;color:var(--bp-text-secondary)}.file-source-handle{margin-left:auto;color:var(--bp-text-secondary)}.file-source-add{background:var(--bp-brand-primary)!important;color:var(--bp-brand-on-primary)!important;border-radius:var(--bp-radius-pill)}
.file-source-art :deep(img.media-server-provider-icon) { position: static; inset: auto; object-fit: contain; border-radius: 0 }
.file-source-art img.file-source-provider-icon,.file-source-art .file-source-provider-icon{position:static;width:56px;height:56px;object-fit:contain;border-radius:0}
.file-source-list .file-source-art img.file-source-provider-icon,.file-source-list .file-source-art .file-source-provider-icon{width:28px;height:28px}
.file-source-selection-bar{position:fixed;right:20px;bottom:36px;z-index:var(--bp-z-sticky);display:flex;align-items:center;gap:16px;max-width:calc(100vw - 300px);padding:10px 14px;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-pill);background:var(--bp-surface-overlay);color:var(--bp-text-primary);box-shadow:var(--bp-elevation-overlay);overflow-x:auto;white-space:nowrap;font-size:var(--bp-type-supporting-size)}
.file-source-selection-bar button{display:flex;align-items:center;gap:6px;padding:0;border:0;background:transparent;color:inherit;cursor:pointer;font-size:var(--bp-type-supporting-size);white-space:nowrap}.file-source-selection-bar button svg{color:var(--bp-brand-primary)}.file-source-selection-bar button:disabled{opacity:var(--bp-disabled-opacity);cursor:not-allowed}.file-source-selection-bar .danger svg{color:var(--bp-status-danger)}.file-source-card.source-selected .file-source-art{background:var(--bp-brand-tint)!important;outline:2px solid var(--bp-brand-primary)}.file-source-card.source-selected input{accent-color:var(--bp-brand-primary)}.file-source-browser:has(+ .file-source-selection-bar){padding-bottom:90px}
.source-context-dismiss{position:fixed;inset:0;z-index:var(--bp-z-menu)}
.source-context-menu{position:absolute;min-width:196px;padding:6px;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-md);background:var(--bp-surface-overlay);box-shadow:var(--bp-elevation-overlay);color:var(--bp-text-primary)}
.source-context-menu button{display:flex;align-items:center;gap:8px;width:100%;min-height:34px;padding:0 12px;border:0;border-radius:var(--bp-radius-sm);background:transparent;color:inherit;font-size:var(--bp-type-body-size);cursor:pointer;text-align:left}
.source-context-menu button svg{color:var(--bp-text-secondary);flex-shrink:0}.source-context-menu button:hover,.source-context-menu button:focus-visible{background:var(--bp-surface-hover)}.source-context-menu button:hover svg{color:var(--bp-brand-primary)}
.round-button{display:grid;place-items:center;border:1px solid var(--bp-border-subtle);background:var(--bp-surface-subtle);border-radius:var(--bp-radius-pill);width:34px;height:34px;flex-shrink:0}
.add-source{display:inline-flex;align-items:center;gap:6px;height:var(--bp-btn-md);border:0;border-radius:var(--bp-radius-pill);padding:0 14px;background:var(--bp-brand-primary);color:var(--bp-brand-on-primary);font-weight:var(--bp-weight-semibold)}
.more-button{display:flex;align-items:center;justify-content:center;gap:2px;width:48px;border-radius:var(--bp-radius-pill)}
.electron-files-toolbar{display:flex;align-items:center;gap:12px}
</style>

<style scoped>
.files-overview{flex:1;min-height:0;overflow:auto;padding:8px var(--bp-space-page-x) 44px;container-type:inline-size}
.source-filters{display:flex;gap:6px;flex-wrap:wrap;padding:8px 0 24px;align-items:center}
.source-filters button{display:flex;align-items:center;gap:7px;border:1px solid transparent;background:transparent;color:var(--bp-text-secondary);padding:8px 12px;border-radius:var(--bp-radius-sm);cursor:pointer;font-size:13px;white-space:nowrap}
.source-filters button:hover{background:var(--bp-surface-hover)}
.source-filters button.active{background:var(--bp-brand-tint);color:var(--bp-brand-primary);border-color:color-mix(in srgb,var(--bp-brand-primary) 24%,transparent);font-weight:var(--bp-weight-semibold)}
.source-filters small{font-size:11px;opacity:.7;font-variant-numeric:tabular-nums}
.source-overview-section+.source-overview-section{margin-top:32px}
.source-section-heading{display:flex;align-items:baseline;gap:18px;margin-bottom:14px;flex-wrap:wrap}
.source-section-heading h2{font-size:var(--bp-type-section-title-size);line-height:var(--bp-type-section-title-lh);font-weight:var(--bp-weight-semibold);margin:0;color:var(--bp-text-primary)}
.source-section-heading h2 span{font-size:var(--bp-type-supporting-size);font-weight:400;color:var(--bp-text-secondary);margin-left:6px}
.source-section-heading p{font-size:var(--bp-type-supporting-size);color:var(--bp-text-secondary);margin:0}
.files-overview .file-source-browser{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(220px,100%),1fr));gap:12px;padding:0;overflow:visible}
.files-overview .file-source-list{display:flex;flex-direction:column;gap:0;padding:0}
.file-source-shell{position:relative;min-width:0}
.files-overview .file-source-card{position:relative;width:100%;min-height:102px;display:flex;flex-direction:column;justify-content:space-between;align-items:stretch;gap:10px;box-sizing:border-box;padding:14px 16px;border:1px solid var(--bp-border-subtle);border-radius:16px;background:var(--bp-surface-elevated);color:var(--bp-text-primary);text-align:left;cursor:pointer;transition:background .15s,border-color .15s,filter .15s}
.files-overview .file-source-card[data-tone="amber"]{background:color-mix(in srgb,#eab308 13%,var(--bp-surface-elevated))}
.files-overview .file-source-card[data-tone="blue"]{background:color-mix(in srgb,#60a5fa 13%,var(--bp-surface-elevated))}
.files-overview .file-source-card[data-tone="gold"]{background:color-mix(in srgb,#facc15 11%,var(--bp-surface-elevated))}
.files-overview .file-source-card[data-tone="green"]{background:color-mix(in srgb,#34d399 12%,var(--bp-surface-elevated))}
.files-overview .file-source-card[data-tone="cyan"]{background:color-mix(in srgb,#38bdf8 12%,var(--bp-surface-elevated))}
.files-overview .file-source-card[data-tone="indigo"]{background:color-mix(in srgb,#818cf8 13%,var(--bp-surface-elevated))}
.files-overview .file-source-card[data-tone="purple"]{background:color-mix(in srgb,#a78bfa 13%,var(--bp-surface-elevated))}
.files-overview .file-source-card[data-tone="amber"] .library-builtin-icon{color:#eab308}
.files-overview .file-source-card[data-tone="blue"] .library-builtin-icon{color:#60a5fa}
.files-overview .file-source-card[data-tone="gold"] .library-builtin-icon{color:#facc15}
.files-overview .file-source-card[data-tone="green"] .library-builtin-icon{color:#34d399}
.files-overview .file-source-card[data-tone="cyan"] .library-builtin-icon{color:#38bdf8}
.files-overview .file-source-card[data-tone="indigo"] .library-builtin-icon{color:#818cf8}
.files-overview .file-source-card[data-tone="purple"] .library-builtin-icon{color:#a78bfa}
.files-overview .file-source-card:hover{border-color:var(--bp-border-strong);filter:brightness(1.04)}
.files-overview .file-source-card:focus-visible,.file-source-more:focus-visible,.source-filters button:focus-visible{outline:var(--bp-stroke-focus) solid var(--bp-border-focus);outline-offset:2px}
.files-overview .file-source-art{position:absolute;top:14px;right:14px;flex-shrink:0;width:36px;height:36px;aspect-ratio:1;border:0;border-radius:8px;background:transparent;color:var(--bp-brand-primary);display:grid;place-items:center;overflow:hidden}
.files-overview .file-source-art img.file-source-provider-icon,.files-overview .file-source-art .file-source-provider-icon{position:static;width:30px;height:30px;object-fit:contain;border-radius:0}
.file-source-copy{min-width:0;flex:1;padding-right:44px}
.files-overview .file-source-copy strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;line-height:1.3;font-weight:600;margin:0}
.file-source-copy small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--bp-text-secondary);margin-top:3px}
.files-overview .file-source-tag{font-size:11px;color:var(--bp-text-tertiary);margin-top:8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.source-browse-link{display:none;align-items:center;gap:3px;font-size:var(--bp-type-caption-size);color:var(--bp-brand-primary);margin-top:6px}
.file-source-more{position:absolute;right:8px;bottom:8px;width:28px;height:28px;border:0;border-radius:var(--bp-radius-xs);display:grid;place-items:center;background:transparent;color:var(--bp-text-secondary);cursor:pointer}
.file-source-more:hover{background:var(--bp-surface-hover);color:var(--bp-text-primary)}
.files-overview .file-source-list .file-source-card{flex-direction:row;align-items:center;justify-content:flex-start;min-height:112px;gap:16px;padding:10px 44px 10px 0;border:0;border-bottom:1px solid var(--bp-border-subtle);border-radius:0;background:transparent;filter:none}
.files-overview .file-source-list .file-source-card:hover{background:var(--bp-surface-hover)}
.files-overview .file-source-list .file-source-art{position:relative;top:auto;right:auto;width:62px;height:92px;aspect-ratio:auto;border:1px solid var(--bp-border-subtle);border-radius:10px;background:var(--bp-surface-elevated)}
.files-overview .file-source-list .file-source-card[data-tone="amber"] .file-source-art{background:color-mix(in srgb,#eab308 13%,var(--bp-surface-elevated))}
.files-overview .file-source-list .file-source-card[data-tone="blue"] .file-source-art{background:color-mix(in srgb,#60a5fa 13%,var(--bp-surface-elevated))}
.files-overview .file-source-list .file-source-card[data-tone="gold"] .file-source-art{background:color-mix(in srgb,#facc15 11%,var(--bp-surface-elevated))}
.files-overview .file-source-list .file-source-card[data-tone="green"] .file-source-art{background:color-mix(in srgb,#34d399 12%,var(--bp-surface-elevated))}
.files-overview .file-source-list .file-source-card[data-tone="cyan"] .file-source-art{background:color-mix(in srgb,#38bdf8 12%,var(--bp-surface-elevated))}
.files-overview .file-source-list .file-source-card[data-tone="indigo"] .file-source-art{background:color-mix(in srgb,#818cf8 13%,var(--bp-surface-elevated))}
.files-overview .file-source-list .file-source-card[data-tone="purple"] .file-source-art{background:color-mix(in srgb,#a78bfa 13%,var(--bp-surface-elevated))}
.files-overview .file-source-list .file-source-copy{padding-right:0}
.files-overview .file-source-list .source-browse-link{display:flex}
.files-overview .file-source-list .file-source-tag{display:none}
.files-overview .file-source-list .file-source-more{top:50%;bottom:auto;transform:translateY(-50%)}
.files-overview .source-selected{border-color:var(--bp-brand-primary);background:var(--bp-brand-tint)}
.files-overview .source-selected .file-source-art{outline:0;background:var(--bp-surface-subtle)!important}
.source-check{position:absolute;right:15px;top:16px;color:var(--bp-brand-primary)}
.source-filter-empty{display:flex;flex-direction:column;align-items:center;padding:64px 16px;color:var(--bp-text-secondary);text-align:center}
.source-filter-empty h2{font-size:var(--bp-type-section-title-size);color:var(--bp-text-primary);margin:16px 0 6px}
.source-filter-empty p{font-size:var(--bp-type-supporting-size);margin:0 0 20px}
.source-filter-empty button{display:flex;align-items:center;gap:7px;background:var(--bp-brand-primary);color:var(--bp-brand-on-primary);border:0;border-radius:var(--bp-radius-pill);height:var(--bp-btn-md);padding:0 16px;font-weight:var(--bp-weight-semibold);cursor:pointer}
@media(max-width:800px){.files-overview{padding-inline:18px}.source-filters button{padding:8px}.source-section-heading{gap:6px}}
.library-builtin-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(220px,100%),1fr));gap:12px;padding:8px 0 18px}
.library-builtin-list{display:flex;flex-direction:column;gap:0;padding:0 0 12px}
.library-builtin-list .library-builtin-card{flex-direction:row;align-items:center;justify-content:flex-start;min-height:112px;padding:10px 0;gap:16px;border:0;border-bottom:1px solid var(--bp-border-subtle);border-radius:0;background:transparent!important;filter:none}
.library-builtin-list .library-builtin-card:hover{background:var(--bp-surface-hover)!important}
.library-builtin-list .library-builtin-head{flex:1;flex-direction:row-reverse;justify-content:flex-end;align-items:center;gap:16px}
.library-builtin-list .library-builtin-art{width:62px;height:92px;border-radius:10px;border:1px solid var(--bp-border-subtle);background:var(--bp-surface-elevated);display:grid;place-items:center;flex-shrink:0}
.library-builtin-list .library-builtin-card[data-tone="amber"] .library-builtin-art{background:color-mix(in srgb,#eab308 13%,var(--bp-surface-elevated))}
.library-builtin-list .library-builtin-card[data-tone="blue"] .library-builtin-art{background:color-mix(in srgb,#60a5fa 13%,var(--bp-surface-elevated))}
.library-builtin-list .library-builtin-card[data-tone="gold"] .library-builtin-art{background:color-mix(in srgb,#facc15 11%,var(--bp-surface-elevated))}
.library-builtin-list .library-builtin-card[data-tone="green"] .library-builtin-art{background:color-mix(in srgb,#34d399 12%,var(--bp-surface-elevated))}
.library-builtin-list .library-builtin-card[data-tone="cyan"] .library-builtin-art{background:color-mix(in srgb,#38bdf8 12%,var(--bp-surface-elevated))}
.library-builtin-list .library-builtin-card[data-tone="indigo"] .library-builtin-art{background:color-mix(in srgb,#818cf8 13%,var(--bp-surface-elevated))}
.library-builtin-list .library-builtin-card[data-tone="purple"] .library-builtin-art{background:color-mix(in srgb,#a78bfa 13%,var(--bp-surface-elevated))}
.library-builtin-list .library-builtin-tag{display:none}
.library-builtin-art{display:grid;place-items:center;flex-shrink:0}
.library-builtin-card{display:flex;flex-direction:column;justify-content:space-between;min-height:102px;padding:14px 16px;border-radius:16px;border:1px solid var(--bp-border-subtle);background:var(--bp-surface-elevated);color:var(--bp-text-primary);text-align:left;cursor:pointer;transition:transform .14s ease,border-color .14s ease,filter .14s ease}
.library-builtin-card:hover{border-color:var(--bp-border-strong);filter:brightness(1.05)}
.library-builtin-card[data-tone="amber"]{background:color-mix(in srgb,#eab308 13%,var(--bp-surface-elevated))}
.library-builtin-card[data-tone="blue"]{background:color-mix(in srgb,#60a5fa 13%,var(--bp-surface-elevated))}
.library-builtin-card[data-tone="gold"]{background:color-mix(in srgb,#facc15 11%,var(--bp-surface-elevated))}
.library-builtin-card[data-tone="green"]{background:color-mix(in srgb,#34d399 12%,var(--bp-surface-elevated))}
.library-builtin-card[data-tone="cyan"]{background:color-mix(in srgb,#38bdf8 12%,var(--bp-surface-elevated))}
.library-builtin-card[data-tone="indigo"]{background:color-mix(in srgb,#818cf8 13%,var(--bp-surface-elevated))}
.library-builtin-card[data-tone="purple"]{background:color-mix(in srgb,#a78bfa 13%,var(--bp-surface-elevated))}
.library-builtin-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.library-builtin-copy{min-width:0}
.library-builtin-copy strong{display:block;font-size:15px;font-weight:600;color:var(--bp-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.library-builtin-copy small{display:block;margin-top:3px;font-size:12px;color:var(--bp-text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.library-builtin-icon{flex-shrink:0;color:var(--bp-brand-primary)}
.library-builtin-card[data-tone="amber"] .library-builtin-icon{color:#eab308}
.library-builtin-card[data-tone="blue"] .library-builtin-icon{color:#60a5fa}
.library-builtin-card[data-tone="gold"] .library-builtin-icon{color:#facc15}
.library-builtin-card[data-tone="green"] .library-builtin-icon{color:#34d399}
.library-builtin-card[data-tone="cyan"] .library-builtin-icon{color:#38bdf8}
.library-builtin-card[data-tone="indigo"] .library-builtin-icon{color:#818cf8}
.library-builtin-card[data-tone="purple"] .library-builtin-icon{color:#a78bfa}
.library-builtin-tag{font-size:11px;color:var(--bp-text-tertiary);margin-top:12px}
.library-module-subpage{max-width:980px;margin:0 auto;padding:8px 0 36px}
.library-module-subpage-header{display:flex;align-items:center;gap:14px;padding:10px 0 22px;flex-wrap:wrap}
.library-module-title-group{flex:1;min-width:180px}
.library-module-subpage-header h2{margin:0;font-size:24px;line-height:1.25;font-weight:700;color:var(--bp-text-primary)}
.library-module-subtitle{margin:4px 0 0;font-size:13px;color:var(--bp-text-secondary)}
.library-module-toolbar{display:flex;align-items:center;gap:8px;flex-shrink:0}
.library-module-back{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border-radius:var(--bp-radius-pill);border:1px solid var(--bp-border-subtle);background:var(--bp-surface-elevated);color:var(--bp-text-primary);font-size:13px;cursor:pointer}
.library-module-back:hover{border-color:var(--bp-border-strong);background:var(--bp-surface-hover)}
.round-button.is-active{border-color:var(--bp-brand-primary);background:var(--bp-brand-tint);color:var(--bp-brand-primary)}
.module-add-circle{background:var(--bp-brand-primary)!important;border-color:var(--bp-brand-primary)!important;color:var(--bp-brand-on-primary)!important}
.module-pill-danger{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 14px;border:0;border-radius:var(--bp-radius-pill);background:var(--bp-status-danger,#ef4444);color:#fff;font-size:13px;font-weight:600;cursor:pointer}
.library-module-body{display:flex;flex-direction:column;gap:20px}
.module-url-composer{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;padding:16px;border:1px solid var(--bp-border-subtle);border-radius:16px;background:var(--bp-surface-elevated)}
.module-url-input-wrap{display:flex;align-items:center;gap:10px;height:42px;padding:0 14px;border:1px solid var(--bp-border-subtle);border-radius:10px;background:var(--bp-surface-subtle)}
.module-url-input-wrap:focus-within{border-color:var(--bp-brand-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--bp-brand-primary) 22%,transparent)}
.module-url-icon{flex-shrink:0;color:var(--bp-text-secondary)}
.module-url-input-wrap input{flex:1;min-width:0;height:100%;border:0;outline:none;background:transparent;color:var(--bp-text-primary);font-size:14px}
.module-url-submit{display:inline-flex;align-items:center;gap:6px;height:42px;padding:0 18px;border:0;border-radius:10px;background:var(--bp-brand-primary);color:var(--bp-brand-on-primary);font-size:14px;font-weight:600;white-space:nowrap;cursor:pointer}
.module-url-submit:disabled{opacity:var(--bp-disabled-opacity);cursor:default}
.module-url-error{grid-column:1/-1;margin:0;padding:8px 12px;border-radius:8px;background:color-mix(in srgb,var(--bp-status-danger,#ef4444) 12%,transparent);color:var(--bp-status-danger,#ef4444);font-size:13px}
.module-empty-card{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:56px 24px;border:1px solid var(--bp-border-subtle);border-radius:16px;background:var(--bp-surface-elevated);text-align:center}
.module-empty-icon{color:var(--bp-brand-primary);opacity:.9;margin-bottom:4px}
.module-empty-card h3{margin:0;font-size:17px;font-weight:600;color:var(--bp-text-primary)}
.module-empty-card p{margin:0;max-width:460px;font-size:13px;color:var(--bp-text-secondary)}
.module-primary-cta{display:inline-flex;align-items:center;gap:6px;margin-top:8px;height:36px;padding:0 18px;border:0;border-radius:var(--bp-radius-pill);background:var(--bp-brand-primary);color:var(--bp-brand-on-primary);font-size:13px;font-weight:600;cursor:pointer}
.module-items-section{display:flex;flex-direction:column;gap:10px}
.module-section-heading{display:flex;align-items:baseline;gap:8px;padding:0 2px}
.module-section-heading h3{margin:0;font-size:16px;font-weight:600;color:var(--bp-text-primary)}
.module-section-heading span{font-size:12px;color:var(--bp-text-secondary)}
.module-items-list{border:1px solid var(--bp-border-subtle);border-radius:14px;background:var(--bp-surface-elevated);overflow:hidden}
.module-list-row{display:flex;align-items:center;gap:10px;padding:8px 14px;transition:background .12s}
.module-list-row+.module-list-row{border-top:1px solid var(--bp-border-subtle)}
.module-list-row:hover{background:var(--bp-surface-hover)}
.module-list-row.is-selected{background:var(--bp-brand-tint)}
.module-list-main{flex:1;min-width:0;display:flex;align-items:center;gap:12px;padding:4px 0;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer}
.module-list-copy{min-width:0;display:flex;flex-direction:column;gap:2px}
.module-list-copy strong{font-size:14px;font-weight:500;color:var(--bp-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.module-list-copy small{font-size:12px;color:var(--bp-text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.module-item-accent-icon{flex-shrink:0;color:var(--bp-brand-primary)}
.module-item-muted-icon{flex-shrink:0;color:var(--bp-text-secondary)}
.module-row-action{width:30px;height:30px;border:0;border-radius:var(--bp-radius-pill);display:grid;place-items:center;background:var(--bp-surface-subtle);color:var(--bp-text-secondary);cursor:pointer;flex-shrink:0}
.module-row-action:hover{color:var(--bp-text-primary);background:var(--bp-surface-hover)}
.module-items-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px}
.module-grid-card{display:flex;flex-direction:column;gap:8px;padding:16px;border:1px solid var(--bp-border-subtle);border-radius:14px;background:var(--bp-surface-elevated);cursor:pointer;transition:border-color .14s,background .14s;min-width:0}
.module-grid-card:hover{border-color:var(--bp-border-strong);background:var(--bp-surface-hover)}
.module-grid-card.is-selected{border-color:var(--bp-brand-primary);background:var(--bp-brand-tint)}
.module-grid-card-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:4px}
.module-grid-card strong{font-size:14px;font-weight:600;color:var(--bp-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.module-grid-card small{font-size:12px;color:var(--bp-text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.module-playlists-wrap{margin-top:4px}
</style>
