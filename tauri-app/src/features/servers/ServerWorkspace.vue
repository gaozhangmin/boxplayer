<script lang="ts">
const serverRootCache = new Map<string, ServerItem[]>()
</script>

<script setup lang="ts">
import { retryWithFocus } from '@/lib/retryFocus'
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import {Grid2X2,List,ArrowUp,ArrowDown,MoreHorizontal,ChevronDown,Check,SquareCheck,ListFilter,Play,Repeat,Shuffle,Star} from 'lucide-vue-next'
import ServerPlaylistPicker from './ServerPlaylistPicker.vue'
import ElectronModal from '@/components/dialog/ElectronModal.vue'
import ServerHomeManager from './electron/ServerHomeManager.vue'
import ServerStatsRow from './electron/ServerStatsRow.vue'
import ServerWorkspaceHomeShelf, { type ServerWorkspaceHomeRow as HomeRow } from './ServerWorkspaceHomeShelf.vue'
import ServerSwitcher from './ServerSwitcher.vue'
import ServerPosterRow from './electron/ServerPosterRow.vue'
import ServerPersonPage from './electron/ServerPerson.vue'
import MediaPosterMenu from './electron/MediaPosterMenu.vue'
import ServerDetail from './electron/ServerDetail.vue'
import {posterMenu as videoPosterMenu} from '../library/workspaceMenus'
import ServerListing from './electron/ServerListing.vue'
import AnchoredMenu from '../library/AnchoredMenu.vue'
import WorkspaceContextMenu from '../library/WorkspaceContextMenu.vue'
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useWorkspaceAmbient } from '@/components/media-detail/useWorkspaceAmbient'
import type { Account } from '../sources/contracts'
import {getServerPlaybackSource} from '../sources/serverVersions'
import { serverFavorite } from '../sources/mediaServer'
import { nativeCall } from '@/platform/native'
import { useVideoCatalog } from '../library/catalog'
import { serverPlaybackItem } from './playbackItem'
import { createServerPlaylist, deleteServerPlaylist, deleteServerMedia, listServerPlaylists, serverPlaylistMembership, setServerPlaylistMembership, type ServerPlaylist } from '../sources/playlists'
import { browseServer, createPlexCatalogPager, serverHomeStatistics, serverDetail, setWatched, isServerPlaylistCandidate, collectPlayable, collectEpisodeQueue, categories, favoriteTypes, sortFields, facetNames, serverFacets, similarServerItems, needsLocalSort, compareItems, allServerItems, type BrowseRoute, type BrowseOptions, type ServerItem, type ServerPage, type Category, type FacetEntry, type ServerPerson } from './workspace'
import { readPreferences, writePreferences, putFavorite, routeKey, effectiveServerHomeKeys, isCategoryCoveredByLibraries, SERVER_FAVORITE_HOME_CATEGORIES, type ServerPreferences, type Favorite } from './preferences'
import { isLocalCoverData, validServerCover } from './cover'
import ServerArtwork from './ServerArtwork.vue'
import DownloadChoiceDialog from '@/features/library/detailDialogs/DownloadChoiceDialog.vue'
import OperationProgressDialog from '@/features/library/detailDialogs/OperationProgressDialog.vue'
import ServerRating from './ServerRating.vue'
import ServerShare from './ServerShare.vue'
import { useServerBrowseMode } from './layout'
import { generalPreferences } from '../library/displayPreferences'
import { readScopeFilter, readScopeSort, serverBrowseScope, writeScopeFilter, writeScopeSort } from '../library/browsePreferences'
import { preferenceKey } from './preferences'
import { serverContainerRoute, serverItemRoute } from './itemRoute'
import { createServerHomeRequestQueue, homePreviewOutOfView } from './homeRequests'
import { createHomeArtwork } from './homeArtwork'
const props = defineProps<{ account: Account; searchQuery?: string; searchRevision?: number; toolbarTarget?: string; initialRoute?: BrowseRoute; navigationRevision?: number }>()
const serverRegion = ref<HTMLElement>()
const toolbarReady=ref(!props.toolbarTarget)
onMounted(()=>{toolbarReady.value=true})
const emit = defineEmits<{ title: [title: string]; 'can-go-back': [value: boolean]; 'detail-active': [value: boolean]; 'go-back': []; navigate: [route: BrowseRoute]; 'preferences-change': [accountId: string, preferences: ServerPreferences]; 'account-updated': [account: Account]; 'download-queued': [itemId: string]; 'switch-account':[id:string] }>()
const toolbarBrowseSort=ref<'title'|'addedAt'|'premiereDate'>('title')
function cycleToolbarSort(){chooseSort(options.value.sort||'title');menu.value=undefined}
const sortMenu=ref<{x:number;y:number}>()
const filterMenu=ref<{x:number;y:number}>()
function openSort(event:MouseEvent){filterMenu.value=undefined;const box=(event.currentTarget as HTMLElement).getBoundingClientRect();sortMenu.value={x:box.right-220,y:box.bottom+6}}
function openFilter(event:MouseEvent){sortMenu.value=undefined;const box=(event.currentTarget as HTMLElement).getBoundingClientRect();filterMenu.value={x:box.right-180,y:box.bottom+6}}
function chooseSort(value:string){if(options.value.sort===value)options.value.descending=!options.value.descending;else options.value.sort=value as BrowseOptions['sort'];sortMenu.value=undefined;writeScopeSort(serverBrowseScope(props.account.id,route.value),{sort:options.value.sort||'sortName',descending:!!options.value.descending});changeSort()}
function toggleRootSort(){options.value.sort='title';options.value.descending=!options.value.descending;writeScopeSort(serverBrowseScope(props.account.id,route.value),{sort:'title',descending:!!options.value.descending});changeSort()}
function chooseWatchedFilter(watched?:'yes'|'no'){options.value.watched=watched;filterMenu.value=undefined;writeScopeFilter(serverBrowseScope(props.account.id,route.value),extractServerFilter(options.value));void load()}
const libraryRoot: BrowseRoute = { kind: 'root', title: '媒体库' }
interface BrowseHistoryEntry { route: BrowseRoute; options: BrowseOptions; seed: number }
const route = ref<BrowseRoute>({ ...libraryRoot }), history = ref<BrowseHistoryEntry[]>([])
const preferences = ref(readPreferences(props.account.id)), items = ref<ServerItem[]>([]), libraries = ref<ServerItem[]>([])
const homeRows = ref<HomeRow[]>([])
const homeArtwork = createHomeArtwork()
const nearbyHomeRows = new WeakSet<HomeRow>()
const viewportHomeRows = new WeakSet<HomeRow>()
let activeLoad: AbortController | undefined
let plexCatalogPager: ReturnType<typeof createPlexCatalogPager>
let homeLoad: ReturnType<typeof createServerHomeRequestQueue> | undefined
const homeStatistics=ref<Awaited<ReturnType<typeof serverHomeStatistics>>>()
const seasonEpisodes=ref<ServerItem[]>(),selectedSeasonId=ref('')
const seasonRequest = shallowRef<AbortController>()
const seasonError = ref('')
const detailChildrenRequest = shallowRef<AbortController>()
const facets = ref<FacetEntry[]>([]), detailChildren = ref<ServerItem[]>([]), similar = ref<ServerItem[]>([]), childrenOffset = ref<number>(), detailError = ref('')
const detail = ref<ServerItem>(), nextOffset = ref<number>(), total = ref<number>(), loading = ref(false), working = ref(false), error = ref(''), status = ref('')
const options = ref<BrowseOptions>({ sort: 'sortName', descending: false }), seed = ref(Date.now()), selecting = ref(false), selected = ref<string[]>([]), manager = ref(false)
const menuAnchor=ref({x:0,y:0})
function captureMenu(event:MouseEvent){const box=(event.target as HTMLElement).closest('button')?.getBoundingClientRect();menuAnchor.value=event.type==='contextmenu'?{x:event.clientX,y:event.clientY}:box?{x:box.right-220,y:box.bottom+4}:{x:event.clientX,y:event.clientY}}
const menu = ref<{ item?: ServerItem; target: BrowseRoute; favorite?: Favorite;toolbar?:boolean }>()
const prompt = ref<{ kind: 'favorite' | 'rename' | 'cover' | 'delete'; route: BrowseRoute; value: string; item?: ServerItem; favorite?: Favorite;toolbar?:boolean }>()
const downloadChoice=ref<ServerItem>(),favoritePending=ref(false),favoriteFeedbackClosed=ref(false)
const favoriteQueue = ref<BrowseRoute[]>([]), playlistDialog = ref(false), playlistItem = ref<ServerItem>(), playlists = ref<ServerPlaylist[]>([]), membership = ref<Record<string, boolean>>({}), originalMembership = ref<Record<string, boolean>>({}), playlistName = ref('')
const { layout, setLayout } = useServerBrowseMode(() => serverBrowseScope(props.account.id, route.value))
const coverChoices = ref<{ path: string; title: string }[]>([])
const ratingItem = ref<ServerItem>(), shareItem = ref<ServerItem>()
let generation = 0, operation = 0, alive = true
function isCurrentAccount(account: Account) { return alive && account.id === props.account.id && account.providerId === props.account.providerId && account.baseUrl === props.account.baseUrl && account.userId === props.account.userId }
const title = computed(() => ['home', 'root'].includes(route.value.kind) ? props.account.name : route.value.title)
const choices = computed(() => [
  ...categories.filter(c => !isCategoryCoveredByLibraries(c, libraries.value)).map(c => ({ key: c.id, title: c.title, route: categoryRoute(c.id, c.title) })),
  ...libraries.value.map(item => ({ key: `library:${item.id}`, title: item.name, route: serverContainerRoute(item) })),
  ...(props.account.providerId === 'plex' ? [] : SERVER_FAVORITE_HOME_CATEGORIES.map(fav => ({ key: fav.id, title: fav.title, route: categoryRoute('favorites', fav.title, fav.type) }))),
])
const effectiveHomeKeys = computed(() => effectiveServerHomeKeys(props.account.providerId, preferences.value, libraries.value))
const visibleItems = computed(() => route.value.kind === 'root' || needsLocalSort(props.account, options.value.sort) ? [...items.value].sort((a, b) => compareItems(a, b, options.value.sort || 'sortName', options.value.descending, seed.value)) : items.value)

const selectedItems = computed(() => items.value.filter(item => selected.value.includes(item.id)))
function categoryRoute(category: Category, title: string, favoriteType?: string): BrowseRoute { return { kind: 'category', category, title, favoriteType } }
function childRoute(item: ServerItem) { return serverContainerRoute(item, route.value.libraryId) }
function message(e: unknown) { return e instanceof Error ? e.message : (e as { message?: string })?.message || String(e) }
async function safely(action: () => Promise<void>) { if (working.value) return; const current = ++operation; working.value = true; error.value = ''; try { await action() } catch (e) { if (current === operation) error.value = message(e) } finally { if (current === operation) working.value = false } }
function save(value: ServerPreferences) { writePreferences(props.account.id, value); preferences.value = value; emit('preferences-change', props.account.id, JSON.parse(JSON.stringify(value))); window.dispatchEvent(new CustomEvent('boxplayer:server-home-changed', { detail: props.account.id })) }
function changePreference(patch: Partial<ServerPreferences>) { try { save({ ...preferences.value, ...patch }) } catch (e) { error.value = message(e) } }
function defaultBrowseOptions(target: BrowseRoute): BrowseOptions {
  return target.category === 'latest' ? { sort: 'addedAt', descending: true } : { sort: 'sortName', descending: false }
}
const SERVER_FILTER_KEYS = ['type', 'genre', 'studio', 'year', 'certification', 'watched', 'minRating', 'maxRating'] as const
function normalizeServerFilter(raw: Record<string, unknown>): Partial<BrowseOptions> {
  const result: Partial<BrowseOptions> = {}
  for (const key of SERVER_FILTER_KEYS) {
    const value = raw[key]
    if (typeof value === 'string' && value) result[key] = value
  }
  return result
}
function extractServerFilter(value: BrowseOptions): Record<string, unknown> {
  return normalizeServerFilter(value as Record<string, unknown>)
}
function routeSupportsFilter(target: BrowseRoute): boolean {
  return ['category', 'children'].includes(target.kind) && (!target.facet || !!target.value) && target.category !== 'music'
}
function resolveRouteBrowseOptions(target: BrowseRoute, overrides: BrowseOptions = {}): BrowseOptions {
  const base = defaultBrowseOptions(target)
  const scope = serverBrowseScope(props.account.id, target)
  const savedSort = !overrides.sort && ['root', 'category', 'children', 'person'].includes(target.kind)
    ? readScopeSort(scope, { sort: base.sort || 'sortName', descending: !!base.descending })
    : undefined
  const savedFilter = routeSupportsFilter(target) ? readScopeFilter(scope, normalizeServerFilter) : {}
  return {
    ...base,
    ...(savedSort ? { sort: savedSort.sort as BrowseOptions['sort'], descending: savedSort.descending } : {}),
    ...savedFilter,
    ...overrides,
  }
}
function rememberRoute() {
  history.value.push({ route: { ...route.value }, options: { ...options.value }, seed: seed.value })
}
function navigate(target: BrowseRoute,browseOptions:BrowseOptions={}, replace = false) { if (!replace) rememberRoute(); route.value = { ...target }; selected.value = []; selecting.value = false; menu.value = undefined; sortMenu.value = undefined; filterMenu.value = undefined; options.value = resolveRouteBrowseOptions(target, browseOptions); void load() }
function goBack() { const target = history.value.pop(); if (!target) { emit('go-back'); return false } route.value = target.route; options.value = target.options; seed.value = target.seed; selected.value = []; selecting.value = false; menu.value = undefined; void load(); return true }
function openPersonSection(kind:string){navigate({...route.value,kind:'category',category:kind==='movie'?'movies':kind==='series'?'shows':'all',title:route.value.title+' - '+(kind==='movie'?'电影':kind==='episode'?'剧集':'电视剧')},{type:kind==='movie'?'Movie':kind==='episode'?'Episode':'Series'})}
const pageLoadFailed = ref(false)
const pageEnd = ref<HTMLElement>()
const appendError = ref('')
watch([pageEnd, nextOffset, loading, appendError], ([end, offset, pending, failure], _, onCleanup) => {
  if (!end || offset === undefined || pending || failure || typeof IntersectionObserver === 'undefined') return
  const observer = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting && pageEnd.value === end && nextOffset.value === offset && !appendError.value) void load(true)
  }, { rootMargin: '0px 0px 240px 0px' })
  observer.observe(end)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

function applyPage(result: { items: ServerItem[]; nextOffset?: number; total?: number }, append: boolean, offset: number) {
  const existing = new Set(items.value.map(item => item.id))
  const fresh = result.items.filter(item => !existing.has(item.id))
  if (append && result.nextOffset !== undefined && (result.nextOffset <= offset || !fresh.length)) {
    throw new Error('服务器未推进分页，请重试')
  }
  items.value = append ? [...items.value, ...fresh] : result.items
  nextOffset.value = result.nextOffset
  total.value = result.total
}
function setHomeRowVisibility(row: HomeRow, visible: boolean, rows: WeakSet<HomeRow>) {
  if (visible) rows.add(row)
  else rows.delete(row)
  if (visible && !row.requested) void loadHomeRow(row)
  homeLoad?.prioritiesChanged()
}
async function loadHomeRow(row: HomeRow, interactive = false) {
  if (!homeLoad || row.loading || !homeRows.value.includes(row)) return
  const current = generation, account = { ...props.account }
  let leftViewport = false
  row.requested = true
  row.loading = true
  try {
    const page = await homeLoad(account, row.route, 20, () =>
      interactive || viewportHomeRows.has(row) ? 'visible' : nearbyHomeRows.has(row) ? 'prefetch' : 'offscreen')
    if (current !== generation) return
    row.items = page.items
    row.error = undefined
  } catch (e) {
    leftViewport = e === homePreviewOutOfView
    if (!leftViewport && current === generation) row.error = message(e)
  } finally {
    if (current === generation) {
      row.loading = false
      row.requested = !leftViewport
    }
  }
  if (current === generation && leftViewport && (nearbyHomeRows.has(row) || viewportHomeRows.has(row))) void loadHomeRow(row)
}
function syncHomeRows() {
  const available = new Map(choices.value.map(choice => [choice.key, choice]))
  const existing = new Map(homeRows.value.map(row => [row.key, row]))
  homeRows.value = effectiveHomeKeys.value.flatMap(key => {
    const choice = available.get(key)
    return choice ? [existing.get(key) ?? { ...choice, items: [], viewport: {}, requested: false, loading: false }] : []
  })
}

async function discoverHomeLibraries(
  account: Account, current: number, request: ReturnType<typeof createServerHomeRequestQueue>,
) {
  try {
    const root = await request(account, libraryRoot, 60)
    if (current !== generation) return
    libraries.value = root.items
    syncHomeRows()
    void request.statistics(account, root.items).then(value => {
      if (current === generation) homeStatistics.value = value
    }).catch(() => {})
  } catch (cause) {
    if (current === generation) {
      pageLoadFailed.value = true
      error.value = message(cause)
    }
  }
}

async function retryPageLoad() {
  if (route.value.kind !== 'home' || !homeLoad || !activeLoad) return load()
  if (loading.value) return
  const current = generation
  loading.value = true
  pageLoadFailed.value = false
  error.value = ''
  try {
    await discoverHomeLibraries({ ...props.account }, current, homeLoad)
  } finally {
    if (current === generation) loading.value = false
  }
}

async function load(append = false) {
  if (append && (loading.value || nextOffset.value === undefined)) return
  // Appending keeps the same route and its in-flight actions.
  const current = append ? generation : ++generation
  const account = { ...props.account }, target = { ...route.value }, offset = append ? nextOffset.value! : 0
  activeLoad?.abort()
  const controller = activeLoad = new AbortController()
  homeLoad = undefined
  const cacheKey = JSON.stringify([account.id, account.providerId, account.baseUrl, account.userId])
  loading.value = true; error.value = ''; appendError.value = ''; pageLoadFailed.value = false
  if (!append) plexCatalogPager = undefined
  if (!append) {
    stopSeasonLoad()
    detailChildrenRequest.value?.abort()
    detailChildrenRequest.value = undefined
    seasonEpisodes.value = undefined
    selectedSeasonId.value = ''
    seasonError.value = ''
    homeStatistics.value=undefined; items.value = []; detail.value = undefined; nextOffset.value = undefined; total.value = undefined; homeRows.value = []; facets.value = []; detailChildren.value = []; similar.value = []; childrenOffset.value = undefined; detailError.value = ''
  }
  if (!append && target.kind === 'root') items.value = serverRootCache.get(cacheKey) || []
  try {
    // Global Home cards can pass a raw server directory route. Resolve its actual
    // kind once so shows/seasons retain their server synopsis and detail actions.
    if (!append && target.kind === 'children' && target.id && !target.id.startsWith('section:') && !target.id.startsWith('playlist:')) {
      try {
        const node = await serverDetail(account, target.id)
        if (current !== generation) return
        if (['series','show','season'].includes(node.kind)) { route.value = { ...target, kind: 'detail' }; void load(); return }
        if (['folder','collectionfolder','userview'].includes(node.kind)) { target.kind = 'category'; target.category = 'all'; target.libraryId = target.id; route.value = { ...target } }
      } catch { /* Some server virtual folders have no detail endpoint; retain directory browsing. */ }
    }
    if (target.kind === 'home') {
      const request = createServerHomeRequestQueue(controller.signal)
      homeLoad = request
      // Built-in routes exist before their server has returned its library directory.
      libraries.value = []
      syncHomeRows()
      await discoverHomeLibraries(account, current, request)
    } else if(target.kind==='search'&&!target.query?.trim()){const page=await browseServer(account,{kind:'category',category:'nextup',title:'推荐剧集'},{limit:20,signal:controller.signal});if(current===generation){items.value=page.items;total.value=page.total}} else if (target.kind === 'detail') {
      const value = await serverDetail(account, target.id!); if (current !== generation) return; detail.value = value
      if (value.isDirectory) {
        try { const page = await browseServer(account, { kind: 'children', id: value.id, title: value.name, libraryId: target.libraryId }, { signal: controller.signal }); if (current === generation) { detailChildren.value = page.items; childrenOffset.value = page.nextOffset;const first=page.items.find(item=>item.kind==='season');if(first)void loadSeason(first,value.id) } } catch (e) { if (current === generation) detailError.value = message(e) }
      }
      try { const rows = await similarServerItems(account, value.id); if (current === generation) similar.value = rows } catch (e) { if (current === generation) detailError.value = message(e) }
    } else if (target.facet && !target.value) { const groups = await serverFacets(account, target); if (current === generation) facets.value = groups }
    else if (target.kind === 'person') {
      if (!append) try{const person=await serverDetail(account,target.personId!,'person');if(current===generation)detail.value=person}catch{if(current===generation)detail.value={id:target.personId!,name:target.title,kind:'person',isDirectory:false,playable:false,size:0,overview:'',watched:false,genres:[],studios:[]}}
      const page = await browseServer(account, { ...target, kind: 'category', category: 'all', id: target.libraryId }, { ...options.value, offset, signal: controller.signal }); if (current === generation) applyPage(page, append, offset)
    }
    else {
      const browseOptions = { ...options.value, signal: controller.signal }
      let result: ServerPage
      if (needsLocalSort(account, browseOptions.sort)) {
        result = { items: await allServerItems(account, target, browseOptions) }
      } else {
        plexCatalogPager ??= createPlexCatalogPager(account, target, options.value)
        result = await (plexCatalogPager
          ? plexCatalogPager({ offset, signal: controller.signal })
          : browseServer(account, target, { ...browseOptions, offset }))
      }
      if (current !== generation) return
      applyPage(result, append, offset)
      if (result.nextOffset === undefined) plexCatalogPager = undefined
      if (target.kind === 'root') {
        libraries.value = items.value
        serverRootCache.set(cacheKey, items.value)
      }
    }
  } catch (e) {
    if (current === generation) {
      if (append) appendError.value = message(e)
      else { pageLoadFailed.value = true; error.value = message(e) }
    }
  } finally { if (current === generation) loading.value = false }
}
function itemRoute(item: ServerItem) {
  return serverItemRoute(item, route.value.libraryId)
}
function select(item: ServerItem) { if (selecting.value) { selected.value = selected.value.includes(item.id) ? selected.value.filter(id => id !== item.id) : [...selected.value, item.id]; return } navigate(itemRoute(item)) }
function openPerson(person: ServerPerson) { navigate({ kind: 'person', personId: person.id, title: person.name, libraryId: route.value.libraryId }) }
function stopSeasonLoad() {
  seasonRequest.value?.abort()
  seasonRequest.value = undefined
}

async function loadSeason(item: ServerItem, seriesId?: string) {
  stopSeasonLoad()
  const request = seasonRequest.value = new AbortController()
  const account = { ...props.account }
  const resolvedSeriesId = seriesId || (['series', 'show'].includes(detail.value?.kind || '') ? detail.value?.id : item.parentId)
  selectedSeasonId.value = item.id
  seasonEpisodes.value = []
  seasonError.value = ''
  try {
    const page = await browseServer(account, {
      kind: 'children', id: item.id, title: item.name, libraryId: route.value.libraryId,
      ...(resolvedSeriesId ? { seriesId: resolvedSeriesId } : {}),
    }, { limit: 100, signal: request.signal })
    if (seasonRequest.value === request) seasonEpisodes.value = page.items
  } catch (cause) {
    if (seasonRequest.value === request) seasonError.value = message(cause)
  } finally {
    if (seasonRequest.value === request) seasonRequest.value = undefined
  }
}
async function moreDetailChildren() { const item = detail.value, offset = childrenOffset.value, account = { ...props.account }, current = generation; if (!item || offset == null || loading.value) return; detailChildrenRequest.value?.abort(); const request = detailChildrenRequest.value = new AbortController(); loading.value = true; detailError.value = ''; try { const page = await browseServer(account, { kind: 'children', id: item.id, title: item.name }, { offset, signal: request.signal }); if (current !== generation || detailChildrenRequest.value !== request) return; const ids = new Set(detailChildren.value.map(i=>i.id)), fresh = page.items.filter(i=>!ids.has(i.id)); if (page.nextOffset != null && (page.nextOffset <= offset || !fresh.length)) throw new Error('服务器未推进分页'); detailChildren.value.push(...fresh); childrenOffset.value = page.nextOffset } catch(e) { if (current === generation && detailChildrenRequest.value === request) detailError.value = message(e) } finally { if (detailChildrenRequest.value === request) detailChildrenRequest.value = undefined; if (current === generation) loading.value = false } }

function openMenu(target: BrowseRoute, item?: ServerItem, favorite?: Favorite,toolbar=false) { menu.value = { target, item,toolbar, favorite: favorite || preferences.value.favorites.find(f => f.key === routeKey(target)) } }
const serverSearch=ref(route.value.query || props.searchQuery || '')
watch(()=>props.searchQuery,value=>serverSearch.value=value||'')
watch(()=>route.value.query,value=>{if (route.value.kind === 'search') serverSearch.value=value||''})
const searchSections=computed(()=>!route.value.query?.trim()?[{key:'suggestions',title:'推荐剧集',items:visibleItems.value}]:[{key:'series',title:'电视剧',items:visibleItems.value.filter(i=>['series','show'].includes(i.kind))},{key:'movie',title:'电影',items:visibleItems.value.filter(i=>i.kind==='movie')},{key:'episode',title:'剧集',items:visibleItems.value.filter(i=>i.kind==='episode')},{key:'person',title:'演职人员',items:visibleItems.value.filter(i=>i.kind==='person')},{key:'other',title:'其他',items:visibleItems.value.filter(i=>!['series','show','movie','episode','person'].includes(i.kind))}].filter(s=>s.items.length))
const detailMenuEntries=computed(()=>detail.value?videoPosterMenu(serverPlaybackItem(detail.value,props.account),true,false,true):[])
function detailAction(action:string,item:ServerItem){if(action==='download-season'||action==='download-series'){void downloadCollection(action==='download-season'?'season':'series');return}if(action==='menu'){openMenu(itemRoute(item),item);return}if(action==='watched'||action==='favorite'){void updateItem(item,action);return}if(action==='rating'){ratingItem.value=item;return}if(action==='share'){shareItem.value=item;return}if(action==='download'){if(['show','series','season','episode'].includes(item.kind)||['show','series','season'].includes(detail.value?.kind||''))downloadChoice.value=item;else void download(item);return}if(action==='playlist'){void openPlaylists(item);return}if(['play','loop','shuffle'].includes(action)){void play(itemRoute(item),action as 'play'|'loop'|'shuffle',item);return}if(action==='refresh'){void load();return}if(action==='delete')prompt.value={kind:'delete',route:itemRoute(item),item,value:item.name}}
async function play(target: BrowseRoute, mode: 'play' | 'loop' | 'shuffle' = 'play', item?: ServerItem, tracks?: import('./workspace').StreamSelection) {
  const account = { ...props.account }, scope = generation
  await safely(async () => {
    const previousRoute = history.value.at(-1)?.route
    const playlistRoute = target.id?.startsWith('playlist:')
      ? target
      : route.value.id?.startsWith('playlist:')
        ? route.value
        : route.value.kind === 'detail' && previousRoute?.id?.startsWith('playlist:')
          ? previousRoute
          : undefined
    const episode = !playlistRoute && item?.kind === 'episode' && item.playable ? item : undefined
    const seasonId = seasonEpisodes.value?.some(row => row.id === episode?.id) ? selectedSeasonId.value : undefined
    const playlistItems = playlistRoute
      ? await collectPlayable(account, { kind: 'children', id: playlistRoute.id, title: playlistRoute.title, libraryId: playlistRoute.libraryId }, options.value)
      : undefined
    const queue = playlistItems
      ? (playlistItems.length ? playlistItems : item?.playable ? [item] : [])
      : episode
        ? await collectEpisodeQueue(account, episode, seasonId)
        : item?.playable ? [item]
        : await collectPlayable(account, item?.isDirectory ? { kind: 'children', id: item.id, title: item.name } : target.kind === 'detail' ? { ...target, kind: 'children' } : target.kind === 'person' ? { ...target, kind: 'category', category: 'all', id: target.libraryId } : target, options.value)
    if (scope !== generation || !isCurrentAccount(account)) return
    const rows = queue.map(row => ({ ...serverPlaybackItem(row, account), tracks: row.id === item?.id ? tracks : undefined }))
    const activeId = playlistRoute ? item?.id : episode?.id
    const index = activeId ? queue.findIndex(row => row.id === activeId) : -1
    const selected = rows[index]
    const catalog = useVideoCatalog()
    if (selected && mode === 'play') await catalog.play(selected, rows)
    else await catalog.playMany(selected && mode === 'loop' ? [...rows.slice(index), ...rows.slice(0, index)] : rows, mode)
  })
}
async function playServerCategory(accountId: string, category: string, mode: 'play' | 'loop' | 'shuffle' = 'play') { if (accountId !== props.account.id) throw new Error('请先切换到所属服务器'); const match = categories.find(c => c.id === category); if (!match) throw new Error('未知服务器分类'); await play(categoryRoute(match.id, match.title), mode) }
function askFavorite(target: BrowseRoute, item?: ServerItem) { menu.value = undefined; prompt.value = { kind: 'favorite', route: target.kind === 'detail' && item ? childRoute(item) : target, item, value: target.title } }
function favoriteSelectedLibraries() { favoriteQueue.value = selectedItems.value.map(childRoute); nextFavorite() }
function nextFavorite() { const next = favoriteQueue.value.shift(); if (next) askFavorite(next); else prompt.value = undefined }
function mutateFavorite(favorite: Favorite, patch?: Partial<Favorite>) { save({ ...preferences.value, favorites: patch ? preferences.value.favorites.map(f => f.key === favorite.key ? { ...f, ...patch } : f) : preferences.value.favorites.filter(f => f.key !== favorite.key) }); menu.value = undefined }
function openCover(favorite: Favorite) {
  menu.value = undefined
  prompt.value = { kind: 'cover', route: favorite.route, favorite, value: favorite.cover || '' }
  const rows = [...items.value, ...detailChildren.value, ...homeRows.value.flatMap(row => row.items), ...(detail.value ? [detail.value] : [])]
  coverChoices.value = [...new Map(rows.filter((row): row is ServerItem & { imagePath: string } => !!row.imagePath).map(row => [row.imagePath, { path: row.imagePath, title: row.name }])).values()]
}

async function chooseCoverImage() {
  const target = prompt.value, account = { ...props.account }
  if (target?.kind !== 'cover') return
  await safely(async () => {
    const image = await nativeCall<string | null>('choose_cover_image')
    if (image === null || !isCurrentAccount(account) || prompt.value !== target) return
    if (!isLocalCoverData(image)) throw new Error('请选择不超过 8 MB 的 PNG、JPEG 或 WebP 图片')
    target.value = image
  })
}
async function submitPrompt() {
  const value = prompt.value; if (!value) return
  const account = { ...props.account }
  await safely(async () => {
    if (value.kind === 'favorite') { save(putFavorite(preferences.value, value.route, value.value, !!value.item && !['folder', 'collectionfolder', 'userview'].includes(value.item.kind))); nextFavorite(); return }
    if (value.kind === 'rename' && value.favorite) { if (!value.value.trim()) throw new Error('请输入名称'); mutateFavorite(value.favorite, { title: value.value.trim() }) }
    if (value.kind === 'cover' && value.favorite) { if (!validServerCover(value.value)) throw new Error('封面必须是本地 PNG/JPEG/WebP 图片或无凭据的服务器相对路径'); mutateFavorite(value.favorite, { cover: value.value || undefined }) }
    if (value.kind === 'delete' && value.item) { if (!generalPreferences.fileManagement) throw new Error('文件管理已关闭'); if (value.item.kind === 'playlist') await deleteServerPlaylist(account, value.item.id); else await deleteServerMedia(account, value.item); if (isCurrentAccount(account)) { save({ ...preferences.value, favorites: preferences.value.favorites.filter(f => f.route.id !== value.item!.id) }); window.dispatchEvent(new CustomEvent('boxplayer:server-media-deleted', { detail: { accountId: account.id, itemId: value.item.id } })); if (route.value.kind === 'detail' && route.value.id === value.item.id) goBack(); else await load() } }
    if (isCurrentAccount(account)) { prompt.value = undefined; menu.value = undefined }
  })
}
async function updateItem(item: ServerItem, action: 'watched' | 'favorite', watched?: boolean) {
  const account = { ...props.account }
  const value=action==='favorite'?!item.favorite:watched??!item.watched
  await safely(async () => {
   if(action==='favorite'){await serverFavorite(account,item.id,value)}else await setWatched(account,item.id,value)
   if(!isCurrentAccount(account))return
   const rows=[item,...items.value,...libraries.value,...detailChildren.value,...(seasonEpisodes.value||[]),...similar.value,...homeRows.value.flatMap(row=>row.items),...(detail.value?[detail.value]:[])]
   const descendantIds=new Set<string>();if(action==='watched'&&['show','series','season'].includes(item.kind)){descendantIds.add(item.id);for(let pass=0;pass<rows.length;pass++)for(const row of rows)if(row.parentId&&descendantIds.has(row.parentId))descendantIds.add(row.id);if(detail.value?.id===item.id){for(const row of [...detailChildren.value,...(seasonEpisodes.value||[])])descendantIds.add(row.id)}}
   for(const row of rows)if(row.id===item.id||descendantIds.has(row.id)){if(action==='favorite')row.favorite=value;else{row.watched=value;row.progress=value?100:0}}
   menu.value=undefined
   window.dispatchEvent(new CustomEvent('boxplayer:server-home-changed',{detail:account.id}))
  })
}
async function toggleContentFavorite() { const target = menu.value; if (!target) return; if (target.item) { await updateItem(target.item, 'favorite'); return } const account = { ...props.account }; await safely(async () => { const item = await serverDetail(account, target.target.id!); await serverFavorite(account, item.id, !item.favorite); if (isCurrentAccount(account)) menu.value = undefined }) }
async function download(item: ServerItem) { const account = { ...props.account }; await safely(async () => { const result = await nativeCall<boolean>('source_download', { accountId: account.id, fileId: item.id, name:item.versions?.find(version=>version.id===getServerPlaybackSource(account.id,item.id))?.fileLabel||item.name,...(getServerPlaybackSource(account.id,item.id)?{preferredSourceId:getServerPlaybackSource(account.id,item.id)}:{}) }); if (result && isCurrentAccount(account)) { status.value = '已加入下载任务'; emit('download-queued', item.id) } }) }
async function downloadCollection(scope:'season'|'series'){const id=scope==='series'?detail.value?.id:selectedSeasonId.value||detail.value?.id;if(!id)return;const account={...props.account};await safely(async()=>{const rows=await collectPlayable(account,{kind:'children',id,title:detail.value?.name||''});const count=await nativeCall<number>('server_download_collection',{accountId:account.id,files:rows.map(item=>({fileId:item.id,name:item.versions?.[0]?.fileLabel||item.name+'.mkv'}))});if(isCurrentAccount(account))status.value=count?'已下载 '+count+' 个文件':'已取消下载'})}
async function chooseDetailDownload(scope:'single'|'unwatched'|'all'){
 const target=downloadChoice.value;if(!target)return;downloadChoice.value=undefined
 if(scope==='single'){await download(target);return}
 const root=detail.value,account={...props.account},id=root&&['show','series','season'].includes(root.kind)?root.id:target.parentId
 if(!id){error.value='服务器未提供剧集所属目录';return}
 await safely(async()=>{const rows=(await collectPlayable(account,{kind:'children',id,title:root?.name||target.name})).filter(row=>scope!=='unwatched'||!row.watched);if(!rows.length){status.value='没有可下载的剧集';return}const count=await nativeCall<number>('server_download_collection',{accountId:account.id,files:rows.map(row=>({fileId:row.id,name:row.versions?.[0]?.fileLabel||row.name+'.mkv'}))});if(isCurrentAccount(account))status.value=count?'已加入下载任务':'已取消下载'})
}
function openPlaylists(item:ServerItem){playlistItem.value=item;playlistDialog.value=true;menu.value=undefined}
function setHome(key: string, visible: boolean) { changePreference({ home: visible ? [...new Set([...preferences.value.home, key])] : preferences.value.home.filter(k => k !== key) }); if (route.value.kind === 'home') void load() }
function moveHome(key: string, delta: number) { const keys = [...preferences.value.home], index = keys.indexOf(key), to = index + delta; if (index < 0 || to < 0 || to >= keys.length) return; [keys[index], keys[to]] = [keys[to]!, keys[index]!]; changePreference({ home: keys }); if (route.value.kind === 'home') void load() }
function changeLayout() { try { setLayout(layout.value === 'grid' ? 'list' : 'grid') } catch(e) { error.value = message(e) } }
function changeSort() { seed.value = Date.now(); void load() }
async function batchWatched(value: boolean) {
  const rows = [...selectedItems.value]
  const account = { ...props.account }
  const target = route.value
  await safely(async () => {
    try {
      for (const item of rows) {
        if (!isCurrentAccount(account) || route.value !== target) break
        await setWatched(account, item.id, value)
      }
    } finally {
      // A write may have reached the server even if its response failed.
      if (isCurrentAccount(account)) {
        window.dispatchEvent(new CustomEvent('boxplayer:server-home-changed', { detail: account.id }))
        if (route.value === target) await load()
      }
    }
  })
}

watch(title, value => emit('title', value), { immediate: true })
watch(() => history.value.length, value => emit('can-go-back', value > 0), { immediate: true })
const detailActive = computed(() => !!detail.value && ['detail', 'person'].includes(route.value.kind))
watch(detailActive, value => emit('detail-active', value), { immediate: true })
watch(route, value => emit('navigate', { ...value }), { immediate: true })
watch(() => props.searchRevision, () => {
  const query = props.searchQuery?.trim()
  if (!query) {
    if (route.value.kind === 'search') goBack()
    return
  }
  navigate({ kind: 'search', title: `搜索：${query}`, query }, {}, route.value.kind === 'search')
})
watch([() => props.account.id, () => props.account.providerId, () => props.account.baseUrl, () => props.account.userId, () => JSON.stringify(props.initialRoute), () => props.navigationRevision], () => {
  generation++; operation++; working.value = false; route.value = { ...(props.initialRoute || libraryRoot) }; history.value = route.value.kind === 'root' ? [] : [{ route: { ...libraryRoot }, options: resolveRouteBrowseOptions(libraryRoot), seed: seed.value }]; preferences.value = readPreferences(props.account.id); options.value = resolveRouteBrowseOptions(route.value); selected.value = []; selecting.value = false; menu.value = undefined; sortMenu.value = undefined; filterMenu.value = undefined; prompt.value = undefined; manager.value = false; playlistDialog.value = false; ratingItem.value = undefined; shareItem.value = undefined; libraries.value = []; favoriteQueue.value = []; status.value = ''
  const query = props.searchQuery?.trim()
  if (query && route.value.kind !== 'search') {
    rememberRoute()
    route.value = { kind: 'search', title: `搜索：${query}`, query }
    options.value = resolveRouteBrowseOptions(route.value)
  }
  void load()
}, { immediate: true })
function syncPreferences(event: Event) { if (event instanceof CustomEvent && event.detail !== props.account.id || event instanceof StorageEvent && event.key !== preferenceKey(props.account.id)) return; const value = readPreferences(props.account.id); if (JSON.stringify(value) === JSON.stringify(preferences.value)) return; preferences.value = value; if (route.value.kind === 'home') void load() }
window.addEventListener('boxplayer:server-home-changed', syncPreferences); window.addEventListener('storage', syncPreferences)
onBeforeUnmount(() => { alive = false; generation++; operation++; activeLoad?.abort(); stopSeasonLoad(); detailChildrenRequest.value?.abort(); detailChildrenRequest.value = undefined; plexCatalogPager = undefined; window.removeEventListener('boxplayer:server-home-changed', syncPreferences); window.removeEventListener('storage', syncPreferences) })
function onWorkspaceKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (filterMenu.value) {
      filterMenu.value = undefined
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (sortMenu.value) {
      sortMenu.value = undefined
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (menu.value) {
      menu.value = undefined
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (selecting.value) {
      if (selected.value.length > 0) {
        selected.value = []
      } else {
        selecting.value = false
      }
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (history.value.length > 0) {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (target?.closest('.electron-modal, [role="dialog"], [aria-modal="true"]')) return
      event.preventDefault()
      event.stopPropagation()
      goBack()
      return
    }
  }
}
defineExpose({ goBack, navigate, refresh: load, openLibraryRoot: () => navigate({ kind: 'root', title: '媒体库' }), openCategory: (category: Category, title?: string) => navigate(categoryRoute(category, title || categories.find(c => c.id === category)?.title || category)), playServerCategory, favoriteSelectedLibraries, openFavorite: (favorite: Favorite) => navigate(favorite.content ? { ...favorite.route, kind: 'detail' } : favorite.route), getPreferences: () => JSON.parse(JSON.stringify(preferences.value)) as ServerPreferences })
const { ambientStyle: serverAmbientStyle } = useWorkspaceAmbient({
  containerRef: serverRegion,
  resetKey: () => `${props.account.id}|${route.value.kind}|${route.value.id ?? ''}|${route.value.category ?? ''}|${route.value.facet ?? ''}|${route.value.value ?? ''}`,
  disabled: () => detailActive.value || route.value.kind === 'person',
})
</script>

<template>
<section ref="serverRegion" tabindex="-1" :aria-label="title" class="server-workspace" :class="{ 'server-workspace-detail': detailActive, 'has-workspace-ambient': Object.keys(serverAmbientStyle).length > 0 }" :style="serverAmbientStyle" :aria-busy="loading || working" @click.capture="captureMenu" @contextmenu.capture="captureMenu" @keydown="onWorkspaceKeydown">
  <AnchoredMenu v-if="sortMenu" compact :x="sortMenu.x" :y="sortMenu.y" label="服务器排序" @close="sortMenu=undefined"><div class="server-sort-menu"><button v-for="(value,id) in sortFields" :key="id" role="menuitemradio" :aria-checked="options.sort===id" @click="chooseSort(id)"><ArrowDown v-if="options.descending" :size="13" :style="{visibility:options.sort===id?'visible':'hidden'}"/><ArrowUp v-else :size="13" :style="{visibility:options.sort===id?'visible':'hidden'}"/><span>{{value[0]}}</span></button></div></AnchoredMenu>
  <AnchoredMenu v-if="filterMenu" compact :x="filterMenu.x" :y="filterMenu.y" label="服务器筛选" @close="filterMenu=undefined"><div class="server-sort-menu"><button v-for="choice in ([{label:'全部',value:undefined},{label:'未观看',value:'no'},{label:'已观看',value:'yes'}] as const)" :key="choice.label" role="menuitemradio" :aria-checked="(options.watched||undefined)===choice.value" @click="chooseWatchedFilter(choice.value)"><Check :size="13" :style="{visibility:(options.watched||undefined)===choice.value?'visible':'hidden'}"/><span>{{choice.label}}</span></button></div></AnchoredMenu>
  <Teleport v-if="toolbarReady" :disabled="!toolbarTarget" :to="toolbarTarget || 'body'"><div v-if="!['detail','person'].includes(route.kind)" class="server-toolbar" @click.capture="captureMenu">
    <template v-if="route.kind==='home'"><button class="round-button" aria-label="媒体管理" @click="manager=true"><List :size="18"/></button><button class="round-button" aria-label="横版海报" @click="changePreference({portrait:false})"><Grid2X2 :size="18"/></button><button class="round-button" aria-label="竖版海报" @click="changePreference({portrait:true})"><List :size="18"/></button><ServerSwitcher :account="account" @select="emit('switch-account',$event)"/></template>
    <template v-else>
    <button class="round-button" :aria-label="layout==='grid'?'列表视图':'网格视图'" @click="changeLayout()"><Grid2X2 v-if="layout==='grid'" :size="18"/><List v-else :size="18"/></button>
    <button v-if="routeSupportsFilter(route)" class="round-button" data-testid="server-filter-button" aria-label="筛选" @click="openFilter"><ListFilter :size="16"/></button>
    <button v-if="route.kind==='root'" class="round-button" aria-label="排序" @click="toggleRootSort"><ArrowDown v-if="options.descending" :size="16"/><ArrowUp v-else :size="16"/></button>
    <button v-else class="round-button sort-button server-sort-button" aria-label="排序" @click="openSort"><span>{{sortFields[options.sort || 'sortName']?.[0] || '标题'}}</span><ArrowDown v-if="options.descending" :size="16"/><ArrowUp v-else :size="16"/></button>
    <button class="round-button more-button" aria-label="更多媒体操作" @click="openMenu(route,undefined,undefined,true)"><MoreHorizontal :size="18"/><ChevronDown :size="10"/></button>
    </template>
  </div></Teleport>
  <h1 v-if="!toolbarTarget && !detailActive">{{ title }}</h1>
  <div v-if="pageLoadFailed" class="server-load-error" role="alert">
    <span>{{ error }}</span>
    <button type="button" class="server-load-retry" :disabled="loading" @click="retryWithFocus($event, serverRegion, retryPageLoad, '.library-card[tabindex]')">重试</button>
  </div>
  <p v-else-if="error" role="alert">{{ error }} <button :disabled="loading" @click="load()">重试</button></p>
  <p v-if="status && route.kind !== 'detail'" role="status">{{ status }}</p>
  <ContentLoading v-if="loading && !detailActive && nextOffset === undefined && (route.kind !== 'home' || !homeRows.length)" class="server-load-indicator" />
  <div v-if="route.kind === 'home'" class="server-home">
    <nav class="workspace-tabs"><button :class="{active:route.kind==='home'}" @click="navigate({kind:'home',title:account.name})">主屏幕</button><button @click="navigate({kind:'search',title:'搜索',query:''})">搜索</button><button @click="navigate({kind:'root',title:'媒体库'})">媒体库</button></nav>
    <section v-if="preferences.favorites.some(f => !f.hiddenOnHome)"><h2>收藏夹</h2><div class="category-grid"><article v-for="favorite in preferences.favorites.filter(f => !f.hiddenOnHome)" :key="favorite.key"><button @click="navigate(favorite.content ? { ...favorite.route, kind: 'detail' } : favorite.route)" @contextmenu.prevent="openMenu(favorite.route, undefined, favorite)"><span v-if="favorite.cover" class="favorite-art"><ServerArtwork :account="account" :path="favorite.cover" :alt="favorite.title" /></span>{{ favorite.title }}</button><button :aria-label="favorite.title + '菜单'" @click="openMenu(favorite.route, undefined, favorite)"><MoreHorizontal :size="16" :stroke-width="1.75" /></button></article></div></section>
    <!-- Keep preview state in each shelf. A new Home load still re-observes the replacement rows. -->
    <ServerWorkspaceHomeShelf v-for="row in homeRows" :key="generation + ':' + row.key"
      :row="row" :account="account" :portrait="preferences.portrait" :read-artwork="homeArtwork.read"
      @visible="visible => setHomeRowVisibility(row, visible, nearbyHomeRows)"
      @in-viewport="visible => setHomeRowVisibility(row, visible, viewportHomeRows)"
      @play="item => play(itemRoute(item), 'play', item)"
      @select="select" @more="navigate(row.route)" @retry="loadHomeRow(row, true)"
      @context="(event, item) => { captureMenu(event); openMenu(itemRoute(item), item) }"
    />
    <ServerStatsRow v-if="homeStatistics" :statistics="homeStatistics"/>
  </div>
  <ServerDetail v-else-if="route.kind === 'detail' && detail"
    :item="detail" :account="account" :children="detailChildren" :episodes="seasonEpisodes"
    :selected-season-id="selectedSeasonId" :season-loading="!!seasonRequest" :season-error="seasonError"
    :similar="similar" :busy="working" :menu-entries="detailMenuEntries"
    @back="goBack" @play="(item, tracks) => play(itemRoute(item), 'play', item, tracks)" @action="detailAction"
    @play-extra="clip => safely(() => useVideoCatalog().play(serverPlaybackItem(clip, account)))"
    @select="select" @person="openPerson" @season="loadSeason"
    @facet="(facet, value) => navigate({ kind: 'category', category: 'all', id: route.libraryId, libraryId: route.libraryId, facet, value, title: value })">
    <section v-if="childrenOffset != null || detailError || status" class="tags-section">
      <button v-if="childrenOffset != null" :disabled="loading" @click="moreDetailChildren">加载更多剧集</button>
      <p v-if="detailError" role="alert">{{ detailError }} <button @click="load()">重试</button></p>
      <p v-if="status" role="status">{{ status }}</p>
    </section>
  </ServerDetail>
  <template v-else>
    <ServerPersonPage v-if="route.kind==='person'&&detail" :person="detail" :account="account" :items="visibleItems" @back="goBack" @select="select" @favorite="updateItem(detail,'favorite')" @more="openPersonSection"/><p v-if="route.kind==='person'&&detailError" role="alert">{{detailError}}</p>
    <div v-if="route.facet && !route.value" class="category-grid"><div v-for="group in facets" :key="group.value"><button @click="navigate({ ...route, value: group.value, title: group.label })" @contextmenu.prevent="openMenu({ ...route, value: group.value, title: group.label })">{{ group.label }} <span v-if="group.count != null">({{ group.count }})</span></button><button :aria-label="group.value + '菜单'" @click="openMenu({ ...route, value: group.value, title: group.label })"><MoreHorizontal :size="16" :stroke-width="1.75" /></button></div></div>
    <div v-if="route.kind==='search'" class="search-shell search-shell-media-server"><form @submit.prevent="navigate({...route,query:serverSearch})"><input v-model="serverSearch" class="search-input search-input-hero" aria-label="搜索服务器" placeholder="搜索电影、电视剧和演职人员" type="search"/></form><ServerPosterRow v-for="section in searchSections" :key="section.key" :title="section.title" :items="section.items" :account="account" :landscape="section.key==='episode'" @select="select" @context="(event,item)=>{captureMenu(event);openMenu(itemRoute(item),item)}"/></div>
    <ul v-if="route.category === 'music' && visibleItems.length" class="server-music-tracks">
      <li v-for="track in visibleItems" :key="track.id">{{ track.name }}</li>
    </ul>
    <ServerListing v-else-if="route.kind!=='person'&&route.kind!=='search'&&(!route.facet||route.value)&&visibleItems.length" :items="visibleItems" :account="account" :mode="layout" :root="route.kind==='root'" :landscape="!preferences.portrait" :selection="selecting?selected:undefined" :busy="working" @select="select" @context="(event,item)=>{captureMenu(event);openMenu(itemRoute(item),item)}" @watched="item=>updateItem(item,'watched')" @download="download"/>
    <div v-if="selecting&&route.kind!=='root'" class="selection-bar">
      <span>已选择 {{ selected.length }} 项</span>
      <button @click="selected = selected.length === items.length ? [] : items.map(i => i.id)">全选／取消全选</button>
      <button :disabled="!selected.length || working" @click="batchWatched(true)">标记为已观看</button>
      <button :disabled="!selected.length || working" @click="batchWatched(false)">标记为未观看</button>
    </div>
    <div v-if="nextOffset !== undefined" ref="pageEnd" class="server-page-end">
      <ContentLoading v-if="loading" />
      <p v-else-if="appendError" role="alert">{{ appendError }} <button type="button" @click="load(true)">重试</button></p>
    </div>
    <p v-if="!loading && !error && nextOffset === undefined && ['root', 'category', 'children', 'search'].includes(route.kind) && (route.facet && !route.value ? !facets.length : !items.length)" class="server-empty" role="status">
      {{ route.kind === 'root' ? '此服务器暂无可浏览的媒体库' : route.kind === 'search' && route.query?.trim() ? '未找到匹配的媒体' : '暂无媒体内容' }}
    </p>
  </template>
  <AnchoredMenu v-if="menu" :x="menuAnchor.x" :y="menuAnchor.y" :label="menu.target.title+'菜单'" @close="menu=undefined">
    <template v-if="menu.target.kind === 'root'"><button v-if="menu.toolbar" role="menuitem" @click="menu=undefined; navigate({kind:'home',title:account.name})">此服务器主屏幕</button><button role="menuitem" @click="selecting = !selecting; selected = []; menu = undefined">{{ selecting ? '完成选择' : '选择' }}</button><button role="menuitem" @click="menu = undefined; toggleRootSort()">排序方式: 名称</button><button role="menuitem" :disabled="!selecting" @click="favoriteSelectedLibraries(); menu = undefined">添加到收藏夹</button><button role="menuitem" disabled>启用密码锁</button></template>
    <template v-else-if="menu.toolbar&&!menu.item"><button role="menuitem" :disabled="working || (!selecting && (!['category','children'].includes(route.kind) || route.category === 'music' || !visibleItems.length || (route.facet && !route.value)))" @click="selecting = !selecting; selected = []; menu = undefined"><SquareCheck :size="14"/>{{ selecting ? '完成选择' : '选择' }}</button><button role="menuitem" @click="cycleToolbarSort"><ArrowDown v-if="options.descending" :size="14"/><ArrowUp v-else :size="14"/>排序方式: {{{title:'片名',addedAt:'添加日期',premiereDate:'上映日期'}[toolbarBrowseSort]}}</button><button v-for="id in ['play','loop','shuffle']" :key="id" role="menuitem" disabled><component :is="id==='play'?Play:id==='loop'?Repeat:Shuffle" :size="14"/>{{{play:'播放',loop:'循环播放',shuffle:'随机播放'}[id]}}</button><template v-if="menu.favorite"><button role="menuitem" @click="mutateFavorite(menu!.favorite!)">从收藏夹中移除</button><button role="menuitem" @click="prompt={kind:'rename',route:menu!.target,favorite:menu!.favorite,value:menu!.favorite!.title};menu=undefined">重命名收藏夹</button><button role="menuitem" @click="safely(async()=>mutateFavorite(menu!.favorite!,{hiddenOnHome:!menu!.favorite!.hiddenOnHome}))">{{menu.favorite.hiddenOnHome?'在主屏幕显示':'在主屏幕隐藏'}}</button><button role="menuitem" @click="openCover(menu.favorite)">选择封面</button></template><button v-else role="menuitem" @click="askFavorite(menu!.target)"><Star :size="14"/>添加到收藏夹</button></template>
    <template v-else-if="menu.item&&!['folder','collectionfolder','userview'].includes(menu.item.kind)"><MediaPosterMenu server :tv="['series','show','season'].includes(menu.item.kind)" :watched="menu.item.watched" :favorite="menu.item.favorite" :disabled="[...(menu.item.kind==='season'?['rating' as const]:[]),...(!isServerPlaylistCandidate(menu.item)?['playlist' as const]:[])]" @action="action=>{const item=menu!.item!;menu=undefined;detailAction(action,item)}"/></template>
    <template v-else><button v-for="mode in (['play','loop','shuffle'] as const)" :key="mode" role="menuitem" :disabled="working" @click="play(menu.target,mode,menu.item);menu=undefined">{{{play:'播放',loop:'循环播放',shuffle:'随机播放'}[mode]}}</button><template v-if="menu.favorite?.content"><button role="menuitem" @click="toggleContentFavorite">收藏</button><button role="menuitem" @click="openCover(menu.favorite)">选择封面</button></template><template v-else-if="menu.favorite"><button role="menuitem" @click="safely(async()=>mutateFavorite(menu!.favorite!))">从收藏夹中移除</button><button role="menuitem" @click="prompt={kind:'rename',route:menu.target,favorite:menu.favorite,value:menu.favorite.title};menu=undefined">重命名收藏夹</button><button role="menuitem" @click="safely(async()=>mutateFavorite(menu!.favorite!,{hiddenOnHome:!menu!.favorite!.hiddenOnHome}))">{{menu.favorite.hiddenOnHome?'在主屏幕显示':'在主屏幕隐藏'}}</button><button role="menuitem" @click="openCover(menu.favorite)">选择封面</button></template><button v-else role="menuitem" @click="askFavorite(menu.target,menu.item)">添加到收藏夹</button></template>

  </AnchoredMenu>
  <ServerHomeManager v-if="manager" :choices="choices" :visible="effectiveHomeKeys" @close="manager=false" @save="keys=>{changePreference({home:keys,homeCustomized:true});manager=false;if(route.kind==='home')void load()}"/>
  <ElectronModal v-if="prompt" :title="prompt.kind==='delete'?'确认删除':prompt.kind==='cover'?'选择封面':prompt.kind==='rename'?'重命名收藏夹':'添加到收藏夹'" :busy="working" @close="prompt=undefined;favoriteQueue=[]" @submit.prevent="submitPrompt"><form class="server-prompt-form" :aria-label="prompt.kind === 'delete' ? '确认删除' : '收藏夹设置'"><p v-if="prompt.kind === 'delete'">{{ prompt.value }}：此操作会删除服务器中的内容。</p><div v-if="prompt.kind === 'cover'"><button type="button" :disabled="working" @click="chooseCoverImage">选择图片</button><button type="button" :disabled="working" @click="prompt.value = ''">恢复默认封面</button><span v-if="prompt.value" class="cover-choice"><ServerArtwork :account="account" :path="prompt.value" alt="封面预览" /></span></div><label v-if="prompt.kind !== 'delete' && !isLocalCoverData(prompt.value)">{{ prompt.kind === 'cover' ? '或使用服务器图片相对路径' : '名称' }}<input v-model="prompt.value" :required="prompt.kind !== 'cover'" /></label><div v-if="prompt.kind === 'cover'" class="cover-grid"><button v-for="cover in coverChoices" :key="cover.path" type="button" :aria-pressed="prompt.value === cover.path" @click="prompt.value = cover.path"><span class="cover-choice"><ServerArtwork :account="account" :path="cover.path" :alt="cover.title" /></span>{{ cover.title }}</button></div><div class="server-prompt-footer"><button type="button" @click="prompt=undefined;favoriteQueue=[]">取消</button><button :disabled="working" class="primary">保存</button></div></form></ElectronModal>
  <DownloadChoiceDialog v-if="downloadChoice" :single-disabled="!downloadChoice.playable" @close="downloadChoice=undefined" @choose="chooseDetailDownload"/>
  <ServerPlaylistPicker v-if="playlistDialog&&playlistItem" :account="account" :item="playlistItem" @close="playlistDialog=false"/>
  <ServerRating v-if="ratingItem" :item="ratingItem" :account-id="account.id" @close="ratingItem = undefined" @rated="status = '个人评分已保存'" /><ServerShare v-if="shareItem" :item="shareItem" @close="shareItem = undefined" />

</section>
</template>

<style scoped>
.server-page-end{min-height:1px;text-align:center}
.server-page-end :deep(.content-loading){min-height:48px;height:auto}
.server-workspace.has-workspace-ambient{background-color:var(--workspace-ambient-light-bg, var(--bp-surface-canvas));background-image:radial-gradient(ellipse 95% 48% at 50% 0%, var(--workspace-ambient-light-glow, transparent), transparent 72%);transition:background-color .26s ease}
:root.dark .server-workspace.has-workspace-ambient,body[arco-theme='dark'] .server-workspace.has-workspace-ambient{background-color:var(--workspace-ambient-dark-bg, var(--bp-surface-canvas));background-image:radial-gradient(ellipse 95% 48% at 50% 0%, var(--workspace-ambient-dark-glow, transparent), transparent 72%)}
.server-workspace.server-workspace-detail{padding:0}
.server-workspace-detail:has(> .media-detail){height:100%}
.server-load-indicator.content-loading{position:sticky;top:calc(50vh - 54px);height:0;min-height:0;overflow:visible;z-index:2;pointer-events:none}
.server-load-error{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:16px;padding:14px 18px;border:1px solid var(--border);border-radius:16px;background:var(--secondary)}
.server-load-error span{min-width:0;overflow-wrap:anywhere}
.server-load-error .server-load-retry{flex-shrink:0;min-height:36px;padding:6px 14px;border:0;border-radius:8px;background:var(--primary);color:var(--primary-foreground);font-weight:600}
.server-empty{margin:0;padding:48px 16px;text-align:center;color:var(--muted-text)}
.server-music-tracks{list-style:none;margin:0;padding:0}
.server-music-tracks li{padding:12px 8px;border-bottom:1px solid var(--border)}
.server-load-retry:focus-visible{outline:2px solid var(--primary);outline-offset:3px}
.cover-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.cover-choice{display:block;width:100%;aspect-ratio:2/3;overflow:hidden}.cover-grid button[aria-pressed=true]{outline:2px solid var(--primary)}.server-workspace{padding:16px;min-height:100%;color:var(--foreground,#eee)}button,input,select{font:inherit;color:inherit;background:var(--secondary,#29292e);border:1px solid #7774;border-radius:var(--bp-radius-sm);padding:7px 11px}button{cursor:pointer}button:disabled{opacity:.4;cursor:default}button:hover:not(:disabled){border-color:var(--primary)}h1{font-size:var(--bp-type-page-title-size)}h2{font-size:var(--bp-type-section-title-size)}.server-toolbar,.server-filters,header,.selection-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.server-toolbar{margin-bottom:12px}.server-filters{margin:14px 0}.server-filters input{width:120px}header h2{margin-right:auto}.category-grid{display:flex;gap:12px;flex-wrap:wrap;margin:18px 0}.server-home{display:grid;gap:20px}.server-shelf{display:flex;gap:16px;overflow-x:auto;padding:8px 0}.server-shelf article{flex:0 0 150px;min-width:0}.poster{display:block;width:100%;aspect-ratio:2/3;padding:0;overflow:hidden;position:relative;border:0;background:#25252a}.landscape .poster{aspect-ratio:16/9}.landscape article{flex-basis:240px}.server-items.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:22px 16px}.server-items article{min-width:0}.server-items .item-title{background:transparent;border:0;padding-left:0;text-align:left}.server-items.list{display:flex;flex-direction:column;gap:12px}.list article{display:flex;gap:18px;border-bottom:1px solid #7773;padding-bottom:12px;align-items:center}.list .poster{width:90px;flex-shrink:0}.list article>div{flex:1}.selected{outline:2px solid var(--primary);outline-offset:4px}.selected-indicator{position:absolute;top:8px;left:8px;color:var(--primary);background:#111b;font-size:24px}.server-detail{display:flex;gap:28px}.detail-art{width:230px;aspect-ratio:2/3;flex-shrink:0}.server-detail>div:last-child{max-width:850px}.server-detail button{margin:5px}.dialog-backdrop{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:#0008;padding:24px}.server-dialog,.server-menu{display:flex;flex-direction:column;gap:10px;background:var(--background,#202025);padding:24px;border:1px solid #7775;border-radius:var(--bp-radius-md);max-height:85vh;overflow:auto;min-width:290px;max-width:650px}.server-menu button{text-align:left}.server-dialog label{display:flex;gap:8px;align-items:center}.server-dialog input:not([type=checkbox]){min-width:220px}.favorite-art{display:block;width:160px;aspect-ratio:16/9}.selection-bar{position:sticky;bottom:10px;background:var(--background,#202025);padding:14px}.server-items p{opacity:.7;font-size:13px}@media(max-width:640px){.server-detail{flex-direction:column}.server-items.grid{grid-template-columns:repeat(auto-fill,minmax(115px,1fr))}}
.server-toolbar{margin:0;flex-wrap:nowrap}.server-toolbar .round-button{display:flex;align-items:center;justify-content:center;gap:6px;height:36px;min-width:36px;width:36px;padding:0;border:1px solid var(--control-border);border-radius:var(--bp-radius-pill);background:var(--control-surface)}.server-toolbar .more-button{gap:2px;width:48px}</style>

<style scoped>.server-prompt-form{display:grid;gap:12px}.server-prompt-form label{display:grid;gap:8px}.server-prompt-form input{height:32px;border:0;background:var(--secondary)}.server-prompt-footer{display:flex;justify-content:flex-end;gap:12px;margin:24px -20px -24px;padding:16px 20px;border-top:1px solid var(--border)}.server-prompt-footer .primary{background:var(--primary);color:white}.workspace-tabs{display:flex;justify-content:center;gap:20px}.workspace-tabs button{border:0;background:transparent}.workspace-tabs .active{color:var(--primary)}.search-shell input{width:100%;height:44px;border-radius:24px;padding:0 18px}</style>
<style scoped>.server-toolbar{gap:12px}.server-toolbar .server-sort-button{width:auto;min-width:72px;max-width:240px;gap:7px;padding:0 12px;background:var(--secondary);color:var(--primary)}.server-sort-menu{min-width:132px;padding:4px;max-height:calc(100vh - 90px);overflow-y:auto}.server-sort-menu button{display:flex;align-items:center;gap:7px;min-height:25px;padding:3px 7px;font-size:13px}.sort-menu-spacer{width:13px;flex-shrink:0}.server-sort-divider{height:1px;margin:5px 3px;background:var(--border)}.server-workspace{padding:22px 36px}</style>
