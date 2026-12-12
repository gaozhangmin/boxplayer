<script setup lang="ts">
import SortMenuButton from '@/features/files/SortMenuButton.vue'
import {useLocale as useSortLocale} from '@/features/files/electron/i18n'
import {fileLabels} from '@/features/files/fileLabels'
import {useFileSourcesStore} from '@/stores/fileSources'
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import {intelligenceFetch as fetch} from '@/features/intelligence/streamFetch'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch, type ComponentPublicInstance } from 'vue'
import { Search, X, File, Folder, ArrowUpRight, Film, Tv, Monitor, Clock, ChevronRight, Sparkles } from 'lucide-vue-next'
import { humanSize } from '../utils/format'
import { openWindow } from '@/platform/native'
import { planGlobalSearchSources, searchAllDrives, GlobalSearchError, searchResultGroupTitle, type SearchSourceIssue, type GlobalSearchResult } from '../utils/globalSearch'
import { createPanHubFetch, searchPanHubStream, type PanHubMergedLinks } from '../utils/panHubSearch'
import PanHubResultGroup from './PanHubResultGroup.vue'
import PanHubHotSearches from './PanHubHotSearches.vue'
import PanHubTrending from './PanHubTrending.vue'
import PanHubMediaResults, { type TmdbMediaResult } from './PanHubMediaResults.vue'
import PanHubSearchBox from './PanHubSearchBox.vue'
import GlobalSearchResultWindow from './GlobalSearchResultWindow.vue'
import { checkAndIncrement } from '../utils/usageLimit'
import message from '../utils/message'
import Config from '../config'
import MediaAcquisitionTargetModal from '../components/MediaAcquisitionTargetModal.vue'
import type { MediaAcquisitionRequest, MediaAcquisitionState } from '@shared/types/mediaAcquisition'
import { listMediaAcquisitionStates } from '../services/mediaAcquisition/client'
import { t } from '../i18n'
import { isDocumentInsightFile, openDocumentInsight, toDocumentInsightSource } from '../services/documents/insight'

const HISTORY_KEY = 'global_search_history'
const MAX_HISTORY = 20
const PANHUB_API_BASE = `${Config.BOXPLAYER_API_URL.replace(/\/+$/, '')}/api`
const panHubFetch = createPanHubFetch(undefined,fetch)

const searchMode = ref<'local' | 'panhub'>('local')
const keyword = ref('')
const searchBox = ref<InstanceType<typeof PanHubSearchBox>>()
const resultsElement = ref<HTMLElement>()
const scrollElement = ref<HTMLElement>()
const results = shallowRef<GlobalSearchResult[]>([])
const searching = ref(false)
const searchFinished = ref(false)
const searchIssues = ref<SearchSourceIssue[]>([])
const selectedKey = ref<string>()
const keyboardSelection = ref(false)
const stoppedMode = ref<typeof searchMode.value | null>(null)
const searchTimer = ref<ReturnType<typeof setTimeout>>()
const searchId = ref(0)
const history = ref<string[]>([])
const collapsedGroups = ref<Set<string>>(new Set())
const historyCollapsed = ref(false)

function toggleGroup(key: string) {
  const next = new Set(collapsedGroups.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsedGroups.value = next
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    history.value = raw ? JSON.parse(raw) : []
  } catch {
    history.value = []
  }
}

function saveHistory() {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history.value))
}

function addToHistory(query: string) {
  const q = query.trim()
  if (q.length < 2) return
  history.value = [q, ...history.value.filter((h) => h !== q)].slice(0, MAX_HISTORY)
  saveHistory()
}

function removeHistoryItem(index: number) {
  history.value.splice(index, 1)
  saveHistory()
}

function clearHistory() {
  history.value = []
  saveHistory()
}

function useHistoryItem(query: string) {
  keyword.value = query
  nextTick(() => {
    searchBox.value?.focusInput?.()
  })
}

type SearchGroup = { key: string; title: string; items: GlobalSearchResult[] }

function resultKey(item: GlobalSearchResult) {
  return JSON.stringify([item.source, item.user_id, item.mediaServerId, item.id])
}

const sections = computed(() => {
  const cloud = { key: 'cloud' as const, title: 'search.cloudFiles' as const, icon: Folder, groups: [] as SearchGroup[], count: 0 }
  const ms = { key: 'ms' as const, title: 'search.mediaServers' as const, icon: Tv, groups: [] as SearchGroup[], count: 0 }
  const groups = new Map<string, SearchGroup>()
  for (const item of results.value) {
    const section = item.source === 'cloud' ? cloud : ms
    const title = searchResultGroupTitle(item)
    const key = JSON.stringify([section.key, title])
    let group = groups.get(key)
    if (!group) {
      group = { key, title, items: [] }
      groups.set(key, group)
      section.groups.push(group)
    }
    group.items.push(item)
    section.count++
  }
  return [cloud, ms].filter(section => section.count)
})

const navigation = computed(() => {
  const rows: { groupKey: string; index: number; result: GlobalSearchResult }[] = []
  const indices = new Map<string, number>()
  for (const section of sections.value) {
    for (const group of section.groups) {
      if (collapsedGroups.value.has(group.key)) continue
      group.items.forEach((result, index) => {
        indices.set(resultKey(result), rows.length)
        rows.push({ groupKey: group.key, index, result })
      })
    }
  }
  return { rows, indices }
})
watch(navigation, ({ rows, indices }) => {
  if (!selectedKey.value || !indices.has(selectedKey.value)) {
    selectedKey.value = rows[0] && resultKey(rows[0].result)
    keyboardSelection.value = false
  }
})

const windows = new Map<string, InstanceType<typeof GlobalSearchResultWindow>>()
function setResultWindow(key: string, instance: Element | ComponentPublicInstance | null) {
  if (instance) windows.set(key, instance as InstanceType<typeof GlobalSearchResultWindow>)
  else windows.delete(key)
}

const hasInput = computed(() => keyword.value.trim().length >= 2)
const showHistoryDrop = computed(() => !keyword.value.trim() && history.value.length > 0)
const hasBoth = computed(() => sections.value.length === 2)

// Keep the visible result at its previous vertical offset when a second pane arrives.
watch(hasBoth, async () => {
  const visible = resultsElement.value?.querySelectorAll<HTMLElement>('[data-result-key]')
  if (!visible) return
  for (const row of visible) {
    const scroller = row.closest<HTMLElement>('.gs-split-left, .gs-split-right, .gs-page-body')
    if (!scroller) continue
    const viewport = scroller.getBoundingClientRect()
    const rect = row.getBoundingClientRect()
    if (rect.bottom <= viewport.top || rect.top >= viewport.bottom) continue
    const key = row.dataset.resultKey
    const offset = rect.top - viewport.top - scroller.clientTop
    await nextTick()
    const target = key ? navigation.value.rows[navigation.value.indices.get(key) ?? -1] : undefined
    if (target) windows.get(target.groupKey)?.reveal(target.index, offset)
    break
  }
})

const isLocalMode = () => searchMode.value === 'local'
const isPanHubMode = () => searchMode.value === 'panhub'

const phLoading = ref(false); const phSearched = ref(false)
const phSearchPending = ref(false)
const phBlocked = ref('')
const showPublicDiscovery = computed(() => !phSearched.value && !phSearchPending.value && !phBlocked.value && stoppedMode.value !== 'panhub')
const phTotal = ref(0); const phMerged = shallowRef<PanHubMergedLinks>({})
const phError = ref(''); const phFilterPlatform = ref('all')
const phSortType = ref<'default'|'date-desc'|'date-asc'|'name-asc'|'name-desc'>('default')
const sortLocale=useSortLocale()
const phSortField=computed(()=>phSortType.value==='default'?'default':phSortType.value.split('-')[0]!)
const phSortOptions=computed(()=>[{value:'default',label:t('search.defaultSort'),directional:false},{value:'date',label:fileLabels(sortLocale.value).modified},{value:'name',label:fileLabels(sortLocale.value).name}])
function choosePhSort(value:string){phSortType.value=value==='default'?'default':(value+'-'+(phSortType.value.endsWith('-desc')?'desc':'asc')) as typeof phSortType.value}
function togglePhSort(){if(phSortType.value!=='default')phSortType.value=(phSortField.value+'-'+(phSortType.value.endsWith('-desc')?'asc':'desc')) as typeof phSortType.value}
const phElapsedMs = ref(0); let phController: AbortController|null = null
const phTmdbItems = ref<TmdbMediaResult[]>([])
const phTmdbLoading = ref(false)
const phTmdbError = ref('')
const acquisitionStates = ref<MediaAcquisitionState[]>([])
const acquisitionRequest = ref<MediaAcquisitionRequest | null>(null)
const acquisitionVisible = ref(false)
let acquisitionStateRequest: Promise<void> | undefined

const PH_PLATFORM_INFO: Record<string,{name:string;color:string}> = {
  aliyun:{name:'阿里云盘',color:'#7c3aed'},quark:{name:'夸克网盘',color:'#6366f1'},
  baidu:{name:'百度网盘',color:'#2563eb'},'115':{name:'115网盘',color:'#f59e0b'},
  xunlei:{name:'迅雷云盘',color:'#fbbf24'},uc:{name:'UC网盘',color:'#ef4444'},
  tianyi:{name:'天翼云盘',color:'#ec4899'},'123':{name:'123网盘',color:'#10b981'},
  mobile:{name:'移动云盘',color:'#0ea5e9'},pikpak:{name:'PikPak',color:'#f97316'},
  lanzou:{name:'蓝奏云',color:'#06b6d4'},magnet:{name:'磁力链接',color:'#64748b'},
  ed2k:{name:'电驴链接',color:'#475569'},others:{name:'其他网盘',color:'#6b7280'},
}
const phHasResults = computed(() => Object.keys(phMerged.value).length > 0)
const phPlatforms=computed(()=>{const p:{key:string;name:string;count:number}[]=[];for(const[k,v]of Object.entries(phMerged.value))p.push({key:k,name:PH_PLATFORM_INFO[k]?.name||k,count:v.length});return p})

async function phSearchTmdb(keyword: string, signal: AbortSignal) {
  phTmdbLoading.value = true
  phTmdbError.value = ''
  try {
    const query = new URLSearchParams({ query: keyword, language: 'zh-CN', include_adult: 'false', page: '1' })
    const response = await fetch(`${PANHUB_API_BASE}/tmdb/proxy/search/multi?${query}`, { signal })
    const payload = await response.json()
    if (signal.aborted) return
    if (!response.ok || (payload?.code !== undefined && payload.code !== 0)) throw new Error(payload?.message || t('search.tmdbFailed'))
    phTmdbItems.value = Array.isArray(payload?.results)
      ? payload.results.filter((item: TmdbMediaResult) => item?.media_type === 'movie' || item?.media_type === 'tv').slice(0, 10)
      : []
  } catch (error: any) {
    if (!signal.aborted && error?.name !== 'AbortError') phTmdbError.value = t('search.tmdbFailed')
  } finally {
    if (!signal.aborted) phTmdbLoading.value = false
  }
}

function phAcquire(request: MediaAcquisitionRequest) {
  acquisitionRequest.value = request
  acquisitionVisible.value = true
}

function refreshAcquisitionStates() {
  acquisitionStateRequest ??= listMediaAcquisitionStates()
    .then(states => { acquisitionStates.value = states })
    .catch(() => { /* Search can run without acquisition state. */ })
    .finally(() => { acquisitionStateRequest = undefined })
  return acquisitionStateRequest
}

watch(searchMode, (mode, _previous, onCleanup) => {
  if (mode !== 'panhub') return
  void refreshAcquisitionStates()
  const timer = setInterval(refreshAcquisitionStates, 2000)
  onCleanup(() => clearInterval(timer))
})

function onAcquisitionVisibleChange(visible: boolean) {
  acquisitionVisible.value = visible
  if (!visible) acquisitionRequest.value = null
}

function onAcquisitionCreated() {
  void refreshAcquisitionStates()
}

async function phDoSearch(preserveResults: boolean){
  phSearchPending.value = false
  if (phLoading.value) return
  const kw=keyword.value.trim()
  if(kw.length<2){phMerged.value={};phSearched.value=false;return}
  const usage = checkAndIncrement('panHubSearch')
  if(!usage.allowed){phBlocked.value=usage.message || t('search.limitUsed');return}
  phBlocked.value='';stoppedMode.value=null
  addToHistory(kw)
  if(phController)phController.abort()
  const controller=new AbortController()
  phController=controller
  phLoading.value=true;phSearched.value=true
  phError.value='';phTmdbError.value=''
  if(!preserveResults){phTotal.value=0;phMerged.value={};phTmdbItems.value=[];phFilterPlatform.value='all';phSortType.value='default'}
  const start=Date.now()
  try{
    panHubFetch(`${PANHUB_API_BASE}/hot-searches`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({term:kw})}).catch(()=>{})
    void phSearchTmdb(kw, controller.signal)
    const result=await searchPanHubStream({
      apiBase:PANHUB_API_BASE,
      keyword:kw,
      signal:controller.signal,
      fetchImpl:panHubFetch,

      onProgress:(merged,total)=>{
        if(phController!==controller||controller.signal.aborted)return
        phMerged.value=merged;phTotal.value=total
      }
    })
    if(phController!==controller||controller.signal.aborted)return
    phMerged.value=result.merged;phTotal.value=result.total
    if(result.failedSources>0)phError.value=t(result.successfulSources===0 && !result.total ? 'search.sourcesUnavailable' : 'search.publicIncomplete')
  }catch(e:any){if(phController!==controller||controller.signal.aborted||e?.name==='AbortError')return;phError.value=t('search.networkFailed')}
  finally{if(phController===controller){phLoading.value=false;phElapsedMs.value=Date.now()-start}}
}
function phReset(){if(phController)phController.abort();phController=null;phLoading.value=false;phSearched.value=false;phError.value='';phTotal.value=0;phMerged.value={};phTmdbItems.value=[];phTmdbError.value='';phTmdbLoading.value=false;keyword.value=''}
function phHotSelect(term: string) { keyword.value = term; nextTick(onSearchBoxSubmit) }
function phConfirmMagnetDownload(_url:string,_title:string){message.warning('请通过媒体获取把磁力资源转存到网盘；此版本不提供独立磁力下载管理')}

function phFmt(ms:number):string{return ms<1000?`${ms}ms`:`${(ms/1000).toFixed(1)}s`}

function onSearchBoxSubmit() {
  if (searchTimer.value) clearTimeout(searchTimer.value)
  doSearch()
}

let searchController: AbortController | undefined
let completedLocalSearch: { query: string; sources: string; scroll?: number[] } | undefined

function resultScrollers() {
  return [
    scrollElement.value,
    resultsElement.value?.querySelector<HTMLElement>('.gs-split-left'),
    resultsElement.value?.querySelector<HTMLElement>('.gs-split-right'),
  ]
}

const fileSources = useFileSourcesStore()
const sourcePlan = computed(() => planGlobalSearchSources(fileSources.accounts))
const localScope = computed(() => {
  if (sourcePlan.value.some(source => source.searchable)) return 'available'
  if (fileSources.sourceListState === 'idle' || fileSources.sourceListState === 'loading') return 'loading'
  if (fileSources.sourceListState === 'error') return 'error'
  return sourcePlan.value.length || fileSources.snapshot.localFolders.length ? 'browseOnly' : 'none'
})
const openingSources = ref(false)
const openSourcesFailed = ref(false)
async function manageSources() {
  if (openingSources.value) return
  openingSources.value = true
  openSourcesFailed.value = false
  try { await openWindow('sources', 'shares') }
  catch { openSourcesFailed.value = true }
  finally { openingSources.value = false }
}
function refreshSources() { void fileSources.refresh().catch(() => { /* fileSources publishes the retry state. */ }) }
function localSourceIdentity() { return JSON.stringify(fileSources.accounts) }

// Preserve a drafted query while the source manager is open. Source snapshots
// arrive through the app's existing library:changed refresh, not polling.
watch(localScope, scope => {
  if (!isLocalMode()) return
  if (searchTimer.value) clearTimeout(searchTimer.value)
  searchId.value++
  completedLocalSearch = undefined
  searchController?.abort()
  searchController = undefined
  results.value = []; searchIssues.value = []; selectedKey.value = undefined
  searchFinished.value = false; keyboardSelection.value = false; stoppedMode.value = null
  openSourcesFailed.value = false
  searching.value = scope === 'available' && hasInput.value
  if (searching.value) searchTimer.value = setTimeout(doSearch, 0)
})

function pauseSearch() {
  stoppedMode.value = searchMode.value
  searchBox.value?.focusInput?.()
  if (searchTimer.value) clearTimeout(searchTimer.value)
  if (isPanHubMode()) {
    phSearchPending.value = false
    phController?.abort()
    phController = null
    phLoading.value = false
    phTmdbLoading.value = false
  } else {
    searchId.value++
    searchController?.abort()
    searching.value = false
  }
}

function retrySearch() {
  searchBox.value?.focusInput?.()
  doSearch(true)
}

function doSearch(preserveResults = false) {
  if (searchMode.value === 'panhub') { void phDoSearch(preserveResults); return }
  const q = keyword.value.trim()
  if (q.length < 2 || localScope.value !== 'available') {
    results.value = []
    selectedKey.value = undefined
    return
  }
  if (searchController && !searchController.signal.aborted) return
  stoppedMode.value = null
  addToHistory(q)
  const sources = localSourceIdentity()
  completedLocalSearch = undefined
  const id = ++searchId.value
  searching.value = true
  searchFinished.value = false
  searchIssues.value = []
  searchController = new AbortController()
  if (!preserveResults) results.value = []
  const publish = (items: GlobalSearchResult[]) => {
    if (id !== searchId.value) return
    if (items.length === results.value.length && items.every((item, index) => item === results.value[index])) return
    results.value = items
  }
  searchAllDrives(q, { signal: searchController.signal, onUpdate: publish }).then(items => {
    if (id !== searchId.value) return
    publish(items)
    completedLocalSearch = { query: q, sources }
  }).catch(error => {
    if (id !== searchId.value || error?.name === 'AbortError') return
    searchIssues.value = error instanceof GlobalSearchError ? error.issues : [{accountId:'',name:'',reason:'failed'}]
  }).finally(() => {
    if (id === searchId.value) {
      searchController = undefined
      searching.value = false
      searchFinished.value = true
    }
  })
}

// Process input before an explicit submit in the same Vue tick.
watch(keyword, () => {
  stoppedMode.value = null
  phBlocked.value = ''
  searchId.value++
  completedLocalSearch = undefined
  phSearchPending.value = false
  searchFinished.value = false
  searchIssues.value = []
  searchController?.abort()
  phController?.abort(); phController=null; phLoading.value=false; phTmdbLoading.value=false; phError.value=''; phTmdbError.value=''; phMerged.value={}; phTmdbItems.value=[]; phSearched.value=false
  results.value = []
  if (searchTimer.value) clearTimeout(searchTimer.value)
  selectedKey.value = undefined; keyboardSelection.value = false
  if (keyword.value.trim().length < 2) { searching.value = false; return }
  if (searchMode.value === 'panhub') { phSearchPending.value = true; searchTimer.value = setTimeout(doSearch, 300); return }
  searching.value = localScope.value === 'available'
  if (searching.value) searchTimer.value = setTimeout(doSearch, 300)
}, { flush: 'sync' })

watch(searchMode, async mode => {
  stoppedMode.value = null
  phBlocked.value = ''
  searchController?.abort()
  if (searchTimer.value) clearTimeout(searchTimer.value)
  const query = keyword.value.trim()
  if (mode === 'panhub') {
    if (completedLocalSearch) completedLocalSearch.scroll = resultScrollers().map(element => element?.scrollTop ?? 0)
    searchId.value++
    searching.value = false
    if (query.length >= 2) {
      phSearchPending.value = true
      searchTimer.value = setTimeout(doSearch, 0)
    }
    return
  }

  phController?.abort()
  phController = null
  phSearchPending.value = false
  phLoading.value = false
  phTmdbLoading.value = false
  if (query.length < 2 || localScope.value !== 'available') return
  const completed = completedLocalSearch
  if (completed?.query === query && completed.sources === localSourceIdentity()) {
    await nextTick()
    if (searchMode.value !== mode || completed !== completedLocalSearch) return
    resultScrollers().forEach((element, index) => {
      if (element) element.scrollTop = completed.scroll?.[index] ?? 0
    })
    return
  }

  results.value = []
  searchIssues.value = []
  searchFinished.value = false
  searching.value = true
  searchTimer.value = setTimeout(doSearch, 0)
})

async function handleClick(result:GlobalSearchResult){window.dispatchEvent(new CustomEvent('boxplayer:search-open-result',{detail:result}))}

function canAskDocument(result: GlobalSearchResult): boolean {
  return result.source === 'cloud' && isDocumentInsightFile(result)
}

function openDocumentAI(result: GlobalSearchResult, initialPrompt = '') {
  const source = toDocumentInsightSource(result, result.user_id)
  if (!source) return
  openDocumentInsight({ sources: [source], initialPrompt, scopeName: result.providerName })
}

function handleKeyDown(event: KeyboardEvent) {
  if (!isLocalMode() || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest?.('dialog, [role="dialog"], [aria-modal="true"]')) return
  if (event.key === 'Escape') {
    searchBox.value?.blurInput?.()
    keyboardSelection.value = false
    return
  }
  const resultButton = target?.closest?.('button.gs-result-open')
  if (target?.closest?.('button, summary') && !resultButton) return
  const { rows, indices } = navigation.value
  const current = selectedKey.value ? indices.get(selectedKey.value) ?? -1 : -1
  if (event.key === 'Enter') {
    if (resultButton || current < 0 || (!keyboardSelection.value && target instanceof HTMLInputElement)) return
    event.preventDefault()
    event.stopPropagation()
    handleClick(rows[current]!.result)
    return
  }
  if (!rows.length || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  const step = event.key === 'ArrowDown' ? 1 : -1
  const entering = target instanceof HTMLInputElement && !keyboardSelection.value
  const next = current < 0 || entering ? (step > 0 ? 0 : rows.length - 1) : (current + step + rows.length) % rows.length
  const row = rows[next]!
  selectedKey.value = resultKey(row.result)
  keyboardSelection.value = true
  windows.get(row.groupKey)?.reveal(row.index)
  if (resultButton) nextTick(() => {
    const buttons = resultsElement.value?.querySelectorAll<HTMLElement>('[data-result-key].selected .gs-result-open')
    buttons?.[0]?.focus({ preventScroll: true })
  })
}

function selectItem(item: GlobalSearchResult) {
  selectedKey.value = resultKey(item)
  keyboardSelection.value = false
}

function getExtBadge(ext: string) {
  return ext.split('/')[0].toLowerCase()
}

function mediaKindIcon(kind: string | undefined) {
  if (kind === 'movie' || kind === 'Movie') return Film
  if (kind === 'series' || kind === 'Series') return Tv
  return Monitor
}

function mediaKindLabel(kind: string | undefined) {
  if (kind === 'movie' || kind === 'Movie') return t('search.kindMovie')
  if (kind === 'series' || kind === 'Series') return t('search.kindSeries')
  if (kind === 'season' || kind === 'Season') return t('search.kindSeason')
  if (kind === 'episode' || kind === 'Episode') return t('search.kindEpisode')
  if (kind === 'person' || kind === 'Person') return t('search.kindPerson')
  if (kind === 'folder' || kind === 'Folder') return t('search.kindFolder')
  return kind
}

function handleOpenPanHubSearch(event: Event) {
  const requestedKeyword = (event as CustomEvent<{ keyword?: string }>).detail?.keyword?.trim() || ''
  if (requestedKeyword) sessionStorage.removeItem('boxplayer:pending-panhub-search')
  searchMode.value = 'panhub'
  keyword.value = requestedKeyword
  nextTick(onSearchBoxSubmit)
}

function consumePendingPanHubSearch() {
  const requestedKeyword = sessionStorage.getItem('boxplayer:pending-panhub-search')?.trim() || ''
  if (requestedKeyword) handleOpenPanHubSearch(new CustomEvent('boxplayer:open-panhub-search', { detail: { keyword: requestedKeyword } }))
}

onMounted(() => {
  if (fileSources.sourceListState === 'idle') refreshSources()
  loadHistory()
  window.addEventListener('boxplayer:open-panhub-search', handleOpenPanHubSearch)
  consumePendingPanHubSearch()
  nextTick(() => {
    searchBox.value?.focusInput?.()
  })
})

onUnmounted(() => {
  searchId.value++
  searchIssues.value = []
  searchController?.abort()
  if (searchTimer.value) clearTimeout(searchTimer.value)
  phController?.abort()
  window.removeEventListener('boxplayer:open-panhub-search', handleOpenPanHubSearch)
})
defineExpose({setQuery:(value:string)=>{keyword.value=value}})
</script>

<template>
  <div class="gs-page" @keydown.capture="handleKeyDown">
    <div class="gs-page-header">
      <div class="gs-page-tabs">
        <button type="button" :aria-pressed="searchMode === 'local'" :class="['gs-page-tab', searchMode === 'local' ? 'active' : '']" @click="searchMode = 'local'">{{ t('search.mine') }}</button>
        <button type="button" :aria-pressed="searchMode === 'panhub'" :class="['gs-page-tab', searchMode === 'panhub' ? 'active' : '']" @click="searchMode = 'panhub'">{{ t('search.aiSearch') }} <span class="gs-pro-badge">Pro</span></button>
      </div>

      <div v-if="$slots.actions" class="gs-header-actions"><slot name="actions" /></div>
      <PanHubSearchBox
        ref="searchBox" class="gs-search-field"
        v-model="keyword"
        :search-enabled="isPanHubMode() || localScope === 'available'"
        :loading="searchMode === 'local' ? searching : phLoading || phSearchPending"
        :searched="searchMode === 'local' ? searchFinished : phSearched"
        :placeholder="searchMode === 'panhub' ? t('search.placeholderPanHub') : t('search.placeholderLocal')"
        @search="onSearchBoxSubmit()"
        @pause="pauseSearch"
        @reset="searchMode === 'local' ? (keyword = '') : phReset()"
      />

      <div v-if="isPanHubMode() && keyword.trim() && !hasInput" class="gs-key-guide" role="status">{{ t('search.minChars') }}</div>
      <div v-else-if="isLocalMode() && navigation.rows.length" class="gs-key-guide">
        <span>{{ t('search.keyboardGuide') }}</span>
        <span class="sr-only" aria-live="polite" aria-atomic="true">{{ keyboardSelection && selectedKey ? navigation.rows[navigation.indices.get(selectedKey) ?? -1]?.result.name : '' }}</span>
      </div>
      <div v-if="showHistoryDrop && searchMode === 'local' && localScope === 'available'" class="gs-history-drop">
        <div class="gs-history-drop-header">
          <button type="button" class="gs-history-toggle" :aria-expanded="!historyCollapsed" @click="historyCollapsed = !historyCollapsed">
          <ChevronRight :size="12" :stroke-width="1.75" class="gs-chevron" :class="{ open: !historyCollapsed }" />
          <Clock :size="14" :stroke-width="1.75" />
          <span>{{ t('search.history') }}</span></button>
          <button class="gs-history-clear" type="button" @click.stop="clearHistory">{{ t('common.clear') }}</button>
        </div>
        <div v-show="!historyCollapsed" class="gs-history-list">
          <div v-for="(item, idx) in history" :key="idx" class="gs-history-item">
            <button class="gs-history-item-open" type="button" @click="useHistoryItem(item)">
              <Clock :size="13" :stroke-width="1.5" class="gs-history-item-icon" />
              <span class="gs-history-item-text">{{ item }}</span>
            </button>
            <button
              class="gs-history-item-del"
              type="button"
              :title="t('common.delete')"
              :aria-label="t('common.delete') + ' ' + item"
              @click="removeHistoryItem(idx)"
            >
              <X :size="12" :stroke-width="1.5" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <div ref="scrollElement" class="gs-page-body" :class="{ 'gs-page-body-split': isLocalMode() && hasBoth }">
      <div v-if="stoppedMode === searchMode && hasInput" class="gs-search-notice gs-stopped-notice">
        <span role="status">{{ t('search.stopped') }}</span>
        <button type="button" @click="retrySearch">{{ t('search.searchAgain') }}</button>
      </div>
      <template v-if="isLocalMode() && localScope !== 'available'">
        <ContentLoading v-if="localScope === 'loading'" class="gs-page-status" :label="t('search.checkSources')" />
        <div v-else class="gs-page-empty gs-scope-state" :data-scope="localScope">
          <h2>{{ t(localScope === 'error' ? 'search.checkSourcesFailed' : localScope === 'browseOnly' ? 'search.browseOnly' : 'search.noSources') }}</h2>
          <p>{{ t(localScope === 'error' ? 'search.checkSourcesRetryHint' : localScope === 'browseOnly' ? 'search.browseOnlyHint' : 'search.noSourcesHint') }}</p>
          <button v-if="localScope === 'error'" type="button" @click="refreshSources">{{ t('search.retry') }}</button>
          <button v-else type="button" :disabled="openingSources" @click="manageSources">{{ t('search.addSource') }}</button>
          <p v-if="openSourcesFailed" class="gs-source-action-error" role="status">{{ t('search.sourceManagerFailed') }}</p>
        </div>
      </template>
      <template v-else-if="isLocalMode()">
      <div v-if="searchIssues.length && hasInput" class="gs-search-notice" role="status" aria-live="polite">
        <span>{{ t(results.length > 0 ? 'search.partialFailure' : 'search.unavailable') }}</span>
        <details><summary>{{ t('search.sourceStatus') }}</summary>
          <ul><li v-for="issue in searchIssues" :key="issue.accountId">{{ issue.name }}{{ issue.name ? ' · ' : '' }}{{ t(issue.reason === 'unsupported' ? 'search.unsupportedSource' : 'search.sourceFailed') }}</li></ul>
        </details>
        <button type="button" :disabled="searching" @click="retrySearch">{{ t('search.retry') }}</button>
      </div>
      <ContentLoading v-if="searching && hasInput && !results.length" class="gs-page-status" :label="t('search.searching')" />
      <div v-else-if="!hasInput && !showHistoryDrop" class="gs-page-empty">
        <Search :size="64" :stroke-width="1" class="gs-page-empty-icon" />
        <div class="gs-page-empty-text">{{ t(keyword.trim() ? 'search.minChars' : 'search.startHint') }}</div>
        <div class="gs-page-empty-sub">{{ t('search.startSub') }}</div>
      </div>
      <div
        v-else-if="hasInput && searchFinished && !searchIssues.length && !results.length"
        class="gs-page-status" role="status"
      >
        {{ t('search.noResults', { keyword }) }}
      </div>

      <span v-if="searching && hasInput && results.length" class="sr-only" role="status">{{ t('search.searching') }}</span>
      <div v-if="sections.length" ref="resultsElement" class="gs-page-results" :class="{ 'gs-split-mode': hasBoth }">
        <div :class="{ 'gs-split': hasBoth }">
          <div v-for="section in sections" :key="section.key" :class="hasBoth ? (section.key === 'cloud' ? 'gs-split-left' : 'gs-split-right') : undefined">
            <div class="gs-section">
              <div class="gs-section-header">
                <component :is="section.icon" :size="hasBoth ? 16 : 18" :stroke-width="1.5" />
                <span>{{ t(section.title) }}</span>
                <span class="gs-section-count">{{ section.count }}</span>
              </div>
              <div v-for="group in section.groups" :key="group.key" :class="section.key === 'cloud' ? 'gs-page-group' : 'gs-ms-group'">
                <button type="button" class="gs-page-group-title" :aria-expanded="!collapsedGroups.has(group.key)" @click="toggleGroup(group.key)">
                  <ChevronRight :size="12" :stroke-width="1.75" class="gs-chevron" :class="{ open: !collapsedGroups.has(group.key) }" />
                  {{ group.title }} ({{ group.items.length }})
                </button>
                <GlobalSearchResultWindow
                  v-if="!collapsedGroups.has(group.key)"
                  :ref="instance => setResultWindow(group.key, instance)"
                  :count="group.items.length"
                  :layout="section.key === 'ms' ? 'posters' : 'files'"
                  :split="hasBoth"
                  :class="{ 'gs-ms-grid': section.key === 'ms' }"
                  v-slot="{ start, end }"
                >
                  <template v-for="item in group.items.slice(start, end)" :key="resultKey(item)">
                    <div v-if="section.key === 'cloud'" class="gs-page-result-item gs-cloud-item"
                      :class="{ selected: selectedKey === resultKey(item) }" :data-result-key="resultKey(item)"
                      @click="handleClick(item)" @pointermove="selectItem(item)">
                      <div class="gs-page-result-icon">
                        <component :is="item.isDir ? Folder : File" :size="hasBoth ? 18 : 20" :stroke-width="1.5" />
                      </div>
                      <div class="gs-page-result-body">
                        <button type="button" class="gs-page-result-name gs-result-open" :tabindex="selectedKey === resultKey(item) ? 0 : -1" @focus="selectItem(item)" @click.stop="handleClick(item)">{{ item.name }}</button>
                        <div v-if="item.path" class="gs-page-result-path">{{ item.path }}</div>
                        <div class="gs-page-result-meta">
                          <span v-if="item.ext" class="gs-page-ext">{{ getExtBadge(item.ext) }}</span>
                          <span v-if="item.size > 0">{{ humanSize(item.size) }}</span>
                          <span class="gs-page-source">{{ item.providerName }}</span>
                        </div>
                      </div>
                      <button v-if="canAskDocument(item)" type="button" class="gs-document-ai" title="使用 BoxPlayer AI 问答" @click.stop="openDocumentAI(item)"><Sparkles :size="14" />AI 问答</button>
                      <ArrowUpRight :size="hasBoth ? 14 : 16" :stroke-width="1.5" class="gs-page-result-go" />
                    </div>
                    <div v-else class="gs-ms-card" :class="{ selected: selectedKey === resultKey(item) }" :data-result-key="resultKey(item)"
                      @click="handleClick(item)" @pointermove="selectItem(item)">
                      <div class="gs-ms-poster-wrap">
                        <img v-if="item.poster" alt="" :src="item.poster" class="gs-ms-poster" loading="lazy" @error="($event.target as HTMLImageElement).style.display='none'" />
                        <div v-else class="gs-ms-poster-fallback">
                          <component :is="mediaKindIcon(item.itemType)" :size="hasBoth ? 24 : 28" :stroke-width="1.3" />
                        </div>
                        <div class="gs-ms-type-badge">{{ mediaKindLabel(item.itemType) }}</div>
                      </div>
                      <button type="button" class="gs-ms-title gs-result-open" :tabindex="selectedKey === resultKey(item) ? 0 : -1" @focus="selectItem(item)" @click.stop="handleClick(item)">{{ item.name }}</button>
                      <div class="gs-ms-source">{{ item.providerName }}</div>
                    </div>
                  </template>
                </GlobalSearchResultWindow>
              </div>
            </div>
          </div>
        </div>
      </div>
      </template>
      <template v-else-if="isPanHubMode()">
    <div v-if="showPublicDiscovery" class="ph-hero-row">
          <header class="ph-hero"><div class="ph-hero-badge">{{ t('search.panHubBadge') }}</div><h1 class="ph-hero-title"><span class="ph-hero-title-line">{{ t('search.panHubTitle1') }}</span><span class="ph-hero-title-line ph-hero-title-accent">{{ t('search.panHubTitle2') }}</span></h1><p class="ph-hero-desc">{{ t('search.panHubDesc') }}</p><ul class="ph-hero-features"><li class="ph-hero-feature">{{ t('search.featureAggregate') }}</li><li class="ph-hero-feature">{{ t('search.featureAgent') }}</li><li class="ph-hero-feature">{{ t('search.featureFollow') }}</li><li class="ph-hero-feature">{{ t('search.featureMissing') }}</li></ul></header>
<aside class="ph-hero-aside"><PanHubHotSearches :api-base="PANHUB_API_BASE" @select="phHotSelect" /></aside>
        </div>
        <div v-if="phBlocked" class="gs-search-notice gs-public-notice"><span role="status">{{ phBlocked }}</span></div>
        <div v-else-if="phError" class="gs-search-notice gs-public-notice">
          <span role="status">{{ phError }}</span>
          <button type="button" @click="retrySearch">{{ t('search.retry') }}</button>
        </div>
        <div v-if="phSearched && !phLoading && ((!phError && !phBlocked && !stoppedMode) || phHasResults)" class="ph-stats-bar">
          <div class="ph-stats-main"><span class="ph-stat-item"><span class="ph-stat-label">{{ t('search.results') }}</span><span class="ph-stat-value">{{ phTotal }}</span></span><span class="ph-stat-item"><span class="ph-stat-label">{{ t('search.elapsed') }}</span><span class="ph-stat-value">{{ phFmt(phElapsedMs) }}</span></span></div>
          <div v-if="phTotal>0" class="ph-stats-filters"><button :class="['ph-filter-pill',{active:phFilterPlatform==='all'}]" type="button" @click="phFilterPlatform='all'">{{ t('search.all') }} ({{phTotal}})</button><button v-for="p in phPlatforms" :key="p.key" :class="['ph-filter-pill',{active:phFilterPlatform===p.key}]" type="button" @click="phFilterPlatform=phFilterPlatform===p.key?'all':p.key">{{p.name}}({{p.count}})</button></div>
          <div v-if="phTotal>0" class="ph-stats-sort"><SortMenuButton :sort="phSortField" :descending="phSortType.endsWith('-desc')" :options="phSortOptions" @select="choosePhSort" @toggle="togglePhSort"/></div>

        </div>
        <ContentLoading v-if="phLoading" class="ph-status-msg" :label="t('search.searchingPanHub')" />
        <PanHubMediaResults v-if="phSearched && (phTmdbLoading || phTmdbItems.length || phTmdbError || (!phError && !phBlocked && !stoppedMode))" :keyword="keyword" :items="phTmdbItems" :loading="phTmdbLoading" :error="phTmdbError" :states="acquisitionStates" @acquire="phAcquire" />
        <section v-if="phHasResults" class="ph-results-section"><div class="ph-results-grid"><PanHubResultGroup :key="keyword" :merged="phMerged" :platform-info="PH_PLATFORM_INFO" :filter-platform="phFilterPlatform" :sort-type="phSortType" @magnet="phConfirmMagnetDownload" /></div></section>
        <section v-else-if="phSearched && !phLoading && !phError && !phBlocked && !stoppedMode" class="ph-empty-section" role="status"><div class="ph-empty-card"><div class="ph-empty-icon">🔍</div><h3>{{ t('search.noPanHubTitle') }}</h3><p>{{ t('search.noPanHubDesc') }}</p></div></section>
      <section v-if="showPublicDiscovery" class="ph-douban-section">
        <PanHubTrending :api-base="PANHUB_API_BASE" :states="acquisitionStates" @select="phHotSelect" @acquire="phAcquire" />
      </section>
      </template>

      <MediaAcquisitionTargetModal v-if="acquisitionRequest" :visible="acquisitionVisible" :request="acquisitionRequest" :states="acquisitionStates" @created="onAcquisitionCreated" @update:visible="onAcquisitionVisibleChange" />
    </div>
  </div>
</template>

<style scoped>
.gs-page {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  height: 100%;
  color: var(--color-text-2);
  background: var(--color-bg-1);
  overflow: hidden;
}

.gs-page-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 320px) minmax(0, 1fr);
  align-items: center;
  gap: 10px 8px;
  padding: 24px var(--bp-space-page-x, 28px) 12px;
  flex-shrink: 0;
}
.gs-page-tabs {
  grid-area: 1 / 2;
  justify-self: center;
  width: 100%;
  display: flex;
  gap: 0;
  max-width: 320px;
  margin: 0;
  padding: 3px;
  background: var(--color-fill-2);
  border-radius: 10px;
}
.gs-header-actions { grid-area: 1 / 3; justify-self: end; }
.gs-search-field { grid-row: 2; grid-column: 1 / -1; }
.gs-key-guide, .gs-history-drop { grid-column: 1 / -1; }
.gs-key-guide { color: var(--color-text-2); width: 100%; max-width: 720px; justify-self: center; font-size: 12px; }
.gs-history-toggle { display: inline-flex; align-items: center; gap: 6px; flex: 1; color: inherit; font: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
.gs-result-open { display: block; max-width: 100%; text-align: start; border: 0; padding: 0; background: none; cursor: pointer; }
.gs-result-open:focus-visible, .gs-history-toggle:focus-visible, .gs-page-tab:focus-visible { outline: 2px solid rgb(var(--primary-6)); outline-offset: 2px; }
.gs-page-body > :is(.gs-stopped-notice, .gs-public-notice) { margin: 4px clamp(16px, 5%, 48px) 12px; }
@container (max-width: 690px) {
  .gs-page-header { grid-template-columns: minmax(0, 1fr); padding-inline: 16px; }
  .gs-page-tabs { grid-area: 1 / 1; }
  .gs-header-actions { grid-area: 3 / 1; }
}
.gs-page-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: 1;
  padding: 7px 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-3);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
  text-align: center;
  line-height: 22px;
}

.gs-pro-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 15px;
  padding: 0 5px;
  border-radius: 999px;
  background: linear-gradient(135deg, #f59e0b, #f97316);
  color: #fff;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0;
  box-shadow: 0 2px 6px rgba(245, 158, 11, 0.28);
}
.gs-page-tab:hover:not(.active) {
  color: var(--color-text-2);
}
.gs-page-tab.active {
  background: var(--color-bg-2);
  color: var(--color-text-1);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}
.gs-page-tab:hover {
  border-color: var(--color-text-4);
}
.gs-page-tab.active {
  background: var(--color-bg-2);
  color: var(--color-text-1);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.gs-page-search {
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: 720px;
  margin: 0 auto;
  padding: 12px 20px;
  background: var(--color-bg-2);
  border: 1px solid var(--color-border-2);
  border-radius: 10px;
  transition: border-color 0.2s;
}

.gs-page-search:focus-within {
  border-color: rgb(var(--primary-6));
  box-shadow: 0 0 0 2px rgba(var(--primary-6), 0.12);
}

.gs-page-search-icon {
  flex-shrink: 0;
  color: var(--color-text-3);
}

.gs-page-input {
  flex: 1;
  padding: 0;
  color: var(--color-text-1);
  font-size: 20px;
  font-weight: 400;
  line-height: 28px;
  background: transparent;
  border: 0;
  outline: none;
}

.gs-page-input::placeholder {
  color: var(--color-text-4);
}

.gs-page-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--color-text-3);
  background: transparent;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}

.gs-page-clear:hover {
  background: var(--color-fill-2);
  color: var(--color-text-2);
}

.gs-page-hint {
  margin-top: 10px;
  font-size: 12px;
  color: var(--color-text-4);
  text-align: center;
}

.gs-page-body {
  flex: 1;
  overflow-y: auto;
}

.gs-page-body-split {
  display: flex;
  flex-direction: column;
}

.gs-page-body-split > :is(.gs-page-status, .gs-search-notice) {
  flex-shrink: 0;
}

.gs-page-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 80px 20px;
  text-align: center;
}

.gs-scope-state { gap: 8px; }
.gs-scope-state h2 { margin: 0; color: var(--color-text-1); font-size: 18px; font-weight: 600; }
.gs-scope-state p { max-width: min(100%, 34rem); margin: 0; color: var(--color-text-2); line-height: 1.6; text-wrap: balance; }
.gs-scope-state button { margin-top: 8px; min-height: 36px; padding: 4px 14px; border: 1px solid var(--color-border-2); border-radius: 8px; background: var(--color-fill-2); color: var(--color-text-1); cursor: pointer; font: inherit; }
.gs-scope-state button:hover { background: var(--color-fill-3); }
.gs-scope-state button:focus-visible { outline: 2px solid rgb(var(--primary-6)); outline-offset: 2px; }
.gs-scope-state .gs-source-action-error { margin-top: 4px; }
.gs-page-empty-icon {
  color: var(--color-text-4);
  opacity: 0.3;
  margin-bottom: 16px;
}

.gs-page-empty-text {
  font-size: 16px;
  font-weight: 500;
  color: var(--color-text-3);
  margin-bottom: 6px;
}

.gs-page-empty-sub {
  font-size: 13px;
  color: var(--color-text-4);
}

.gs-page-status {
  padding: 40px 20px;
  font-size: 14px;
  text-align: center;
  color: var(--color-text-3);
}

.gs-spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid var(--color-border-2);
  border-top-color: rgb(var(--primary-6));
  border-radius: 50%;
  vertical-align: middle;
  margin-right: 6px;
  animation: gs-spin 0.6s linear infinite;
}

@keyframes gs-spin {
  to { transform: rotate(360deg); }
}

.gs-page-results {
  max-width: 900px;
  margin: 0 auto;
  padding: 16px var(--bp-space-page-x, 28px) 32px;
}

.gs-page-results.gs-split-mode {
  flex: 1;
  width: 100%;
  min-height: 0;
  max-width: none;
  padding: 0;
  overflow: hidden;
}

/* Split layout */
.gs-split {
  display: flex;
  height: 100%;
  overflow: hidden;
}

.gs-split-left,
.gs-split-right {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 16px 24px 32px;
}

.gs-split-left {
  border-right: 1px solid var(--color-border-2);
}

.gs-split-right .gs-ms-grid {
  --gs-grid-min: 130px;
  gap: 12px;
}

.gs-split-right .gs-ms-card {
  border-radius: 6px;
}

.gs-split-right .gs-ms-poster-wrap {
  border-radius: 4px;
}

.gs-split-right .gs-ms-title {
  font-size: 12px;
}

.gs-split-right .gs-ms-source {
  font-size: 10px;
}

.gs-section {
  margin-bottom: 32px;
}

.gs-section-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--color-text-1);
  border-bottom: 2px solid var(--color-border-2);
  margin-bottom: 12px;
}

.gs-section-count {
  margin-left: 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-4);
}

/* Cloud drive items */
.gs-page-group {
  margin-bottom: 20px;
}

.gs-page-group-title {
  display: flex;
  width: 100%;
  background: none;
  border: 0;
  font-family: inherit;
  text-align: start;
  align-items: center;
  gap: 4px;
  padding: 6px 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-3);
  border-bottom: 1px solid var(--color-border-2);
  margin-bottom: 4px;
  cursor: pointer;
  user-select: none;
}

.gs-page-group-title:hover {
  color: var(--color-text-2);
}

.gs-chevron {
  flex-shrink: 0;
  color: var(--color-text-4);
  transition: transform 0.15s;
}

.gs-chevron.open {
  transform: rotate(90deg);
}

.gs-page-result-item {
  display: flex;
  min-width: 0;
  border: 1px solid transparent;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  cursor: pointer;
  border-radius: 6px;
  transition: background 0.1s;
}

.gs-page-result-item:hover,
.gs-page-result-item.selected {
  background: var(--color-fill-2);
}

.gs-page-result-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  color: var(--color-text-3);
}

.gs-page-result-body {
  flex: 1;
  min-width: 0;
}

.gs-page-result-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--color-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 22px;
}

.gs-page-result-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
  font-size: 12px;
  color: var(--color-text-3);
}

.gs-page-result-path {
  font-size: 12px;
  color: var(--color-text-4);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 18px;
  margin-top: 1px;
}

.gs-page-ext {
  padding: 0 5px;
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  color: var(--color-text-2);
  background: var(--color-fill-2);
  border-radius: 3px;
  text-transform: uppercase;
}

.gs-page-source {
  padding: 0 6px;
  font-size: 11px;
  line-height: 18px;
  color: rgb(var(--primary-6));
  background: rgba(var(--primary-6), 0.08);
  border-radius: 3px;
}

.gs-page-result-go {
  flex-shrink: 0;
  color: var(--color-text-4);
  opacity: 0;
  transition: opacity 0.15s;
}

.gs-document-ai { display:inline-flex; flex:0 0 auto; align-items:center; gap:4px; margin-left:auto; padding:5px 8px; border:1px solid color-mix(in srgb, var(--bp-brand-primary) 40%, transparent); border-radius:var(--bp-radius-sm); color:var(--bp-brand-primary); background:transparent; cursor:pointer; font:inherit; font-size:11px; font-weight:600; }.gs-document-ai:hover { border-color:var(--bp-brand-primary); background:var(--bp-brand-tint); }

.gs-page-result-item:hover .gs-page-result-go {
  opacity: 1;
}

/* Media server cards */
.gs-ms-group {
  margin-bottom: 20px;
}

.gs-ms-grid {
  display: grid;
  --gs-grid-min: 140px;
  gap: 14px;
  margin-top: 4px;
}

.gs-ms-card {
  cursor: pointer;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid transparent;
  transition: background 0.15s, transform 0.15s;
}

.gs-ms-card:hover,
.gs-ms-card.selected {
  background: var(--color-fill-2);
}

.gs-ms-card:hover {
  transform: translateY(-2px);
}

.gs-ms-poster-wrap {
  position: relative;
  width: 100%;
  aspect-ratio: 2 / 3;
  border-radius: 6px;
  overflow: hidden;
  background: var(--color-fill-2);
}

.gs-ms-poster {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.gs-ms-poster-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  color: var(--color-text-4);
  background: var(--color-fill-2);
}

.gs-ms-type-badge {
  position: absolute;
  bottom: 6px;
  left: 6px;
  padding: 1px 6px;
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
  color: #fff;
  background: rgba(0, 0, 0, 0.65);
  border-radius: 3px;
  backdrop-filter: blur(4px);
}

.gs-ms-title {
  padding: 6px 2px 1px;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 18px;
}

.gs-ms-source {
  line-height: 16px;
  padding: 0 2px 4px;
  font-size: 11px;
  color: var(--color-text-4);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Search history drop */
.gs-history-drop {
  max-width: 720px;
  margin: 8px auto 0;
  padding: 4px 0;
  background: var(--color-bg-2);
  border: 1px solid var(--color-border-2);
  border-radius: 8px;
}

.gs-history-drop-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
  padding: 8px 12px 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-3);
  cursor: pointer;
}

.gs-history-clear {
  margin-left: auto;
  padding: 1px 6px;
  font-size: 12px;
  font-weight: 400;
  color: var(--color-text-4);
  background: transparent;
  border: 0;
  border-radius: 4px;
  cursor: pointer;
}

.gs-history-clear:hover {
  color: rgb(var(--danger-6));
  background: var(--color-fill-2);
}

.gs-history-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px 12px 8px;
}

.gs-history-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  text-align: left;
  color: var(--color-text-2);
  font-size: 13px;
  background: var(--color-fill-2);
  border: 0;
  border-radius: 16px;
  cursor: pointer;
  transition: background 0.1s;
}

.gs-history-item:hover {
  background: var(--color-fill-3);
}

.gs-history-item-open {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.gs-history-item-icon {
  flex-shrink: 0;
  color: var(--color-text-4);
}

.gs-history-item-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 120px;
}

.gs-history-item-del {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  flex-shrink: 0;
  color: var(--color-text-4);
  background: transparent;
  border: 0;
  border-radius: 10px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.1s, color 0.1s;
}

.gs-history-item:hover .gs-history-item-del,
.gs-history-item:focus-within .gs-history-item-del {
  opacity: 1;
}

.gs-history-item-del:hover {
  color: rgb(var(--danger-6));
  background: var(--color-fill-2);
}

/* PanHub */
.ph-hero-row{display:flex;align-items:stretch;gap:0;position:relative;background:linear-gradient(145deg,rgba(var(--primary-6),.12) 0%,rgba(var(--primary-6),.04) 35%,rgba(var(--warning-6),.06) 70%,rgba(var(--primary-6),.08) 100%);border-radius:20px;box-shadow:0 4px 20px -4px rgba(var(--primary-6),.15);overflow:hidden;margin:0 var(--bp-space-page-x, 28px)}
.ph-hero{flex:1;min-width:0;padding:24px 28px;text-align:left;position:relative;z-index:1}
.ph-hero-badge{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:rgb(var(--primary-6));margin-bottom:10px;padding:6px 12px;background:rgba(var(--primary-6),.12);border:1px solid rgba(var(--primary-6),.25);border-radius:8px}
.ph-hero-title{font-size:36px;font-weight:700;margin:0 0 10px;color:var(--color-text-1);letter-spacing:-.04em;line-height:1.1;max-width:560px}
.ph-hero-title-line{display:block}
.ph-hero-title-accent{color:rgb(var(--primary-6))}
.ph-hero-desc{font-size:14px;color:var(--color-text-3);margin:0 0 16px;line-height:1.65;max-width:520px}
.ph-hero-features{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:12px 20px}
.ph-hero-feature{font-size:12px;font-weight:700;color:rgb(var(--primary-6));padding:6px 12px;background:var(--color-fill-1);border:1px solid rgba(var(--primary-6),.2);border-radius:10px;transition:transform .2s,box-shadow .2s}
.ph-hero-feature:hover{transform:translateY(-2px);box-shadow:0 4px 12px rgba(var(--primary-6),.15)}

.ph-hero-aside{flex-shrink:0;width:340px}
.ph-hero-aside :deep(.ph-hot){background:transparent;border:none;box-shadow:none}
.ph-stats-bar{margin:0 var(--bp-space-page-x, 28px);background:var(--color-bg-2);border:1px solid var(--color-border-2);border-radius:12px;padding:16px 20px;display:flex;flex-direction:column;gap:14px}
.ph-stats-main{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.ph-stat-item{display:flex;align-items:center;gap:8px;padding:8px 14px;background:var(--color-fill-1);border-radius:8px;border:1px solid var(--color-border-2)}
.ph-stat-label{font-size:13px;color:var(--color-text-4);font-weight:500}
.ph-stat-value{font-size:18px;font-weight:700;color:rgb(var(--primary-6))}
.ph-stats-filters{display:flex;gap:8px;flex-wrap:wrap}
.ph-stats-sort{display:flex;align-items:center}
.ph-filter-pill{padding:6px 14px;border:1px solid var(--color-border-2);background:var(--color-fill-1);border-radius:999px;font-size:13px;font-weight:500;color:var(--color-text-3);cursor:pointer;transition:all .15s;white-space:nowrap}
.ph-filter-pill:hover{background:var(--color-bg-2);border-color:var(--color-border-2)}
.ph-filter-pill.active{background:rgb(var(--primary-6));color:#fff;border-color:transparent}
.ph-sort-select{padding:8px 14px;border:1px solid var(--color-border-2);background:var(--color-fill-1);border-radius:8px;font-size:13px;font-weight:500;color:var(--color-text-2);cursor:pointer;outline:none;min-width:140px}
.ph-sort-select:focus{border-color:rgb(var(--primary-6));box-shadow:0 0 0 3px rgba(var(--primary-6),.12)}
.ph-status-msg{display:flex;align-items:center;justify-content:center;gap:10px;padding:60px var(--bp-space-page-x, 28px);font-size:14px;color:var(--color-text-3)}
.ph-error{display:flex;align-items:center;gap:8px;margin:12px var(--bp-space-page-x, 28px) 0;padding:12px 16px;background:rgba(var(--danger-6),.1);border:1px solid rgba(var(--danger-6),.3);border-radius:8px;color:rgb(var(--danger-6));font-weight:500;font-size:13px}
.ph-error-icon{font-size:16px}
.ph-results-section{padding:0 var(--bp-space-page-x, 28px) 32px}
.ph-results-grid{display:grid;grid-template-columns:1fr;gap:16px}
.ph-empty-section{display:flex;justify-content:center;padding:48px 24px}
.ph-empty-card{background:var(--color-bg-2);border:1px solid var(--color-border-2);border-radius:16px;padding:32px;text-align:center;max-width:400px}
.ph-empty-icon{font-size:48px;margin-bottom:16px;opacity:.6}
.ph-empty-card h3{margin:0 0 8px;font-size:20px;color:var(--color-text-1)}
.ph-empty-card p{margin:0;font-size:14px;color:var(--color-text-3);line-height:1.6}
.ph-douban-section{padding:0 var(--bp-space-page-x, 28px) 32px}

@media (max-width: 720px) {
  .gs-page-header {
    padding: 20px 16px 12px;
  }

  .gs-page-results {
    padding: 12px 16px 24px;
  }

  .gs-ms-grid {
    --gs-grid-min: 110px;
    gap: 10px;
  }
  .ph-hero-row { flex-direction: column; margin: 0 16px; }
  .ph-hero-aside { width: 100%; }
  .ph-stats-bar { margin: 0 16px; padding: 12px 14px; }
  .ph-results-section { padding: 0 16px 24px; }
  .ph-douban-section { padding: 0 16px 24px; }
  .ph-status-msg { padding: 40px 16px; }
  .ph-error { margin: 12px 16px 0; }
}
</style>

<style>
/* ===== Global Search dark-theme alignment with --bp-* tokens ===== */
:root.dark .gs-page {
  color: var(--bp-text-primary);
  background: transparent;
}

:root.dark .gs-page-tabs {
  background: var(--bp-surface-subtle);
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
}

:root.dark .gs-page-tab {
  color: var(--bp-text-secondary);
  border-radius: var(--bp-radius-sm);
  background: transparent;
}

:root.dark .gs-page-tab:hover:not(.active) {
  color: var(--bp-text-primary);
}

:root.dark .gs-page-tab.active {
  color: var(--bp-text-primary);
  background: var(--bp-surface-elevated);
  box-shadow: inset 0 0 0 1px var(--bp-brand-primary);
}

:root.dark .gs-page-search {
  background: var(--bp-surface-subtle);
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-pill);
}

:root.dark .gs-page-search:focus-within {
  border-color: var(--bp-brand-primary);
  box-shadow: 0 0 0 2px var(--bp-brand-tint);
}

:root.dark .gs-page-input {
  color: var(--bp-text-primary);
}

:root.dark .gs-page-input::placeholder {
  color: var(--bp-text-tertiary);
}

:root.dark .gs-page-search-icon,
:root.dark .gs-page-clear {
  color: var(--bp-text-secondary);
}

:root.dark .gs-page-clear:hover {
  background: var(--bp-surface-hover);
  color: var(--bp-text-primary);
}

:root.dark .gs-page-empty-icon {
  color: var(--bp-text-tertiary);
}

:root.dark .gs-page-empty-text {
  color: var(--bp-text-primary);
}

:root.dark .gs-page-empty-sub,
:root.dark .gs-page-status {
  color: var(--bp-text-secondary);
}

:root.dark .gs-spinner {
  border-color: var(--bp-border-subtle);
  border-top-color: var(--bp-brand-primary);
}

:root.dark .gs-section-header {
  color: var(--bp-text-primary);
  border-bottom-color: var(--bp-border-subtle);
}

:root.dark .gs-section-count {
  color: var(--bp-brand-primary);
}

:root.dark .gs-page-group-title {
  color: var(--bp-text-secondary);
  border-bottom-color: var(--bp-border-subtle);
}

:root.dark .gs-page-group-title:hover {
  color: var(--bp-text-primary);
}

:root.dark .gs-page-result-item {
  border: 1px solid transparent;
  border-radius: var(--bp-radius-md);
  background: transparent;
  transition: background .15s, border-color .15s;
}

:root.dark .gs-page-result-item:hover,
:root.dark .gs-page-result-item.selected {
  background: var(--bp-surface-hover);
  border-color: var(--bp-border-subtle);
  box-shadow: var(--bp-elevation-sm);
}

:root.dark .gs-page-result-name {
  color: var(--bp-text-primary);
}

:root.dark .gs-page-result-meta,
:root.dark .gs-page-result-path {
  color: var(--bp-text-secondary);
}

:root.dark .gs-page-ext {
  color: var(--bp-text-secondary);
  background: var(--bp-surface-subtle);
}

:root.dark .gs-page-source {
  color: var(--bp-brand-primary);
  background: var(--bp-brand-tint);
}

:root.dark .gs-page-result-go {
  color: var(--bp-text-tertiary);
}

:root.dark .gs-ms-card {
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
  background: var(--bp-surface-elevated);
  transition: background .15s, transform .15s, border-color .15s, box-shadow .15s;
}

:root.dark .gs-ms-card:hover {
  transform: translateY(-2px);
  background: var(--bp-surface-hover);
  border-color: var(--bp-brand-primary);
  box-shadow: var(--bp-elevation-overlay);
}

:root.dark .gs-ms-poster-wrap {
  background: var(--bp-surface-subtle);
  border: 1px solid var(--bp-border-subtle);
}

:root.dark .gs-ms-poster-fallback {
  color: var(--bp-text-tertiary);
  background: var(--bp-surface-subtle);
}

:root.dark .gs-ms-type-badge {
  background: var(--bp-surface-player);
  backdrop-filter: blur(4px);
}

:root.dark .gs-ms-title {
  color: var(--bp-text-primary);
}

:root.dark .gs-ms-source {
  color: var(--bp-text-secondary);
}

:root.dark .gs-split-left {
  border-right-color: var(--bp-border-subtle);
}

:root.dark .gs-history-drop {
  background: var(--bp-surface-overlay);
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
  box-shadow: var(--bp-elevation-overlay);
}

:root.dark .gs-history-drop-header {
  color: var(--bp-text-secondary);
}

:root.dark .gs-history-item {
  color: var(--bp-text-primary);
  background: var(--bp-surface-subtle);
  border: 1px solid var(--bp-border-subtle);
}

:root.dark .gs-history-item:hover {
  background: var(--bp-surface-hover);
}

:root.dark .gs-history-item-icon {
  color: var(--bp-text-tertiary);
}

:root.dark .gs-history-item-del:hover {
  color: var(--bp-status-danger);
  background: var(--bp-status-danger-bg);
}

:root.dark .gs-chevron {
  color: var(--bp-text-tertiary);
}

:root.dark .gs-pro-badge {
  box-shadow: var(--bp-elevation-sm);
}

:root.dark .ph-results-section {
  padding-top: 18px;
}

:root.dark .ph-stats-bar {
  background: var(--bp-surface-elevated);
  border-color: var(--bp-border-subtle);
}

:root.dark .ph-stat-item,
:root.dark .ph-filter-pill,
:root.dark .ph-sort-select {
  background: var(--bp-surface-subtle);
  border-color: var(--bp-border-subtle);
}

:root.dark .ph-filter-pill.active {
  background: var(--bp-brand-primary);
  border-color: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary);
}
</style>

<style scoped>
.gs-search-notice { margin: 0 0 20px; padding: 14px 16px; border: 1px solid var(--color-border, #8886); border-radius: 12px; background: var(--secondary); color: var(--foreground); font-size: 14px; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.gs-search-notice details { flex: 1; min-width: 120px; }
.gs-search-notice summary { cursor: pointer; }
.gs-search-notice ul { margin: 10px 0 0; padding-left: 20px; }
.gs-search-notice button { color: inherit; background: transparent; border: 1px solid var(--color-border, #8886); border-radius: 8px; padding: 6px 12px; cursor: pointer; }
.gs-search-notice button:disabled { opacity: .5; cursor: default; }
</style>
