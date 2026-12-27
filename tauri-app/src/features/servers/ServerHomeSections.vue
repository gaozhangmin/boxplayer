<script setup lang="ts">
import { isLocalCoverData, validServerCover } from './cover'
import {useErrorNotice} from '@/lib/useErrorNotice'
import {computed,markRaw,onActivated,onBeforeUnmount,onDeactivated,onMounted,ref,watch,type ComputedRef} from 'vue'
import type {Account} from '../sources/contracts'
import {serverItemRoute} from './itemRoute'
import {categories,collectPlayable,collectEpisodeQueue,isServerPlaylistCandidate,setWatched,type BrowseRoute,type ServerItem} from './workspace'
import {createServerHomeRequestQueue,homePreviewOutOfView} from './homeRequests'
import {useVideoCatalog} from '../library/catalog'
import {serverPlaybackItem} from './playbackItem'
import {serverFavorite} from '../sources/mediaServer'
import {createHomeArtwork} from './homeArtwork'
import {deleteServerMedia} from '../sources/playlists'
import {generalPreferences} from '../library/displayPreferences'
import {asAppError,nativeCall} from '@/platform/native'
import WorkspaceContextMenu from '../library/WorkspaceContextMenu.vue'
import type {MenuEntry} from '../library/workspaceMenus'
import {readPreferences,writePreferences,preferenceKey,effectiveServerHomeKeys,isCategoryCoveredByLibraries,SERVER_FAVORITE_HOME_CATEGORIES,type ServerPreferences,type Favorite} from './preferences'
import type {HomeManagementItem} from '../library/unifiedHomeManagement'
import {useLibraryNavigation} from '@/stores/libraryNavigation'
import {useFileSourcesStore} from '@/stores/fileSources'
import SourceManager from '../sources/SourceManager.vue'
import SourceCardMenu from '../files/SourceCardMenu.vue'
import ServerRating from './ServerRating.vue'
import ServerPlaylistPicker from './ServerPlaylistPicker.vue'
import ServerShare from './ServerShare.vue'
import UnifiedMediaRow from '../library/electron/UnifiedMediaRow.vue'
import ServerHomeShelfRows, { type ServerHomeChoice as HomeChoice, type ServerHomeRow as HomeRow, type ServerHomeShelfDisplay } from './ServerHomeShelfRows.vue'
import type {UnifiedLibraryCard,UnifiedLibraryRow} from '../library/electron/types'
import { ArrowUp, ArrowDown, LayoutGrid, Star } from 'lucide-vue-next'
import ServerArtwork from './ServerArtwork.vue'
const props=defineProps<{accounts:Account[];manager?:boolean;favoritesOnly?:boolean;hideFavorites?:boolean;unifiedLead?:boolean;hasLocalResume?:boolean}>()
const emit=defineEmits<{navigate:[accountId:string,route:BrowseRoute];items:[items:HomeManagementItem[]];loading:[value:boolean];content:[visible:boolean];leadKind:[kind:'resume'|'latest']}>()
interface ServerHome {
 account: Account
 preferences: ServerPreferences
 libraries: ServerItem[]
 rows: HomeRow[]
 discovering: boolean
 artworkRevision: number
 error?: string
}
const navigation=useLibraryNavigation(),sources=useFileSourcesStore(),sourceManager=ref(false),reordering=ref(false)
const servers=ref<ServerHome[]>([])
const loading=computed(()=>servers.value.some(server=>server.discovering || server.rows.some(row=>row.loading)))
watch(() => loading.value && props.accounts.length > 0, value => emit('loading', value), { immediate: true })
watch(() => servers.value.some(server => !!server.error || server.rows.some(row => row.needsPreview || row.loading || !!row.error || row.items.length > 0)),
  visible => emit('content', visible), { immediate: true })

interface ItemTarget { account: Account; item: ServerItem }
const sourceContext=ref<{id:string;x:number;y:number}>()
const ratingTarget=ref<ItemTarget>(),shareTarget=ref<ItemTarget>()
const deleting=ref<ItemTarget>(),playlistTarget=ref<ItemTarget>()
const catalog=useVideoCatalog(),error=ref(''),busy=ref(false)
const context=ref<{server:ServerHome;route:BrowseRoute;item?:ServerItem;favorite?:Favorite;x:number;y:number}>()
const prompt=ref<{server:ServerHome;favorite:Favorite;kind:'rename'|'cover'|'add';value:string}>()
function connectionKey(account: Account) {
 return JSON.stringify([account.id,account.providerId,account.baseUrl,account.userId])
}
const currentConnections=computed(()=>new Set(props.accounts.map(connectionKey)))
function isCurrentConnection(account: Account) {
 return currentConnections.value.has(connectionKey(account))
}
function openMenu(event:MouseEvent,server:ServerHome,route:BrowseRoute,item?:ServerItem,favorite?:Favorite){context.value={server,route,item,favorite,x:event.clientX,y:event.clientY}}
const menuEntries=computed<MenuEntry[]>(()=>{const target=context.value;if(!target)return[];const base=[{id:'play',label:'播放'},{id:'loop',label:'循环播放'},{id:'shuffle',label:'随机播放'}];if(target.item){const item=target.item,tv=['series','show','season'].includes(item.kind),ids=tv?['play','loop','shuffle','rating','favorite','refresh','watched','playlist','delete']:['play','loop','rating','share','download','refresh','watched','favorite','playlist','delete'];const labels:Record<string,string>={play:'播放',loop:'循环播放',shuffle:'随机播放',rating:'个人评分',favorite:item.favorite?'取消收藏':'收藏',refresh:'刷新',watched:item.watched?'标记为未观看':'标记为已观看',playlist:'播放列表',share:'分享',download:'下载',delete:'删除'};return ids.filter(id=>id!=='delete'||generalPreferences.fileManagement).map(id=>({id,label:labels[id]!,disabled:id==='playlist'&&!isServerPlaylistCandidate(item)||id==='rating'&&item.kind==='season'||id==='download'&&!item.playable}))};if(target.favorite?.content)return [...base,{id:'favorite',label:'收藏'},{id:'cover',label:'选择封面'}];return [...base,...(target.favorite?[{id:'removeFavorite',label:'从收藏夹移除'},{id:'rename',label:'重命名收藏夹'},{id:'hide',label:target.favorite.hiddenOnHome?'在主屏幕显示':'在主屏幕隐藏'},{id:'cover',label:'选择封面'}]:[{id:'addFavorite',label:'添加到收藏夹'}])]})
function playResume(server:ServerHome,route:BrowseRoute,item:ServerItem){context.value={server,route,item,x:0,y:0};void action('play')}
async function action(id:string){const target=context.value;context.value=undefined;if(!target||!isCurrentConnection(target.server.account))return;error.value='';busy.value=true;try{
 if (id === 'play' || id === 'loop' || id === 'shuffle') {
  const { account } = target.server
  const episode = target.item?.kind === 'episode' && target.item.playable ? target.item : undefined
  const rows = episode ? await collectEpisodeQueue(account, episode)
    : target.item?.playable ? [target.item] : await collectPlayable(account, target.route)
  if (!isCurrentConnection(account)) return
  const items = rows.map(item => serverPlaybackItem(item, account))
  const index = episode ? rows.findIndex(row => row.id === episode.id) : -1
  const selected = items[index]
  if (selected && id === 'play') await catalog.play(selected, items)
  else await catalog.playMany(selected && id === 'loop' ? [...items.slice(index), ...items.slice(0, index)] : items, id)
 }
 else if(id==='delete'&&target.item)deleting.value={account:target.server.account,item:target.item}
 else if(id==='rating'&&target.item)ratingTarget.value={account:target.server.account,item:target.item}
 else if(id==='playlist'&&target.item&&isServerPlaylistCandidate(target.item))playlistTarget.value={account:target.server.account,item:target.item}
 else if(id==='share'&&target.item)shareTarget.value={account:target.server.account,item:target.item}
 else if(id==='download'&&target.item)await nativeCall('source_download',{accountId:target.server.account.id,fileId:target.item.id,name:target.item.name})
 else if(id==='watched'&&target.item){await setWatched(target.server.account,target.item.id,!target.item.watched);await load()}
 else if(id==='favorite'){const item=target.item;if(item)await serverFavorite(target.server.account,item.id,!item.favorite);else if(target.route.id)await serverFavorite(target.server.account,target.route.id,true);await load()}
 else if(id==='refresh')await load()
 else if(id==='addFavorite'){const key=JSON.stringify([target.route.kind,target.route.id||'',target.route.category||'',target.route.favoriteType||'']);prompt.value={server:target.server,favorite:{key,title:target.route.title,route:target.route},kind:'add',value:target.route.title}}
 else if(target.favorite){if(id==='rename'||id==='cover')prompt.value={server:target.server,favorite:target.favorite,kind:id,value:id==='rename'?target.favorite.title:target.favorite.cover||''};else save(target.server,{...target.server.preferences,favorites:id==='removeFavorite'?target.server.preferences.favorites.filter(value=>value.key!==target.favorite!.key):target.server.preferences.favorites.map(value=>value.key===target.favorite!.key?{...value,hiddenOnHome:!value.hiddenOnHome}:value)})}
 }catch(cause){error.value=(cause as Error).message}finally{busy.value=false}}
async function removeItem(){const target=deleting.value;if(!target||!isCurrentConnection(target.account))return;busy.value=true;error.value='';try{await deleteServerMedia(target.account,target.item);if(deleting.value===target)deleting.value=undefined;await load()}catch(cause){error.value=(cause as Error).message}finally{busy.value=false}}
async function chooseFavoriteCover() {
 const target = prompt.value
 if (target?.kind !== 'cover' || busy.value) return
 busy.value = true
 error.value = ''
 try {
  const image = await nativeCall<string | null>('choose_cover_image')
  if (image && prompt.value === target) {
   if (!isLocalCoverData(image)) throw Error('所选图片格式无效')
   target.value = image
  }
 } catch (cause) { error.value = (cause as Error).message }
 finally { busy.value = false }
}
function savePrompt(){const value=prompt.value;if(!value||busy.value)return;if(value.kind!=='cover'&&!value.value.trim())return;if(value.kind==='cover'&&!validServerCover(value.value.trim())){error.value='请选择图片或输入此服务器中的封面路径';return}const preferences=readPreferences(value.server.account.id);save(value.server,{...preferences,favorites:value.kind==='add'?[...preferences.favorites.filter(favorite=>favorite.key!==value.favorite.key),{...value.favorite,title:value.value.trim()}]:preferences.favorites.map(favorite=>favorite.key===value.favorite.key?{...favorite,...(value.kind==='rename'?{title:value.value.trim()}:{cover:value.value.trim()})}:favorite)});prompt.value=undefined}
function sourceCover(id: string) { return sources.cards.find(card => card.id === id)?.cover }
const orderedServers=computed(()=>[...servers.value].sort((a,b)=>{const order=sources.preferences.order,ai=order.indexOf(a.account.id),bi=order.indexOf(b.account.id);return (ai<0?99999:ai)-(bi<0?99999:bi)}))
function moveSource(id:string,offset:number){const order=sources.cards.map(card=>card.id),index=order.indexOf(id),target=index+offset;if(index<0||target<0||target>=order.length)return;[order[index],order[target]]=[order[target]!,order[index]!];sources.reorder(order)}
const homeArtwork=createHomeArtwork()
const nearbyShelves=new Set<string>()
const viewportShelves=new Set<string>()
function artworkPath(row: HomeRow,item: ServerItem) {
 return row.key==='resume' ? item.backdropPath||item.imagePath : item.imagePath
}
const shelfSnapshots=new Map<string,{height?:number;scrollLeft?:number}>()
function snapshot(key:string){let value=shelfSnapshots.get(key);if(!value){value={};shelfSnapshots.set(key,value)}return value}
interface HomeRowProjection {
 cards: ComputedRef<UnifiedLibraryCard[]>
 display: ComputedRef<UnifiedLibraryRow>
}
const rowProjections = new WeakMap<HomeRow, HomeRowProjection>()
function rowProjection(server: ServerHome, row: HomeRow): HomeRowProjection {
 const cached = rowProjections.get(row)
 if (cached) return cached
 // Refresh replaces the row objects. Loading and error changes only invalidate
 // the display wrapper, so its cards and the mixed lead keep their identities.
 const cards = computed<UnifiedLibraryCard[]>(() => row.items.map(item => {
  const path = artworkPath(row, item)
  return {
   key: server.account.id+':'+item.id,
   title: item.name,
   sortValues: { title:item.name, addedAt:item.sortValues?.[row.key==='resume'?'seriesDatePlayed':'addedAt'] },
   duration: item.duration,
   homeArtwork: path ? { account:server.account, path, revision:server.artworkRevision, read:homeArtwork.read } : undefined,
   rating: item.rating,
   overview: item.overview,
   progress: item.progress,
   action: () => row.key==='resume'
    ? playResume(server,row.route,item)
    : emit('navigate',server.account.id,serverItemRoute(item,row.route.libraryId)),
   posterMenu: {
    server:true,tv:['series','show','season'].includes(item.kind),watched:!!item.watched,favorite:!!item.favorite,
    disabled:[...(!isServerPlaylistCandidate(item)?['playlist' as const]:[]),...(!item.playable?['download' as const]:[])],
    action:id=>{context.value={server,route:row.route,item,x:0,y:0};void action(id)},
   },
  }
 }))
 const display = computed<UnifiedLibraryRow>(() => ({
  key: row.key==='resume'?'resume':server.account.id+':'+row.key,
  title: row.title+' - '+server.account.name,
  landscape: row.key==='resume'||!server.preferences.portrait,
  error: row.error,
  loading: row.loading&&!row.error,
  retry: () => retryRow(server,row),
  more: () => emit('navigate',server.account.id,row.route),
  cards: cards.value,
 }))
 const projection = { cards, display }
 rowProjections.set(row, projection)
 return projection
}
let generation=0
interface HomeLoad {
 controller: AbortController
 request: ReturnType<typeof createServerHomeRequestQueue>
}
let homeLoad: HomeLoad | undefined
let active = true
let reloadOnActivate = false
const interruptedSources = new Set<string>()

function startHomeLoad(): HomeLoad {
 const controller = new AbortController()
 return homeLoad = { controller, request: createServerHomeRequestQueue(controller.signal) }
}
const standardChoices = new Map<string, HomeChoice>(categories.map(category => [
 category.id, {key:category.id,title:category.title,route:{kind:'category',category:category.id,title:category.title}},
]))
const choiceIndexes = new WeakMap<ServerItem[], ReadonlyMap<string, HomeChoice>>()
function choices(server: ServerHome): ReadonlyMap<string, HomeChoice> {
 const libraries = server.libraries
 const cached = choiceIndexes.get(libraries)
 if (cached) return cached
 const available = new Map<string, HomeChoice>()
 for (const [key, choice] of standardChoices) {
  if (!isCategoryCoveredByLibraries({ id: key, title: choice.title }, libraries)) available.set(key, choice)
 }
 for (const library of libraries) {
  const key = 'library:' + library.id
  if (!available.has(key)) available.set(key, {key,title:library.name,route:serverItemRoute(library)})
 }
 if (server.account.providerId !== 'plex') {
  for (const fav of SERVER_FAVORITE_HOME_CATEGORIES) {
   if (!available.has(fav.id)) available.set(fav.id, {key:fav.id,title:fav.title,route:{kind:'category',category:'favorites',favoriteType:fav.type,title:fav.title}})
  }
 }
 // Discovery replaces the library array. Shelves, management and navigation share its routes.
 choiceIndexes.set(libraries, available)
 return available
}

function serverHomeKeys(server: ServerHome): string[] {
 return effectiveServerHomeKeys(server.account.providerId, server.preferences, server.libraries)
}

function isLazyPreviewKey(key: string) {
 return key.startsWith('library:') || key.startsWith('server-favorites:')
}

function selectedRows(server: ServerHome): HomeRow[] {
 if(props.manager||props.favoritesOnly)return []
 const available=choices(server)
 const existing=new Map(server.rows.map(row=>[row.key,row]))
 const keys=new Set([...serverHomeKeys(server),...(props.unifiedLead?['resume','latest']:[])])
 return [...keys].flatMap(key=>{
  const choice=available.get(key)
  if(!choice)return []
  const row=existing.get(key)
  return row ? Object.assign(row,choice) : {...choice,items:[],loading:false,needsPreview:isLazyPreviewKey(key)}
 })
}

function ownsHomeLoad(server: ServerHome, load: HomeLoad) {
 return active && !load.controller.signal.aborted && servers.value.includes(server)
}

function hasShelfDemand(key: string) {
 return nearbyShelves.has(key) || viewportShelves.has(key)
}

async function loadRow(server: ServerHome, row: HomeRow, load: HomeLoad, interactive = false) {
 if(row.loading||!ownsHomeLoad(server,load)||!server.rows.includes(row))return
 const shelfKey=server.account.id+':'+row.key
 const preview=row.needsPreview
 let leftViewport=false
 row.loading=true
 try{
  const result=await load.request(server.account,row.route,24,()=>{
   if(interactive||viewportShelves.has(shelfKey))return 'visible'
   if(!preview)return 'background'
   return nearbyShelves.has(shelfKey)?'prefetch':'offscreen'
  })
  if(!ownsHomeLoad(server,load)||!server.rows.includes(row))return
  row.items=markRaw(result.items)
  row.error=undefined
 }catch(cause){
  leftViewport=cause===homePreviewOutOfView
  if(!leftViewport&&ownsHomeLoad(server,load)&&server.rows.includes(row))row.error=asAppError(cause).message
 }finally{
  if (!load.controller.signal.aborted) row.needsPreview=leftViewport
  row.loading=false
 }
 if(leftViewport&&hasShelfDemand(shelfKey))void loadRow(server,row,load)
}

function loadNearbyRows(server: ServerHome, sessionLoad: HomeLoad) {
 return Promise.all(server.rows.filter(row => row.needsPreview && hasShelfDemand(server.account.id + ':' + row.key))
  .map(row => loadRow(server, row, sessionLoad)))
}

async function discover(server: ServerHome, sessionLoad: HomeLoad) {
 if(server.discovering||!ownsHomeLoad(server,sessionLoad))return
 server.discovering=true
 try{
  const result=await sessionLoad.request(server.account,{kind:'root',title:'媒体库'},100)
  if(!ownsHomeLoad(server,sessionLoad))return
  server.libraries=markRaw(result.items)
  server.error=undefined
 }catch(cause){
  if(ownsHomeLoad(server,sessionLoad))server.error=asAppError(cause).message
 }finally{server.discovering=false}
 if(!ownsHomeLoad(server,sessionLoad))return
 server.rows=selectedRows(server)
 await loadNearbyRows(server, sessionLoad)
}

function setShelfVisibility(server: ServerHome,row: HomeRow,visible: boolean, shelves: Set<string>) {
 if(visible && (!servers.value.includes(server) || !server.rows.includes(row)))return
 const key=server.account.id+':'+row.key
 if(visible)shelves.add(key)
 else shelves.delete(key)
 if(visible && row.needsPreview && !server.discovering && homeLoad)void loadRow(server,row,homeLoad)
 homeLoad?.request.prioritiesChanged()
}

function retryRow(server: ServerHome,row: HomeRow) {
 if(homeLoad)void loadRow(server,row,homeLoad,true)
}
function retryDiscovery(server: ServerHome) {
 if(homeLoad)void discover(server,homeLoad)
}

function serverForLoad(account: Account, cached?: ServerHome): ServerHome {
 const server: ServerHome = {
  account,preferences:readPreferences(account.id),libraries:cached?.libraries??[],
  rows:cached?.rows.map(row=>({...row,loading:false,needsPreview:isLazyPreviewKey(row.key)}))??[],
  discovering:false,error:cached?.error,artworkRevision:generation
 }
 server.rows=selectedRows(server)
 return server
}

async function loadServer(server: ServerHome, load: HomeLoad) {
 // Built-in categories already have their routes. Discovered library rows
 // get their own timeout when their routes are available.
 await Promise.all([
  discover(server,load),
  ...server.rows.filter(row=>!isLazyPreviewKey(row.key)).map(row=>loadRow(server,row,load))
 ])
}

async function load() {
 if (!active) {
  reloadOnActivate = true
  return
 }
 generation++
 homeLoad?.controller.abort()
 homeArtwork.cancelPending()
 const sessionLoad = startHomeLoad()
 // An open item action belongs to the connection that produced the item.
 for(const target of [deleting,playlistTarget,ratingTarget,shareTarget]) {
  if(target.value&&!isCurrentConnection(target.value.account))target.value=undefined
 }
 if(context.value&&!isCurrentConnection(context.value.server.account))context.value=undefined
 if(prompt.value&&!isCurrentConnection(prompt.value.server.account))prompt.value=undefined
 const previous=new Map(servers.value.map(server=>[connectionKey(server.account),server]))
 servers.value=props.accounts.filter(account=>['jellyfin','emby','plex'].includes(account.providerId))
  .map(account=>serverForLoad(account,previous.get(connectionKey(account))))
 const activeIds = new Set(servers.value.map(server => server.account.id))
 for (const key of shelfSnapshots.keys()) {
  const accountId = key.split(':')[0]
  if (accountId && !activeIds.has(accountId)) shelfSnapshots.delete(key)
 }
 await Promise.all(servers.value.map(server=>loadServer(server,sessionLoad)))
}
function save(server:ServerHome,value:ServerPreferences){try{writePreferences(server.account.id,value);server.preferences=value;window.dispatchEvent(new CustomEvent('boxplayer:server-home-changed',{detail:server.account.id}))}catch(cause){server.error=(cause as Error).message}}
function toggle(server:ServerHome,key:string,checked:boolean){const current=serverHomeKeys(server);save(server,{...server.preferences,homeCustomized:true,home:checked?[...new Set([...current,key])]:current.filter(value=>value!==key)})}
function move(server:ServerHome,key:string,offset:number){const keys=[...serverHomeKeys(server)],index=keys.indexOf(key),target=index+offset;if(index<0||target<0||target>=keys.length)return;[keys[index],keys[target]]=[keys[target]!,keys[index]!];save(server,{...server.preferences,homeCustomized:true,home:keys})}
const items = computed<HomeManagementItem[]>(() => servers.value.flatMap(server => {
 const active = [...new Set(serverHomeKeys(server))]
 const activeKeys = new Set(active)
 const available = choices(server)
 // The management draft must begin in the server's effective shelf order.
 const ordered = [...active.flatMap(key => { const choice = available.get(key); return choice ? [choice] : [] }), ...[...available.values()].filter(choice => !activeKeys.has(choice.key))]
 return ordered.map(choice => ({
  id:server.account.id+':'+choice.key,title:choice.title,sourceId:server.account.id,
  sourceTitle:server.account.name,available:true,optIn:!activeKeys.has(choice.key),
 }))
}))
watch(items, value => emit('items', value), {immediate:true})
const serverMenus = computed(() => servers.value.flatMap(server => {
 const available = choices(server)
 return serverHomeKeys(server).flatMap(key => {
  const choice = available.get(key)
  return choice ? [{
   accountId:server.account.id,id:server.account.id+':'+key,
   title:choice.title+' - '+server.account.name,route:choice.route,
  }] : []
 })
}))
watch(serverMenus, navigation.setServerMenus, {immediate:true})

function canResume(item: ServerItem) {
 const progress = item.progress ?? 0
 return progress < 100 && (progress > 0 || !item.watched)
}
const leadKind = computed<'resume'|'latest'>(() => generalPreferences.recentlyPlayed &&
 (props.hasLocalResume || servers.value.some(server=>server.rows.some(row=>row.key==='resume'&&row.items.some(item=>canResume(item)))))
 ? 'resume' : 'latest')
watch(leadKind, kind => emit('leadKind', kind), { immediate:true })
const leadSources = computed(() => props.unifiedLead ? orderedServers.value.flatMap(server =>
 server.rows.filter(row=>row.key===leadKind.value).map(row=>({server,row}))) : [])
const leadCards = computed<UnifiedLibraryCard[]>(previous => {
 const next = leadSources.value.flatMap(({ server, row }) => {
  const cards = rowProjection(server, row).cards.value
  return row.key === 'resume' ? cards.filter((_, index) => canResume(row.items[index]!)) : cards
 })
 if (previous && previous.length === next.length && previous.every((card, index) => card === next[index])) {
  return previous
 }
 return next
})
const discoveryErrorRows = new WeakMap<ServerHome, ComputedRef<UnifiedLibraryRow>>()
function discoveryErrorRow(server: ServerHome): UnifiedLibraryRow {
 let cached = discoveryErrorRows.get(server)
 if (!cached) {
  cached = computed(() => ({
   key: server.account.id,
   title: server.account.name,
   cards: [],
   error: server.error,
   retry: () => retryDiscovery(server),
   more: () => emit('navigate', server.account.id, { kind: 'root', title: '媒体库' })
  }))
  discoveryErrorRows.set(server, cached)
 }
 return cached.value
}
const shelfDisplays = new WeakMap<ServerHome, ServerHomeShelfDisplay>()
function shelfDisplay(server: ServerHome): ServerHomeShelfDisplay {
 const cached = shelfDisplays.get(server)
 if (cached) return cached
 const display: ServerHomeShelfDisplay = {
  row: row => rowProjection(server, row).display.value,
  snapshot: key => snapshot(server.account.id + ':' + key),
  visibility: (row, visible, inViewport) =>
   setShelfVisibility(server, row, visible, inViewport ? viewportShelves : nearbyShelves),
 }
 shelfDisplays.set(server, display)
 return display
}
watch([()=>JSON.stringify([...currentConnections.value]),()=>props.manager,()=>props.favoritesOnly,()=>props.unifiedLead],()=>void load(),{immediate:true})

function reloadSource(index: number, sessionLoad: HomeLoad) {
 const current = servers.value[index]!
 generation++
 servers.value[index] = serverForLoad(current.account, current)
 sessionLoad.request.cancelAccount(current.account.id)
 void loadServer(servers.value[index]!, sessionLoad)
}

function refresh(event: Event) {
 let match: ((server: ServerHome) => boolean) | undefined
 if (event instanceof StorageEvent) {
  if (!event.key?.startsWith('boxplayer:server-workspace:')) return
  match = server => preferenceKey(server.account.id) === event.key
 } else if (event instanceof CustomEvent && typeof event.detail === 'string') {
  const accountId = event.detail
  match = server => server.account.id === accountId
 }
 if (!match) { void load(); return }
 const index = servers.value.findIndex(match)
 const current = servers.value[index]
 if (!current || !isCurrentConnection(current.account)) return
 if (!active) interruptedSources.add(current.account.id)
 else if (homeLoad) reloadSource(index, homeLoad)
}

onDeactivated(() => {
 active = false
 for (const server of servers.value) {
  if (server.discovering || server.rows.some(row => row.loading)) interruptedSources.add(server.account.id)
 }
 homeLoad?.controller.abort()
})
onActivated(() => {
 if (active) return
 active = true
 if (reloadOnActivate) {
  reloadOnActivate = false
  void load()
 } else {
  const sessionLoad = startHomeLoad()
  servers.value.forEach((server, index) => {
   if (interruptedSources.has(server.account.id)) reloadSource(index, sessionLoad)
   else void loadNearbyRows(server, sessionLoad)
  })
 }
 interruptedSources.clear()
})
onMounted(()=>{window.addEventListener('storage',refresh);window.addEventListener('boxplayer:server-home-changed',refresh)})
onBeforeUnmount(()=>{active=false;homeLoad?.controller.abort();homeArtwork.cancelPending();shelfSnapshots.clear();nearbyShelves.clear();viewportShelves.clear();window.removeEventListener('storage',refresh);window.removeEventListener('boxplayer:server-home-changed',refresh)})
useErrorNotice(()=>error.value,{title:'服务器操作未完成'})
</script>
<template>
 <div class="server-home-sections" :aria-busy="busy"><div v-if="deleting" class="server-prompt-mask"><form role="dialog" aria-label="删除服务器媒体" @submit.prevent="removeItem"><h3>删除 {{deleting.item.name}}？</h3><p>此操作会请求媒体服务器删除媒体文件。</p><button :disabled="busy" type="submit">确认删除</button><button :disabled="busy" type="button" @click="deleting=undefined">取消</button></form></div><SourceCardMenu v-if="sourceContext" :source-id="sourceContext.id" :x="sourceContext.x" :y="sourceContext.y" @close="sourceContext=undefined" @reorder="reordering=true;sourceContext=undefined" @reauthorize="sourceManager=true;sourceContext=undefined"/><SourceManager v-if="sourceManager" @close="sourceManager=false" @saved="sources.refresh();sourceManager=false"/><ServerRating v-if="ratingTarget" :account-id="ratingTarget.account.id" :item="ratingTarget.item" @close="ratingTarget=undefined"/><ServerShare v-if="shareTarget" :item="shareTarget.item" @close="shareTarget=undefined"/><WorkspaceContextMenu v-if="context" :x="context.x" :y="context.y" :entries="menuEntries" label="服务器分类菜单" @action="action" @close="context=undefined"/><div v-if="prompt" class="server-prompt-mask"><form role="dialog" @submit.prevent="savePrompt"><h3>{{prompt.kind==='add'?'添加到收藏夹':prompt.kind==='rename'?'重命名收藏夹':'选择封面'}}</h3><input v-if="prompt.kind!=='cover'||!isLocalCoverData(prompt.value)" v-model="prompt.value" :aria-label="prompt.kind!=='cover'?'名称':'服务器封面路径'" :disabled="busy"/><img v-else class="favorite-cover-preview" :src="prompt.value" alt="已选封面"/><template v-if="prompt.kind==='cover'"><button type="button" :disabled="busy" @click="chooseFavoriteCover">选择图片…</button><button v-if="prompt.value" type="button" :disabled="busy" @click="prompt.value=''">恢复默认封面</button></template><button type="submit">保存</button><button type="button" @click="prompt=undefined">取消</button></form></div>
  <ServerPlaylistPicker v-if="playlistTarget" :key="JSON.stringify([playlistTarget.account.id, playlistTarget.item.id])" :account="playlistTarget.account" :item="playlistTarget.item" @close="playlistTarget=undefined" />
  <slot v-if="unifiedLead" name="lead" :kind="leadKind" :cards="leadCards" />
  <template v-for="server in orderedServers" :key="server.account.id">
   <section v-if="manager" class="server-home-manager"><h3>{{server.account.name}}</h3><p v-if="server.error" role="alert">{{server.error}} <button :disabled="server.discovering" @click="retryDiscovery(server)">重试</button></p><label v-for="choice in choices(server).values()" :key="choice.key"><input type="checkbox" :checked="serverHomeKeys(server).includes(choice.key)" @change="toggle(server,choice.key,($event.target as HTMLInputElement).checked)"/><span>{{choice.title}}</span><button aria-label="上移" @click.prevent="move(server,choice.key,-1)"><ArrowUp :size="15" :stroke-width="1.75" /></button><button aria-label="下移" @click.prevent="move(server,choice.key,1)"><ArrowDown :size="15" :stroke-width="1.75" /></button></label></section>
   <template v-else>
    <section v-if="!hideFavorites" class="server-home-favorites"><header><h2>{{server.account.name}}</h2><button @click="emit('navigate',server.account.id,{kind:'root',title:'媒体库'})">查看全部</button></header><div class="server-home-cards"><div role="button" tabindex="0" class="server-source-card" @contextmenu.prevent="sourceContext={id:server.account.id,x:$event.clientX,y:$event.clientY}" @click="emit('navigate',server.account.id,{kind:'root',title:'媒体库'})"><img v-if="sourceCover(server.account.id)" class="source-symbol source-cover-image" :src="sourceCover(server.account.id)" alt=""/><span v-else class="source-symbol"><LayoutGrid :size="28" :stroke-width="1.75" /></span><strong>{{server.account.name}}</strong><span v-if="reordering"><button aria-label="前移来源" @click.stop="moveSource(server.account.id,-1)"><ArrowUp :size="14" :stroke-width="1.75" /></button><button aria-label="后移来源" @click.stop="moveSource(server.account.id,1)"><ArrowDown :size="14" :stroke-width="1.75" /></button><button @click.stop="reordering=false">完成</button></span></div><button v-for="favorite in server.preferences.favorites.filter(favorite=>favoritesOnly||!favorite.hiddenOnHome)" :key="favorite.key" @click="emit('navigate',server.account.id,favorite.route)" @contextmenu.prevent="openMenu($event,server,favorite.route,undefined,favorite)"><div class="favorite-art"><ServerArtwork v-if="favorite.cover" :account="server.account" :path="favorite.cover" :alt="favorite.title"/><span v-else><Star :size="24" :stroke-width="1.75" /></span></div><strong>{{favorite.title}}</strong></button></div></section>
    <UnifiedMediaRow v-if="server.error && !server.rows.some(row => row.error)" :retrying="server.discovering"
      :row="discoveryErrorRow(server)" />
    <ServerHomeShelfRows :rows="server.rows" :home-keys="serverHomeKeys(server)"
      :portrait="server.preferences.portrait" :lead-kind="unifiedLead ? leadKind : undefined"
      :display="shelfDisplay(server)" />

   </template>
  </template>
 </div>
</template>
<style scoped>
.favorite-cover-preview { max-width: 100%; max-height: 160px; object-fit: contain; }
.source-cover-image { display: block; width: 100%; height: 104px; border-radius: 8px; object-fit: cover; }

.server-prompt-mask{position:fixed;inset:0;background:#0004;display:grid;place-items:center;z-index:550}.server-prompt-mask form{padding:24px;background:var(--background);border-radius:14px;display:grid;gap:14px}.server-prompt-mask input{padding:8px;border:1px solid var(--border);border-radius:6px}.server-home-sections{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;gap:26px}h2{font-size:19px;margin:0}header{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}header button{color:var(--primary)}.server-home-cards{display:flex;gap:20px;overflow:auto;padding:4px}.server-home-cards>button,.server-home-cards>.server-source-card{flex:0 0 150px;min-width:0;text-align:left}.server-home-cards strong,.server-home-cards small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:8px}.server-home-poster{aspect-ratio:2/3;border-radius:12px;overflow:hidden}.server-source-card,.favorite-art{border-radius:12px;background:var(--secondary)}.server-source-card{text-align:center!important;min-height:160px;padding:16px}.source-symbol,.favorite-art>span{color:var(--primary);font-size:48px}.favorite-art{height:120px;display:grid;place-items:center;overflow:hidden}.server-home-manager label{display:flex;align-items:center;gap:10px;padding:10px;border-bottom:1px solid var(--border)}.server-home-manager label span{flex:1}.server-home-manager h3{margin:12px 0}.server-home-manager button{padding:6px 10px;color:var(--primary)}[role=alert]{color:#b93838}
</style>
