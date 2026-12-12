<script setup lang="ts">
import {fileView} from '@/features/media/openMedia'
import {isDocumentInsightFile} from '@/features/media/electron/services/documents/insight'
import {computed,ref,onMounted,onUnmounted,watch} from 'vue'
import {Play,RefreshCw,Shuffle,Star,SquareCheck,Share2,Download,Pencil,Eye,Bookmark,ListPlus,Library,Trash2,Sparkles,FileText} from 'lucide-vue-next'
import LocalMediaFileCard from './LocalMediaFileCard.vue'
import FileBrowserCard from './FileBrowserCard.vue'
import {t} from './i18n'
import {useFileSelection} from '../adapters/fileSelection'
import {useDirectoryWindow} from '../adapters/directoryWindow'
import type {VideoItem} from '@/features/library/catalog'
export interface BrowserFile{file_id:string;drive_id:string;name:string;isDir:boolean;category:string;icon?:string;thumbnail?:string;media_duration?:number;media_height?:number;size:number;sizeStr?:string;timeStr?:string;path?:string}
const props=withDefaults(defineProps<{files:BrowserFile[];media:Map<string,VideoItem>;posters:Map<string,string>;selected:string[];favoriteIds:string[];unifiedFiles?:boolean;favoriteBrowse?:boolean;browseMode?:'grid'|'list';browseSelection?:boolean;descending?:boolean}>(),{unifiedFiles:true})
const emit=defineEmits<{enterFolder:[file:BrowserFile];fileAction:[action:string,file:BrowserFile];openMedia:[item:VideoItem];openFile:[file:BrowserFile];select:[ids:string[]]}>()
const browseMode=computed(()=>props.browseMode)
const browserItems=computed(()=>props.favoriteBrowse ? props.files.filter(file=>file.isDir||file.category==='video'||fileView(file.name)) : props.files)
const deferArtwork = computed(() => browserItems.value.length > 80)
const directoryGrid = ref<HTMLElement>()
const { rendered, updateFocus, handleTab } = useDirectoryWindow(
  directoryGrid, browserItems, computed(() => browseMode.value === 'list'), deferArtwork,
)
const browserMedia=computed(()=>props.media),browserPosters=computed(()=>props.posters),browserSeasonLabels=computed(()=>new Map<string,string>())
function browserMetadata(id: string) {
  const item = props.media.get(id)
  return item && { title: item.name, rating: item.rating, year: item.year, certification: item.certification, overview: item.overview }
}
const selectedFiles=computed({get:()=>props.selected,set:ids=>emit('select',ids)})
const fileSelection=useFileSelection(browserItems,selectedFiles)
const selectedIds = computed(() => new Set(props.selected))
const mediaPanFileStore={get ListSelected(){return selectedIds.value},get ListFocusKey(){return fileSelection.focus.value},set ListFocusKey(value:string){fileSelection.focus.value=value},mMouseSelect:fileSelection.mouse,GetSelectedFirst(){return props.files.find(file=>selectedIds.value.has(file.file_id))}}
const browserTree={user_id:''},library={get folders(){return props.files.filter(file=>props.favoriteIds.includes(file.file_id)).map(file=>({userId:'',driveId:file.drive_id,fileId:file.file_id,isFavorite:true,isDriveRootFavorite:true}))}}
const localFileWatched=(file:BrowserFile)=>!!props.media.get(file.file_id)?.watched
const toggleLocalFileWatched=(file:BrowserFile)=>emit('fileAction','watched',file)
const isFileSourceRoot=(file:BrowserFile)=>['','/','0','root','quark_root','baidu_root'].includes(file.file_id)
const fileInContinueWatching=computed(()=>{const item=menuFile.value&&props.media.get(menuFile.value.file_id);return !!item&&!item.continueHidden&&((item.progress||0)>0||item.continueAdded)})
const browserSubtitle=(file:BrowserFile)=>props.media.get(file.file_id)?.overview||[file.timeStr,file.sizeStr].filter(Boolean).join(' - ')
const menuOpenFile=(file:BrowserFile)=>emit('openFile',file)
const menuFile = ref<BrowserFile>()
let menuTriggerElement: HTMLElement | null = null
const closeFileMenu = (event: Event) => {
  if (event instanceof KeyboardEvent ? event.key === 'Escape' : !(event.target as HTMLElement)?.closest('.file-browser-context-menu')) {
    if (menuFile.value) {
      menuFile.value = undefined
      if (menuTriggerElement?.isConnected) {
        menuTriggerElement.focus({ preventScroll: true })
      }
      menuTriggerElement = null
    }
  }
}
onMounted(() => { document.addEventListener('keydown', closeFileMenu); document.addEventListener('click', closeFileMenu) })
onUnmounted(() => { document.removeEventListener('keydown', closeFileMenu); document.removeEventListener('click', closeFileMenu) })
const menuPosition = ref({ x: 0, y: 0 })
const openFileMenu = (event: MouseEvent, file: BrowserFile) => {
  menuFile.value = file
  menuTriggerElement = (event.currentTarget as HTMLElement) || (event.target as HTMLElement)?.closest('[tabindex], button')
  const maxX = typeof window !== 'undefined' ? window.innerWidth - 190 : 800
  const maxY = typeof window !== 'undefined' ? window.innerHeight - 340 : 600
  menuPosition.value = {
    x: Math.max(8, Math.min(event.clientX, maxX)),
    y: Math.max(8, Math.min(event.clientY, maxY))
  }
}
function onContextMenuKeydown(event: KeyboardEvent) {
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    const container = event.currentTarget as HTMLElement
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    if (!buttons.length) return
    event.preventDefault()
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const nextIndex = event.key === 'Home' ? 0
      : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
    buttons[nextIndex]?.focus()
  }
}
const fileMenuActions = computed<Array<{ id: string; icon: typeof Play; label: Parameters<typeof t>[0]; disabled?: boolean }>>(() => !menuFile.value ? [] : menuFile.value.isDir ? [
  { id: 'play', icon: Play, label: 'unified.play' }, { id: 'loop', icon: RefreshCw, label: 'unified.loopPlay' }, { id: 'shuffle', icon: Shuffle, label: 'unified.shufflePlay' }, { id: 'favorite', icon: Star, label: library.folders.some(folder => folder.userId === browserTree.user_id && folder.driveId === menuFile.value?.drive_id && folder.fileId === menuFile.value?.file_id && folder.isFavorite !== false && (!isFileSourceRoot(menuFile.value!) || folder.isDriveRootFavorite)) ? 'unified.removeFavoriteFolder' : 'unified.addToFavorites' }
] : [
  ...(!menuFile.value.isDir&&/\.pdf$/i.test(menuFile.value.name)?[{id:'pdf-tools',icon:FileText,label:'file.pdfTools' as const}]:[]),
  ...(isDocumentInsightFile(menuFile.value) ? [{id:'document-ai',icon:Sparkles,label:'file.analyzeWithAi' as const}] : []),
  { id: 'play', icon: Play, label: 'unified.play' }, { id: 'loop', icon: RefreshCw, label: 'unified.loopPlay' }, { id: 'select', icon: SquareCheck, label: 'unified.selectItems' }, { id: 'rating', icon: Star, label: 'media.rating' },
  { id: 'share', icon: Share2, label: 'fileContext.share' }, { id: 'download', icon: Download, label: 'fileContext.download', disabled: menuFile.value.drive_id === 'local' },
  { id: 'metadata', icon: Pencil, label: 'fileContext.editMetadata' }, { id: 'watched', icon: Eye, label: localFileWatched(menuFile.value!) ? 'mediaServer.markUnwatched' : 'mediaServer.markWatched' },
  { id: 'continue', icon: Bookmark, label: fileInContinueWatching.value ? 'fileContext.removeContinue' : 'fileContext.continue' }, { id: 'playlist', icon: ListPlus, label: 'media.playlist' }, { id: 'series', icon: Library, label: 'fileContext.series' }, { id: 'delete', icon: Trash2, label: 'common.delete', disabled: true }
])
const runFileAction = (action: string) => { const file = menuFile.value; menuFile.value = undefined; if (!file) return; if (action === 'select') handleSelect(file.file_id, undefined, true); else if (action === 'watched') toggleLocalFileWatched(file); else emit('fileAction', action, file) }
const handleSelect = (file_id: string, event?: MouseEvent | KeyboardEvent, isCtrl = false) => {
  mediaPanFileStore.mMouseSelect(file_id, event?.ctrlKey || event?.metaKey || isCtrl, !!event?.shiftKey)
  if (!mediaPanFileStore.ListSelected.has(file_id)) mediaPanFileStore.ListFocusKey = ''
}

const handleOpenFile = (file: BrowserFile | undefined) => {
  if (!file) file = mediaPanFileStore.GetSelectedFirst()
  if (!file) return

  if (file.isDir) {
    emit('enterFolder', file)
    return
  }

  const media = browserMedia.value.get(file.file_id)
  if (props.unifiedFiles && !props.browseSelection && media && (props.favoriteBrowse || file.drive_id === 'local')) {
    emit('openMedia', media)
    return
  }

  // 只有文件才执行打开操作
  if (!mediaPanFileStore.ListSelected.has(file.file_id)) {
    mediaPanFileStore.mMouseSelect(file.file_id, false, false)
  }

  // 简化的文件打开逻辑
  menuOpenFile(file)
}


</script>
<template>
  <div class="media-pan-right">
    <div v-if="props.unifiedFiles" ref="directoryGrid" class="folder-browser"
      :class="{ 'folder-browser-list': browseMode === 'list', 'folder-browser-windowed': deferArtwork }"
      :data-directory-count="browserItems.length"
      @focusin="updateFocus($event.target)" @focusout="updateFocus($event.relatedTarget)" @keydown.tab="handleTab"
    >
      <template v-for="entry in rendered" :key="entry.key">
        <div v-if="entry.kind === 'spacer'" class="folder-browser-spacer" aria-hidden="true" :style="{ height: entry.height + 'px' }" />
        <template v-else>
          <LocalMediaFileCard v-if="entry.file.drive_id === 'local'"
            portrait-list :data-directory-index="entry.index" :defer-artwork="deferArtwork"
            :video="entry.file.category === 'video'" :season-label="browserSeasonLabels.get(entry.file.file_id)"
            :name="entry.file.isDir ? entry.file.name : browserMedia.get(entry.file.file_id)?.name || entry.file.name"
            :metadata="browserMetadata(entry.file.file_id)" :path="entry.file.file_id"
            :thumbnail="browserPosters.get(entry.file.file_id) || entry.file.thumbnail"
            :duration="entry.file.media_duration" :height="entry.file.media_height" :directory="entry.file.isDir"
            :mode="browseMode" :selection="props.browseSelection" :selected="mediaPanFileStore.ListSelected.has(entry.file.file_id)"
            @open="props.browseSelection ? handleSelect(entry.file.file_id, $event, true) : handleOpenFile(entry.file)"
            @watched="toggleLocalFileWatched(entry.file)" @context="openFileMenu($event, entry.file)"
          />
          <FileBrowserCard v-else
            :data-directory-index="entry.index" :defer-artwork="deferArtwork"
            :source-id="entry.file.drive_id" :file-id="entry.file.file_id" :filename="entry.file.name"
            :icon="entry.file.icon" :category="entry.file.category" :file-size="entry.file.size"
            :video="entry.file.category === 'video'" :downloadable="!entry.file.isDir && entry.file.category === 'video'"
            :download-label="t('fileContext.download')" :season-label="browserSeasonLabels.get(entry.file.file_id)"
            :name="entry.file.isDir ? entry.file.name : browserMedia.get(entry.file.file_id)?.name || entry.file.name"
            :directory="entry.file.isDir" :poster="browserPosters.get(entry.file.file_id)" :thumbnail="entry.file.thumbnail"
            :size-text="entry.file.isDir ? '' : browserSubtitle(entry.file)" :mode="browseMode"
            :selection="props.browseSelection" :selected="mediaPanFileStore.ListSelected.has(entry.file.file_id)"
            @download="emit('fileAction', 'download', entry.file)" @context="openFileMenu($event, entry.file)"
            @open="props.browseSelection ? handleSelect(entry.file.file_id, $event, true) : handleOpenFile(entry.file)"
          />
        </template>
      </template>
    </div>
    <div v-if="menuFile" class="file-browser-context-menu" :style="{ left: menuPosition.x + 'px', top: menuPosition.y + 'px' }" role="menu" @keydown="onContextMenuKeydown"><button v-for="action in fileMenuActions" :key="action.id" type="button" role="menuitem" :disabled="action.disabled" @click="runFileAction(action.id)"><component :is="action.icon" :size="16" /><span>{{ t(action.label) }}</span></button></div></div></template>
<style scoped>
.folder-browser{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(174px,100%),1fr));gap:24px 20px;padding:20px;align-content:start}
.folder-browser-windowed{overflow-anchor:none}
.folder-browser-spacer{grid-column:1 / -1;flex-shrink:0;pointer-events:none}
.folder-browser-list{display:flex;flex-direction:column;gap:0;padding:0 16px}
.file-browser-context-menu{position:fixed;z-index:var(--bp-z-menu);padding:6px;min-width:196px;background:var(--bp-surface-overlay);border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-md);box-shadow:var(--bp-elevation-overlay)}.file-browser-context-menu button{display:flex;align-items:center;gap:8px;width:100%;min-height:34px;border:0;border-radius:var(--bp-radius-sm);background:transparent;padding:0 12px;text-align:left;color:var(--bp-text-primary);font-size:13px;cursor:pointer}.file-browser-context-menu button svg{color:var(--bp-text-secondary)}.file-browser-context-menu button:hover:not(:disabled){background:var(--bp-surface-hover)}.file-browser-context-menu button:hover:not(:disabled) svg{color:var(--bp-brand-primary)}.file-browser-context-menu button:disabled{opacity:var(--bp-disabled-opacity);cursor:not-allowed}
</style>
