<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { BookOpen, Music2, ChevronDown, NotebookPen, Folder, LockKeyhole, Film, Link2, Tv, Cloud } from 'lucide-vue-next'
import {sidebarRootIcons,sidebarHomeIcon} from './sidebarIcons'
import './sidebarIconStyle.css'
import type {BrowseRoute} from '@/features/servers/workspace'
import {sidebarSourceIcon} from './sidebarIcons'
import type { FileSidebarEntry } from './sidebar'
import { useI18n, type MessageKey } from '@/lib/i18n'
import {useLibraryNavigation} from '@/stores/libraryNavigation'
import useHome from '@/stores/unifiedHomePreferences'
import {visibleHomeItems,withFixedHomeMenus} from '@/features/library/unifiedHomeManagement'
import {categoryRouteForHomeId} from '@/features/library/categoryPlacement'
import { resourceModulePrefs, onResourceModulePrefsChanged, requestLibraryModule, type LibraryModuleTarget } from './resourceModulePreferences'
import { scrollVerticallyOnWebKitGtk } from '@/platform/webkitGtkScroll'
import {t as electronT} from '@/features/files/electron/i18n'

const props=defineProps<{ entries: FileSidebarEntry[]; cloudEntries?: FileSidebarEntry[]; collapsed: boolean; selectedKey: MessageKey; selectedSourceId?: string; selectedRoute?:string }>()
const emit = defineEmits<{ openCloud:[id?:string]; select: [key: MessageKey]; selectSource: [entry: FileSidebarEntry]; catalog:[route:string,origin?:'home'|'library'];server:[id:string,route:BrowseRoute] }>()
const { t } = useI18n()
const home=useHome()
const navigation=useLibraryNavigation()
const homeMenus=computed(()=>visibleHomeItems(withFixedHomeMenus([{id:'sources',title:t('favorites'),sourceId:'local',available:true},...navigation.items]),home.$state).map(item=>({route:item.id==='sources'?'favorites':categoryRouteForHomeId(item.id),id:item.id,title:home.titles[item.id]||item.title})))
const serverMenus=computed(()=>navigation.serverMenus.filter(item=>props.entries.some(entry=>entry.sourceId===item.accountId)))
const expanded = ref<Record<string, boolean>>({ home: true, files: true })
const section=computed<string>(()=>props.selectedKey==='home'&&(!props.selectedRoute||props.selectedRoute==='home')?'home':props.selectedKey==='files'?'files':'collection')
const isCatalogPage=computed(()=>props.selectedKey==='library')
const visibleHomeMenu=computed(()=>[...homeMenus.value.filter(item=>!['music','books'].includes(item.route)).map(item=>({...item,action:()=>emit('catalog',item.route,'home')})),...serverMenus.value.map(item=>({...item,action:()=>emit('server',item.accountId,item.route)}))])
let stopPrefs: (() => void) | undefined
onMounted(() => { stopPrefs = onResourceModulePrefsChanged(() => {}) })
onUnmounted(() => { stopPrefs?.() })
const failedIcons = ref(new Set<string>())
function markIconFailed(key: string) { failedIcons.value = new Set([...failedIcons.value, key]) }

const builtInResourceChildren = computed(() => [
  resourceModulePrefs.localFiles && { id: 'local' as LibraryModuleTarget, title: electronT('libraryModules.localFiles'), icon: Folder },
  resourceModulePrefs.mediaLibrary && { id: 'media' as LibraryModuleTarget, title: electronT('libraryModules.mediaLibrary'), icon: Folder },
  resourceModulePrefs.privateSpace && { id: 'private' as LibraryModuleTarget, title: electronT('libraryModules.privateSpace'), icon: LockKeyhole },
  resourceModulePrefs.photoVideos && { id: 'photos' as LibraryModuleTarget, title: electronT('libraryModules.photoVideos'), icon: Film },
  resourceModulePrefs.networkLinks && { id: 'network' as LibraryModuleTarget, title: electronT('libraryModules.networkLinks'), icon: Link2 },
  resourceModulePrefs.iptv && { id: 'iptv' as LibraryModuleTarget, title: electronT('libraryModules.iptv'), icon: Tv },
].filter((item): item is { id: LibraryModuleTarget; title: string; icon: typeof Folder } => Boolean(item)))

// Outer connections live directly under "Resource Library": cloud drives + network shares + media servers.
// Scraped/favorite folders live inside the Media Library subpage instead of cluttering the sidebar.
const resourceConnectionEntries = computed(() => {
  const clouds = (props.cloudEntries || []).map(entry => ({
    key: 'cloud:' + entry.id,
    title: entry.title,
    icon: entry.icon,
    fallbackIcon: Cloud,
    selected: props.selectedRoute === 'cloud-drives' && entry.id === props.selectedSourceId,
    action: () => emit('openCloud', entry.sourceId),
  }))
  const others = props.entries
    .filter(entry => !props.cloudEntries?.some(cloud => cloud.id === entry.id))
    .filter(entry => !(resourceModulePrefs.mediaLibrary && (entry.kind === 'favorite' || entry.kind === 'serverFavorite')))
    .map(entry => ({
      key: 'src:' + entry.id,
      title: entry.title,
      icon: entry.icon,
      fallbackIcon: sidebarSourceIcon(entry.kind),
      selected: props.selectedRoute !== 'cloud-drives' && props.selectedSourceId === entry.id,
      action: () => emit('selectSource', entry),
    }))
  return [...clouds, ...others]
})

function openResourceModule(id: LibraryModuleTarget) {
  if (id === 'media') {
    emit('select', 'library')
    return
  }
  requestLibraryModule(id)
  emit('select', 'files')
}

function showHome(){emit('select','home')}
function openHomeMenu(id:string){visibleHomeMenu.value.find(item=>item.id===id)?.action()}
function isHomeMenuSelected(id:string){return props.selectedKey==='home'&&props.selectedRoute===(id==='sources'?'favorites':categoryRouteForHomeId(id))}
</script>
<template><nav class="electron-library-sidebar" @wheel="scrollVerticallyOnWebKitGtk" :class="{collapsed}" :aria-label="t('library')">
  <section data-sidebar-root="home">
    <div class="group-header"><button class="group-heading" :class="{ selected: section === 'home' }" :aria-current="(section === 'home') ? 'page' : undefined" :aria-label="electronT('unified.home')" :title="collapsed ? electronT('unified.home') : undefined" @click="showHome"><component :is="sidebarRootIcons.home" :size="18" /><span>{{ electronT('unified.home') }}</span></button><button class="group-toggle" :aria-expanded="expanded.home" :aria-label="electronT('unified.expandGroup', { name: electronT('unified.home') })" @click="expanded.home = !expanded.home"><ChevronDown :size="14" /></button></div>
    <div v-show="expanded.home" class="nav-children">
      <button v-for="item in visibleHomeMenu" :key="item.id" :class="{ selected: isHomeMenuSelected(item.id) }" :aria-current="(isHomeMenuSelected(item.id)) ? 'page' : undefined" @click="openHomeMenu(item.id)"><component :is="sidebarHomeIcon(item.id)" :size="18" /><span :title="item.title">{{ item.title }}</span></button>
      <button :class="{selected:selectedKey==='home'&&selectedRoute==='music'}" :aria-current="(selectedKey==='home'&&selectedRoute==='music') ? 'page' : undefined" data-testid="unified-nav-music" @click="emit('catalog','music','home')"><Music2 :size="18"/><span>音乐</span></button>
      <button :class="{selected:selectedKey==='home'&&selectedRoute==='books'}" :aria-current="(selectedKey==='home'&&selectedRoute==='books') ? 'page' : undefined" data-testid="unified-nav-book" @click="emit('catalog','books','home')"><BookOpen :size="18"/><span>图书</span></button>
    </div>
  </section>
  <section data-sidebar-root="files" data-testid="files-sidebar">
    <div class="group-header"><button class="group-heading" :class="{ selected: section === 'files' && !selectedSourceId && selectedRoute !== 'cloud-drives' }" :aria-current="(section === 'files' && !selectedSourceId) ? 'page' : undefined" :aria-label="electronT('unified.files')" :title="collapsed ? electronT('unified.files') : undefined" @click="emit('select', 'files')"><Folder :size="18" /><span>{{ electronT('unified.files') }}</span></button><button class="group-toggle" :aria-expanded="expanded.files" :aria-label="electronT('unified.expandGroup', { name: electronT('unified.files') })" @click="expanded.files = !expanded.files"><ChevronDown :size="14" /></button></div>
    <div v-show="expanded.files" class="nav-children">
      <button v-for="item in builtInResourceChildren" :key="item.id" :class="{ selected: item.id === 'media' && isCatalogPage }" :data-testid="'sidebar-resource-' + item.id" @click="openResourceModule(item.id)"><component :is="item.icon" :size="18" /><span>{{ item.title }}</span></button>
      <p v-if="resourceConnectionEntries.length" class="file-sidebar-section-label">{{ electronT('filesOverview.connections') }}</p>
      <button v-for="entry in resourceConnectionEntries" :key="entry.key" :class="{ selected: entry.selected }" :aria-current="entry.selected ? 'page' : undefined" @click="entry.action()"><img v-if="entry.icon && !failedIcons.has(entry.key)" class="file-sidebar-provider-icon" :src="entry.icon" :alt="entry.title" @error="markIconFailed(entry.key)" /><component v-else :is="entry.fallbackIcon" :size="18" /><span>{{ entry.title }}</span></button>
    </div>
  </section>
  <section v-if="resourceModulePrefs.recordsTab" data-sidebar-root="records">
    <div class="group-header"><button class="group-heading" :class="{ selected: selectedRoute === 'video-notes' }" :aria-current="selectedRoute === 'video-notes' ? 'page' : undefined" data-testid="sidebar-video-notes" @click="emit('catalog', 'video-notes', 'library')"><NotebookPen :size="18" /><span>{{ electronT('libraryModules.recordsTitle') }}</span></button></div>
  </section>
</nav></template>
<style scoped>
.source-reorder-hint{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:16px;color:var(--bp-text-secondary);font-size:13px}
.source-reorder-hint button{background:transparent;border:0;color:var(--bp-brand-primary);font:inherit;cursor:pointer;padding:8px 12px}
.file-source-handle{display:flex;align-items:center;justify-content:center;min-width:40px;min-height:40px;cursor:grab;touch-action:none}
.file-source-handle:active,.is-reordering .file-source-card:active{cursor:grabbing}
.is-reordering:not(.file-source-list) .file-source-card{cursor:grab;animation:source-card-wiggle .24s ease-in-out infinite alternate;transform-origin:50% 55%}
.is-reordering:not(.file-source-list) .file-source-card:nth-child(even){animation-delay:-.12s}
.favorite-page-wrap.is-reordering .favorite-shortcut{cursor:grab;animation:source-card-wiggle .24s ease-in-out infinite alternate;transform-origin:50% 55%;-webkit-user-drag:element;user-select:none}
.favorite-page-wrap.is-reordering .favorite-shortcut:nth-child(even){animation-delay:-.12s}
.favorite-page-wrap.is-reordering .favorite-shortcut:active{cursor:grabbing}
.file-source-card.source-dragging{position:relative;z-index:10;opacity:1;animation:none!important;transition:none!important;pointer-events:none;cursor:grabbing;background:var(--bp-surface-canvas);box-shadow:var(--bp-elevation-overlay);border-radius:var(--bp-radius-md)}
.file-source-list .file-source-card{transition:transform .16s ease;user-select:none}
.file-source-card.source-drop-target .file-source-art{outline:2px solid var(--bp-brand-primary);outline-offset:3px}
@keyframes source-card-wiggle{from{transform:rotate(-.7deg)}to{transform:rotate(.7deg)}}
@media(prefers-reduced-motion:reduce){.is-reordering:not(.file-source-list) .file-source-card,.favorite-page-wrap.is-reordering .favorite-shortcut{animation:none;outline:1px dashed var(--bp-brand-primary);outline-offset:4px}}
.favorite-page-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(172px,220px));gap:30px 24px}
.favorite-page-grid .favorite-shortcut{width:100%}
.source-shortcuts .row-heading{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}
.source-shortcuts .row-heading h2{margin:0}
.source-shortcuts .row-heading button{border:0;background:transparent;color:var(--bp-brand-primary);cursor:pointer}
.unified-loading-state{display:flex;align-items:center;justify-content:center;min-height:56vh}
.unified-toolbar .round-button{padding:0;box-sizing:border-box;overflow:hidden;place-items:center}
.unified-library{display:flex;height:100%;min-height:0;background:var(--bp-surface-canvas);color:var(--bp-text-primary)}
:global(#xbybody .unified-library .music-pane), :global(#xbybody .unified-library .music-pane .unified-toolbar){background:var(--bp-surface-canvas)!important}
.unified-sidebar{display:flex;flex-direction:column;min-height:0;overflow:hidden!important}
.sidebar-navigation{flex:1;min-height:0;overflow-y:auto}
.sidebar-footer{flex-shrink:0;padding-top:12px}
.sidebar-footer-toggle{margin-bottom:24px;transform:rotate(90deg);color:var(--bp-text-tertiary)!important}
.unified-sidebar.collapsed{width:var(--bp-sidebar-collapsed)!important;padding:16px 10px}
.collapsed .nav-children,.collapsed .group-toggle,.collapsed .group-heading span,.collapsed .sidebar-search input{display:none!important}
.collapsed .group-header{justify-content:center;margin-top:20px}
.collapsed .group-heading{justify-content:center!important;padding:10px!important}
.collapsed .sidebar-search{justify-content:center;padding:10px;cursor:text}
.unified-sidebar{width:var(--bp-sidebar-expanded);flex-shrink:0;padding:18px 12px;overflow-y:auto;border-right:1px solid var(--bp-border-subtle);background:var(--bp-surface-sidebar)}
.sidebar-search{display:flex;align-items:center;gap:8px;padding:10px 12px;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-pill);margin-bottom:18px;color:var(--bp-text-secondary)}
.sidebar-search input{width:100%;min-width:0;border:0;outline:none;background:transparent;color:var(--bp-text-primary)}
button{font:inherit;color:inherit;cursor:pointer}
.group-heading,.nav-children button{display:flex;align-items:center;gap:12px;border:0;background:transparent;width:100%;border-radius:var(--bp-radius-sm);text-align:left;min-height:38px;padding:8px 12px}
.group-heading{font-weight:var(--bp-weight-semibold);margin:12px 0 4px}.group-heading span{flex:1}.group-header{display:flex;align-items:center}.group-header .group-heading{flex:1}.group-toggle{background:transparent;border:0;border-radius:50%;padding:8px}.unified-sidebar svg{color:var(--bp-brand-primary);flex-shrink:0}.nav-children{padding-left:14px}.nav-children span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.unified-sidebar button:hover,.unified-sidebar .selected{background:var(--bp-surface-hover)}
.library-scan-status{display:flex;align-items:center;gap:10px;flex-shrink:0;padding:10px 20px;border-bottom:1px solid var(--bp-border-subtle);background:var(--bp-surface-elevated);color:var(--bp-text-primary);font-size:13px}.library-scan-status>svg{color:var(--bp-brand-primary)}.library-scan-count{color:var(--bp-text-secondary)}
.unified-pane{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}.unified-toolbar{height:var(--bp-toolbar-height);flex-shrink:0;display:flex;align-items:center;justify-content:space-between;padding:0 20px;border-bottom:1px solid var(--bp-border-subtle)}
.unified-toolbar h1{font-size:var(--bp-type-section-title-size);font-weight:var(--bp-weight-semibold);margin:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.unified-toolbar{gap:12px}.round-button{display:grid;place-items:center;border:1px solid var(--bp-border-subtle);background:var(--bp-surface-subtle);border-radius:var(--bp-radius-pill);width:34px;height:34px;flex-shrink:0}.round-button:disabled{cursor:wait;opacity:var(--bp-disabled-opacity)}.add-source{display:inline-flex;align-items:center;gap:6px;height:var(--bp-btn-md);border:0;border-radius:var(--bp-radius-pill);padding:0 14px;background:var(--bp-brand-primary);color:var(--bp-brand-on-primary);font-weight:var(--bp-weight-semibold)}button:focus-visible{outline:var(--bp-stroke-focus) solid var(--bp-border-focus);outline-offset:2px}
.unified-home{flex:1;overflow-y:auto;padding:24px var(--bp-space-page-x)}.home-row{margin-bottom:26px}h2{font-size:19px;font-weight:var(--bp-weight-semibold);margin:0 0 14px}
:global(#xbybody .unified-library .music-pane > .unified-toolbar) { background:var(--bp-surface-canvas)!important; color:var(--bp-text-primary); border-bottom-color:var(--bp-border-subtle); }
:global(:root.dark #xbybody .unified-library .music-pane > .unified-toolbar) { background:var(--bp-surface-canvas)!important; color:var(--bp-text-primary); border-bottom-color:var(--bp-border-subtle); }
:global(:root.dark #xbybody .unified-library .unified-home:not(.category-collection)){background:var(--bp-surface-canvas)!important}
:global(:root.dark .search-pane){background:var(--bp-surface-canvas)}.search-pane .unified-toolbar{border-bottom:0}.search-pane .sidebar-search-results{padding-top:0}
.sidebar-search-results{height:100%;min-height:0}.search-result-group{margin:0 12px 32px}.search-result-group>h2{font-size:22px;margin:0 0 14px}.search-scopes{max-width:60%;overflow-x:auto;white-space:nowrap}.search-clear{padding:0!important;min-width:20px}.search-result-group :deep(.mode-grid .horizontal-row){grid-template-columns:repeat(8,minmax(0,1fr));gap:22px 20px}@media(max-width:1400px){.search-result-group :deep(.mode-grid .horizontal-row){grid-template-columns:repeat(6,minmax(0,1fr))}}@media(max-width:1050px){.search-result-group :deep(.mode-grid .horizontal-row){grid-template-columns:repeat(4,minmax(0,1fr))}}
.collection-empty-folder{border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-lg);background:var(--bp-surface-canvas);min-height:100%}
.sort-option{display:block;width:100%;text-align:left;padding:10px;border:0;background:transparent;color:var(--bp-text-primary)}.sort-option:hover{background:var(--bp-surface-hover)}
.unified-toolbar{position:relative}.source-scope{position:absolute;left:50%;transform:translateX(-50%);display:flex;padding:3px;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-pill);background:var(--bp-surface-subtle)}.source-scope button{border:0;background:transparent;border-radius:var(--bp-radius-pill);padding:5px 18px;font-size:13px;color:var(--bp-text-secondary)}.source-scope button.active{background:var(--bp-surface-elevated);color:var(--bp-text-primary);box-shadow:var(--bp-elevation-sm)}.category-collection{padding:16px}.ranking-empty{padding:80px 24px;text-align:center;color:var(--bp-text-secondary)}.more-button{display:flex;align-items:center;justify-content:center;gap:2px;width:48px;border-radius:var(--bp-radius-pill)}
.horizontal-row{display:flex;align-items:flex-start;gap:24px;overflow-x:auto;padding:3px 0 10px;scrollbar-width:none}
.horizontal-row::-webkit-scrollbar{display:none}
.favorite-shortcut{padding:0;border:0;background:transparent;color:var(--bp-text-primary);width:172px;flex-shrink:0;text-align:left;cursor:pointer}
.favorite-shortcut-art{aspect-ratio:1.8;height:auto;border-radius:var(--bp-radius-md);border:1px solid var(--bp-fav-stroke);display:flex;align-items:center;justify-content:center;color:var(--bp-fav-icon);background:var(--bp-fav-grad-default);transition:transform .18s ease,filter .18s ease,box-shadow .18s ease}
.favorite-shortcut:hover .favorite-shortcut-art{transform:translateY(-1px) scale(1.02);filter:brightness(1.06);box-shadow:var(--bp-elevation-sm)}
.favorite-shortcut-art :deep(svg),.favorite-shortcut-art :deep(.media-server-provider-icon){width:48px!important;height:48px!important}
.favorite-shortcut-art{position:relative;overflow:hidden}.favorite-shortcut-cover{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.favorite-movies .favorite-shortcut-art{background:var(--bp-fav-grad-movies);color:var(--bp-fav-icon)}
.favorite-tv .favorite-shortcut-art{background:var(--bp-fav-grad-tv);color:var(--bp-fav-icon)}
.favorite-music .favorite-shortcut-art{background:var(--bp-fav-grad-music);color:var(--bp-fav-icon)}
.favorite-server .favorite-shortcut-art{background:var(--bp-fav-grad-server);color:var(--bp-fav-icon)}
.favorite-folder .favorite-shortcut-art{background:var(--bp-fav-grad-folder);color:var(--bp-fav-icon)}
.favorite-playlist .favorite-shortcut-art{background:var(--bp-fav-grad-playlist);color:var(--bp-fav-icon)}
.favorite-other .favorite-shortcut-art{background:var(--bp-fav-grad-other);color:var(--bp-fav-icon)}
.favorite-book .favorite-shortcut-art{background:var(--bp-fav-grad-book);color:var(--bp-fav-icon)}
.favorite-shortcut strong{display:block;margin-top:8px;font-size:var(--bp-type-body-strong-size);line-height:var(--bp-type-body-strong-lh);font-weight:var(--bp-type-body-strong-weight);color:var(--bp-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.source-shortcuts .horizontal-row{gap:24px}
:global(#xbybody .unified-home.library-settings-page){background:var(--bp-surface-canvas)!important;}
.library-settings-page{background:var(--bp-surface-canvas);min-height:calc(100% - 60px)}.library-settings-page .library-settings-option,.library-settings-page .library-statistics>div{background:var(--bp-surface-elevated);color:var(--bp-text-primary);border:1px solid var(--bp-border-subtle)}.library-settings{width:min(660px,calc(100% - 48px));margin:18px auto 60px;padding:0;color:var(--bp-text-primary)}.library-statistics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-bottom:26px}.library-statistics>div{display:flex;flex-direction:column;gap:5px;border-radius:var(--bp-radius-md);background:var(--bp-surface-elevated);padding:13px}.library-statistics strong{color:var(--bp-brand-primary);font-size:18px}.library-statistics span,.library-source-group h2{color:var(--bp-text-secondary);font-size:13px}.library-source-group{margin-bottom:26px}.library-source-group h2{font-weight:500;margin:0 0 9px}.library-settings-option{display:flex;align-items:center;gap:16px;background:var(--bp-surface-elevated);padding:17px 18px;border-radius:var(--bp-radius-md);font-size:14px;margin-top:8px;cursor:pointer}.library-settings-option input{accent-color:var(--bp-brand-primary);width:15px;height:15px}.library-visibility{margin-top:46px}.library-refresh-actions{display:flex;gap:28px;margin-top:18px}.library-refresh-actions button{display:flex;align-items:center;gap:8px;color:var(--bp-text-secondary);border:0;background:transparent;font-size:13px;cursor:pointer}.library-refresh-actions button:disabled{opacity:var(--bp-disabled-opacity)}
.library-index{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:24px 22px;padding:8px 16px}
.library-index-card{min-width:0;padding:0;border:0;background:transparent;color:var(--bp-text-primary);text-align:left}
.library-index-art{aspect-ratio:var(--bp-poster-ratio-portrait);border-radius:var(--bp-card-radius-md);border:1px solid var(--bp-border-subtle);background:var(--bp-surface-subtle);display:flex;align-items:center;justify-content:center;color:var(--bp-brand-primary)}
.library-index-card strong{display:block;margin-top:10px;font-size:13px;font-weight:600}
.library-index-list{grid-template-columns:1fr}
.library-index-list .library-index-card{display:flex;align-items:center;gap:22px;padding:12px 0;border-bottom:1px solid var(--bp-border-subtle)}
.library-index-list .library-index-art{width:var(--bp-thumb-list-portrait-w);height:120px;flex-shrink:0}
@media(max-width:1100px){.library-index{grid-template-columns:repeat(5,minmax(0,1fr))}.library-index-list{grid-template-columns:1fr}}
@media(max-width:800px){.library-index{grid-template-columns:repeat(3,minmax(0,1fr))}.library-index-list{grid-template-columns:1fr}.favorite-page-grid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}}
.source-card{width:180px;height:112px;flex-shrink:0;background:var(--bp-surface-elevated);border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-md);color:var(--bp-text-primary);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px}.source-card span{max-width:calc(100% - 20px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.music-source,.book-source,.server-source,.folder-source{background:var(--bp-surface-elevated);color:var(--bp-text-primary)}.music-source svg,.book-source svg,.server-source svg,.folder-source svg{color:var(--bp-brand-primary)}
.source-list{overflow:auto;flex:1;padding:0 18px}.source-list>button{display:flex;align-items:center;gap:18px;padding:16px;width:100%;border:0;border-bottom:1px solid var(--bp-border-subtle);background:transparent;text-align:left}.source-list strong{flex:1}.source-list span{color:var(--bp-text-secondary)}.source-art{width:var(--bp-thumb-list-portrait-w);height:120px;display:grid;place-items:center;border-radius:var(--bp-card-radius-sm);background:var(--bp-surface-subtle);color:var(--bp-brand-primary)}.source-chevron{transform:rotate(180deg)}
.source-item{display:flex;align-items:center;border-bottom:1px solid var(--bp-border-subtle);padding-right:16px}.source-open{display:flex;align-items:center;gap:18px;padding:16px;flex:1;min-width:0;border:0;background:transparent;text-align:left}.source-open strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.source-art{flex-shrink:0}
.embedded-workspace{flex:1;min-height:0;overflow:hidden}.home-empty{display:flex;align-items:center;flex-direction:column;padding:40px;color:var(--bp-text-secondary);gap:12px}.load-error{padding:12px;background:var(--bp-status-danger-bg);color:var(--bp-status-danger);border-radius:var(--bp-radius-sm);margin-bottom:14px}.load-error button{background:transparent;border:0;color:var(--bp-status-danger)}.spinning{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spinning{animation:none}}@media(max-width:1050px){.unified-sidebar{width:220px}.unified-home{padding:20px}}
.server-category-subtitle{margin-left:14px}.unified-toolbar .server-sort-button{display:flex;width:auto;min-width:72px;max-width:240px;gap:7px;padding:0 12px;border-radius:var(--bp-radius-pill);background:var(--bp-surface-subtle);color:var(--bp-brand-primary);white-space:nowrap}.server-sort-button span{overflow:hidden;text-overflow:ellipsis}.sort-menu-spacer{width:13px;flex-shrink:0}.server-sort-menu{min-width:168px;padding:6px;color:var(--bp-text-primary);max-height:calc(100vh - 90px);overflow-y:auto}.server-sort-menu button{display:flex;align-items:center;gap:7px;width:100%;min-height:34px;padding:0 10px;border:0;border-radius:var(--bp-radius-sm);background:transparent;color:inherit;font-size:13px;text-align:left;white-space:nowrap;cursor:pointer}.server-sort-menu button:hover,.server-sort-menu button:focus-visible{background:var(--bp-surface-hover)}.server-sort-menu .invisible{visibility:hidden}.server-sort-divider{height:1px;margin:5px 3px;background:var(--bp-border-subtle)}
:global(.arco-dropdown-option.unified-action-option){box-sizing:border-box;min-width:190px;width:max-content!important;max-width:calc(100vw - 48px);padding:0 12px!important;line-height:28px!important;margin:2px 4px!important;font-size:13px}:global(.unified-action-option .arco-dropdown-option-icon){display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:16px;margin-right:9px}:global(.unified-action-option .arco-dropdown-option-content){white-space:nowrap;line-height:28px}:global(.unified-action-option svg){display:block;flex-shrink:0}
:global(.arco-dropdown-option.server-root-option){min-width:132px;padding:0 8px!important;margin:1px 3px!important;line-height:25px!important}:global(.server-root-option .arco-dropdown-option-icon){color:var(--bp-brand-primary)!important}
:global(.arco-dropdown-option.browse-sort-option){color:var(--bp-text-primary)!important}:global(.browse-sort-option .arco-dropdown-option-icon){color:var(--bp-brand-primary)!important}
.source-screen-empty{display:flex;flex-direction:column}.source-screen-empty>.source-empty-state{flex:1;min-height:0}
.file-source-browser.file-sources-empty{display:flex;align-items:stretch}.file-sources-empty>.source-empty-state{flex:1;min-height:0}
.file-source-browser{flex:1;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,var(--bp-grid-source-min));align-content:start;gap:22px;padding:22px var(--bp-space-page-x)}.file-source-card{padding:0;border:0;background:transparent;color:var(--bp-text-primary);text-align:left}.file-source-art{position:relative;aspect-ratio:var(--bp-poster-ratio-portrait);border-radius:var(--bp-radius-md);border:1px solid var(--bp-border-subtle);background:var(--bp-surface-subtle);display:grid;place-items:center;color:var(--bp-brand-primary)}.file-source-art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit}.file-source-art input{position:absolute;top:8px;right:8px}.file-source-card strong{display:block;font-size:13px;margin-top:10px}.file-source-list{display:flex;flex-direction:column;padding:0 16px;gap:0}.file-source-list .file-source-card{display:flex;align-items:center;gap:16px;padding:16px;border-bottom:1px solid var(--bp-border-subtle)}.file-source-list .file-source-art{width:var(--bp-thumb-list-portrait-w);height:120px;flex-shrink:0;border-radius:var(--bp-radius-sm)}.file-source-list strong{margin:0;font-size:14px}.file-source-subtitle{display:block;margin-top:4px;font-size:12px;font-weight:400;color:var(--bp-text-secondary)}.file-source-handle{margin-left:auto;color:var(--bp-text-secondary)}.file-source-add{background:var(--bp-brand-primary)!important;color:var(--bp-brand-on-primary)!important;border-radius:var(--bp-radius-pill)}
.file-source-art :deep(img.media-server-provider-icon) { position: static; inset: auto; object-fit: contain; border-radius: 0 }
.file-source-art img.file-source-provider-icon{position:static;width:56px;height:56px;object-fit:contain;border-radius:0}
.file-source-list .file-source-art img.file-source-provider-icon{width:28px;height:28px}
.file-sidebar-provider-icon{width:18px;height:18px;flex-shrink:0;object-fit:contain}
:global(.arco-dropdown:has([data-folder-option])){border-radius:var(--bp-radius-md)!important;border:1px solid var(--bp-border-subtle)!important;padding:6px!important;box-shadow:var(--bp-elevation-overlay)}
</style>

<style>
.file-source-selection-bar{position:fixed;right:20px;bottom:36px;z-index:var(--bp-z-sticky);display:flex;align-items:center;gap:16px;max-width:calc(100vw - 300px);padding:10px 14px;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-pill);background:var(--bp-surface-overlay);color:var(--bp-text-primary);box-shadow:var(--bp-elevation-overlay);overflow-x:auto;white-space:nowrap;font-size:12px}
.file-source-selection-bar button{display:flex;align-items:center;gap:6px;padding:0;border:0;background:transparent;color:inherit;cursor:pointer;font-size:12px;white-space:nowrap}.file-source-selection-bar button svg{color:var(--bp-brand-primary)}.file-source-selection-bar button:disabled{opacity:var(--bp-disabled-opacity);cursor:not-allowed}.file-source-selection-bar .danger svg{color:var(--bp-status-danger)}.file-source-card.source-selected .file-source-art{background:var(--bp-brand-tint)!important;outline:2px solid var(--bp-brand-primary)}.file-source-card.source-selected input{accent-color:var(--bp-brand-primary)}.file-source-browser:has(+ .file-source-selection-bar){padding-bottom:90px}
.source-context-dismiss{position:fixed;inset:0;z-index:var(--bp-z-menu)}
.source-context-menu{position:absolute;min-width:196px;padding:6px;border:1px solid var(--bp-border-subtle);border-radius:var(--bp-radius-md);background:var(--bp-surface-overlay);box-shadow:var(--bp-elevation-overlay);color:var(--bp-text-primary)}
.source-context-menu button{display:flex;align-items:center;gap:8px;width:100%;min-height:34px;padding:0 12px;border:0;border-radius:var(--bp-radius-sm);background:transparent;color:inherit;font-size:13px;cursor:pointer;text-align:left}
.source-context-menu button svg{color:var(--bp-text-secondary);flex-shrink:0}.source-context-menu button:hover,.source-context-menu button:focus-visible{background:var(--bp-surface-hover)}.source-context-menu button:hover svg{color:var(--bp-brand-primary)}
.source-reorder>div{display:flex;gap:8px;align-items:center;padding:8px}.source-reorder span{flex:1}.source-reorder button{border:0;background:var(--bp-surface-subtle);color:var(--bp-text-primary);padding:6px;border-radius:var(--bp-radius-xs)}
</style>

<style scoped>
.favorite-playlist .favorite-shortcut-art { background:var(--bp-fav-grad-playlist);border:1px solid var(--bp-fav-stroke);color:var(--bp-fav-icon); }
</style>

<style scoped>.electron-library-sidebar.collapsed .nav-children,.electron-library-sidebar.collapsed .group-heading span,.electron-library-sidebar.collapsed .group-toggle{display:none}.electron-library-sidebar{flex:1;min-height:0;overflow:auto}.group-header{flex-shrink:0}.electron-library-sidebar.collapsed .group-header{margin-top:0}.electron-library-sidebar.collapsed .group-heading{margin:0 0 4px}</style>

<style scoped>
/* One scroll surface for the complete navigation; groups keep their natural height. */
.electron-library-sidebar { display:flex; flex-direction:column; gap:16px; overflow-x:hidden; overflow-y:auto; }
.electron-library-sidebar > section { flex:0 0 auto; }
.electron-library-sidebar > section > .nav-children { max-height:none; overflow:visible; }
.electron-library-sidebar :deep(.electron-files-sidebar) { flex:0 0 auto; min-height:0; overflow:visible; }
.electron-library-sidebar.collapsed { gap:0; }
.file-sidebar-section-label{font-size:11px;font-weight:600;color:var(--bp-text-tertiary);margin:14px 12px 5px;letter-spacing:.03em}
</style>
