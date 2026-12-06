<script setup lang="ts">
import { isLocalCoverData, validServerCover } from './cover'
import {useErrorNotice} from '@/lib/useErrorNotice'
import {computed,onMounted,onUnmounted,ref,watch} from 'vue'
import type {Account} from '../sources/contracts'
import {serverItemRoute} from './itemRoute'
import {categories,collectPlayable,collectEpisodeQueue,isServerPlaylistCandidate,setWatched,type BrowseRoute,type ServerItem} from './workspace'
import {createServerHomeRequestQueue} from './homeRequests'
import {useVideoCatalog,type VideoItem} from '../library/catalog'
import {serverFavorite} from '../sources/mediaServer'
import {serverArtwork} from '../sources/serverMetadata'
import {deleteServerMedia} from '../sources/playlists'
import {generalPreferences} from '../library/displayPreferences'
import {asAppError,nativeCall} from '@/platform/native'
import WorkspaceContextMenu from '../library/WorkspaceContextMenu.vue'
import type {MenuEntry} from '../library/workspaceMenus'
import {readPreferences,writePreferences,preferenceKey,type ServerPreferences,type Favorite} from './preferences'
import type {HomeManagementItem} from '../library/unifiedHomeManagement'
import {useLibraryNavigation} from '@/stores/libraryNavigation'
import {useFileSourcesStore} from '@/stores/fileSources'
import SourceManager from '../sources/SourceManager.vue'
import SourceCardMenu from '../files/SourceCardMenu.vue'
import ServerRating from './ServerRating.vue'
import ServerPlaylistPicker from './ServerPlaylistPicker.vue'
import ServerShare from './ServerShare.vue'
import ServerResumeRow from './electron/ServerResumeRow.vue'
import ServerPosterRow from './electron/ServerPosterRow.vue'
import UnifiedMediaRow from '../library/electron/UnifiedMediaRow.vue'
import HomeShelfViewport from '../library/electron/HomeShelfViewport.vue'
import type {UnifiedLibraryRow} from '../library/electron/types'
import ServerArtwork from './ServerArtwork.vue'
const props=defineProps<{accounts:Account[];manager?:boolean;favoritesOnly?:boolean;hideFavorites?:boolean;unifiedLead?:boolean;hasLocalResume?:boolean}>()
const emit=defineEmits<{navigate:[accountId:string,route:BrowseRoute];items:[items:HomeManagementItem[]];loading:[value:boolean];content:[visible:boolean];leadKind:[kind:'resume'|'latest']}>()
interface HomeChoice { key: string; title: string; route: BrowseRoute }
interface HomeRow extends HomeChoice { items: ServerItem[]; error?: string; loading: boolean; needsPreview: boolean }
interface ServerHome {
 account: Account
 preferences: ServerPreferences
 libraries: ServerItem[]
 rows: HomeRow[]
 discovering: boolean
 error?: string
}
const navigation=useLibraryNavigation(),sources=useFileSourcesStore(),sourceManager=ref(false),reordering=ref(false)
const servers=ref<ServerHome[]>([])
const loading=computed(()=>servers.value.some(server=>server.discovering || server.rows.some(row=>row.loading)))
watch(() => loading.value && props.accounts.length > 0, value => emit('loading', value), { immediate: true })
watch(() => servers.value.some(server => !!server.error || server.rows.some(row => row.needsPreview || row.loading || !!row.error || row.items.length > 0)),
  visible => emit('content', visible), { immediate: true })

const sourceContext=ref<{id:string;x:number;y:number}>(),ratingItem=ref<ServerItem>(),ratingAccount=ref(''),shareItem=ref<ServerItem>()
const deleting=ref<{account:Account;item:ServerItem}>()
const playlistTarget=ref<{account:Account;item:ServerItem}>()
const catalog=useVideoCatalog(),error=ref(''),busy=ref(false)
const context=ref<{server:ServerHome;route:BrowseRoute;item?:ServerItem;favorite?:Favorite;x:number;y:number}>()
const prompt=ref<{server:ServerHome;favorite:Favorite;kind:'rename'|'cover'|'add';value:string}>()
function openMenu(event:MouseEvent,server:ServerHome,route:BrowseRoute,item?:ServerItem,favorite?:Favorite){context.value={server,route,item,favorite,x:event.clientX,y:event.clientY}}
const menuEntries=computed<MenuEntry[]>(()=>{const target=context.value;if(!target)return[];const base=[{id:'play',label:'播放'},{id:'loop',label:'循环播放'},{id:'shuffle',label:'随机播放'}];if(target.item){const item=target.item,tv=['series','show','season'].includes(item.kind),ids=tv?['play','loop','shuffle','rating','favorite','refresh','watched','playlist','delete']:['play','loop','rating','share','download','refresh','watched','favorite','playlist','delete'];const labels:Record<string,string>={play:'播放',loop:'循环播放',shuffle:'随机播放',rating:'个人评分',favorite:item.favorite?'取消收藏':'收藏',refresh:'刷新',watched:item.watched?'标记为未观看':'标记为已观看',playlist:'播放列表',share:'分享',download:'下载',delete:'删除'};return ids.filter(id=>id!=='delete'||generalPreferences.fileManagement).map(id=>({id,label:labels[id]!,disabled:id==='playlist'&&!isServerPlaylistCandidate(item)||id==='rating'&&item.kind==='season'||id==='download'&&!item.playable}))};if(target.favorite?.content)return [...base,{id:'favorite',label:'收藏'},{id:'cover',label:'选择封面'}];return [...base,...(target.favorite?[{id:'removeFavorite',label:'从收藏夹移除'},{id:'rename',label:'重命名收藏夹'},{id:'hide',label:target.favorite.hiddenOnHome?'在主屏幕显示':'在主屏幕隐藏'},{id:'cover',label:'选择封面'}]:[{id:'addFavorite',label:'添加到收藏夹'}])]})
function playResume(server:ServerHome,route:BrowseRoute,item:ServerItem){context.value={server,route,item,x:0,y:0};void action('play')}
async function action(id:string){const target=context.value;if(!target)return;context.value=undefined;error.value='';busy.value=true;try{
 if (id === 'play' || id === 'loop' || id === 'shuffle') {
  const { account } = target.server
  const episode = target.item?.kind === 'episode' && target.item.playable ? target.item : undefined
  const rows = episode ? await collectEpisodeQueue(account, episode)
    : target.item?.playable ? [target.item] : await collectPlayable(account, target.route)
  const items: VideoItem[] = rows.map(item => ({
    id: JSON.stringify([account.id, item.id]), sourceId: account.id, fileId: item.id,
    fileName: item.name, name: item.name, type: item.kind === 'movie' ? 'movie' : 'tv',
    local: false, addedAt: '', genres: item.genres || [], size: 0,
  }))
  const index = episode ? rows.findIndex(row => row.id === episode.id) : -1
  const selected = items[index]
  if (selected && id === 'play') await catalog.play(selected, items)
  else await catalog.playMany(selected && id === 'loop' ? [...items.slice(index), ...items.slice(0, index)] : items, id)
 }
 else if(id==='delete'&&target.item)deleting.value={account:target.server.account,item:target.item}
 else if(id==='rating'&&target.item){ratingAccount.value=target.server.account.id;ratingItem.value=target.item}
 else if(id==='playlist'&&target.item&&isServerPlaylistCandidate(target.item))playlistTarget.value={account:target.server.account,item:target.item}
 else if(id==='share'&&target.item)shareItem.value=target.item
 else if(id==='download'&&target.item)await nativeCall('source_download',{accountId:target.server.account.id,fileId:target.item.id,name:target.item.name})
 else if(id==='watched'&&target.item){await setWatched(target.server.account,target.item.id,!target.item.watched);await load()}
 else if(id==='favorite'){const item=target.item;if(item)await serverFavorite(target.server.account,item.id,!item.favorite);else if(target.route.id)await serverFavorite(target.server.account,target.route.id,true);await load()}
 else if(id==='refresh')await load()
 else if(id==='addFavorite'){const key=JSON.stringify([target.route.kind,target.route.id||'',target.route.category||'',target.route.favoriteType||'']);prompt.value={server:target.server,favorite:{key,title:target.route.title,route:target.route},kind:'add',value:target.route.title}}
 else if(target.favorite){if(id==='rename'||id==='cover')prompt.value={server:target.server,favorite:target.favorite,kind:id,value:id==='rename'?target.favorite.title:target.favorite.cover||''};else save(target.server,{...target.server.preferences,favorites:id==='removeFavorite'?target.server.preferences.favorites.filter(value=>value.key!==target.favorite!.key):target.server.preferences.favorites.map(value=>value.key===target.favorite!.key?{...value,hiddenOnHome:!value.hiddenOnHome}:value)})}
 }catch(cause){error.value=(cause as Error).message}finally{busy.value=false}}
async function removeItem(){const target=deleting.value;if(!target)return;busy.value=true;error.value='';try{await deleteServerMedia(target.account,target.item);deleting.value=undefined;await load()}catch(cause){error.value=(cause as Error).message}finally{busy.value=false}}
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
const artwork=ref<Record<string,string>>({})
const pendingArtwork=new Map<string,number>(),visibleShelves=new Set<string>()
function clearArtwork(){for(const value of Object.values(artwork.value))URL.revokeObjectURL(value);artwork.value={};pendingArtwork.clear()}
function artworkPath(row: HomeRow,item: ServerItem) {
 return row.key==='resume' ? item.backdropPath||item.imagePath : item.imagePath
}
function artworkKey(account: Account,path: string|undefined) {
 return JSON.stringify([account.id,account.providerId,account.baseUrl,account.userId,path])
}
function pruneArtwork() {
 const entries=Object.entries(artwork.value)
 if(!entries.length)return
 const retained=new Set(servers.value.flatMap(server=>server.rows.flatMap(row=>
  row.items.map(item=>artworkKey(server.account,artworkPath(row,item))))))
 const next=Object.fromEntries(entries.filter(([key,url])=>{
  if(retained.has(key))return true
  URL.revokeObjectURL(url)
  return false
 }))
 if(Object.keys(next).length!==entries.length)artwork.value=next
}
async function visibleArtwork(server: ServerHome, row: HomeRow, visible: boolean) {
 const shelfKey=server.account.id+':'+row.key
 if(!visible){visibleShelves.delete(shelfKey);return}
 if(!servers.value.includes(server))return
 visibleShelves.add(shelfKey)
 const attempt=generation
 const items=row.items
 for(const item of items){
  if(attempt!==generation||items!==row.items||!server.rows.includes(row))return
  const path=artworkPath(row,item)
  const key=artworkKey(server.account,path)
  if(!path||artwork.value[key]||pendingArtwork.has(key))continue
  pendingArtwork.set(key,attempt)
  try{
   const url=await serverArtwork(server.account,path)
   const stillUsed=server.rows.some(shelf=>shelf.items.some(entry=>artworkPath(shelf,entry)===path))
   if(attempt!==generation||!stillUsed)URL.revokeObjectURL(url)
   else artwork.value={...artwork.value,[key]:url}
  }catch{}finally{if(pendingArtwork.get(key)===attempt)pendingArtwork.delete(key)}
 }
}
onUnmounted(clearArtwork)
const shelfSnapshots=new Map<string,{height?:number;scrollLeft?:number}>()
function snapshot(key:string){let value=shelfSnapshots.get(key);if(!value){value={};shelfSnapshots.set(key,value)}return value}
function originalServerRow(server:ServerHome,row:ServerHome['rows'][number]):UnifiedLibraryRow{return {key:row.key==='resume'?'resume':server.account.id+':'+row.key,title:row.title+' - '+server.account.name,landscape:row.key==='resume'||!server.preferences.portrait,error:row.error,loading:row.loading&&!row.error,retry:()=>retryRow(server,row),more:()=>emit('navigate',server.account.id,row.route),cards:row.items.map(item=>({key:server.account.id+':'+item.id,title:item.name,sortValues:{title:item.name,addedAt:item.sortValues?.[row.key==='resume'?'seriesDatePlayed':'addedAt']},duration:item.duration,image:artwork.value[artworkKey(server.account,artworkPath(row,item))],rating:item.rating,overview:item.overview,progress:item.progress,action:()=>row.key==='resume'?playResume(server,row.route,item):emit('navigate',server.account.id,serverItemRoute(item,row.route.libraryId)),posterMenu:{server:true,tv:['series','show','season'].includes(item.kind),watched:!!item.watched,favorite:!!item.favorite,disabled:[...(!isServerPlaylistCandidate(item)?['playlist' as const]:[]),...(!item.playable?['download' as const]:[])],action:id=>{context.value={server,route:row.route,item,x:0,y:0};void action(id)}}}))}}
let generation=0
interface HomeLoad {
 controller: AbortController
 request: ReturnType<typeof createServerHomeRequestQueue>
}
let homeLoad: HomeLoad | undefined
const standardChoices: HomeChoice[] = categories.map(category=>({
 key:category.id,title:category.title,route:{kind:'category',category:category.id,title:category.title}
}))
function choices(server: ServerHome): HomeChoice[] {
 return [...standardChoices,...server.libraries.map(library=>({
  key:'library:'+library.id,title:library.name,route:serverItemRoute(library)
 }))]
}

function selectedRows(server: ServerHome): HomeRow[] {
 if(props.manager||props.favoritesOnly)return []
 const available=choices(server)
 const keys=new Set([...server.preferences.home,...(props.unifiedLead?['resume','latest']:[])])
 return [...keys].flatMap(key=>{
  const choice=available.find(option=>option.key===key)
  if(!choice)return []
  const row=server.rows.find(previous=>previous.key===key)
  return row ? Object.assign(row,choice) : {...choice,items:[],loading:false,needsPreview:key.startsWith('library:')}
 })
}

async function loadRow(server: ServerHome, row: HomeRow, { controller, request }: HomeLoad) {
 const session=controller.signal
 if(row.loading||session.aborted||!servers.value.includes(server)||!server.rows.includes(row))return
 row.loading=true
 try{
  const result=await request(server.account,row.route,24,visibleShelves.has(server.account.id+':'+row.key))
  if(session.aborted||!server.rows.includes(row))return
  row.items=result.items
  row.error=undefined
  pruneArtwork()
  if(visibleShelves.has(server.account.id+':'+row.key))void visibleArtwork(server,row,true)
 }catch(cause){
  if(!session.aborted&&server.rows.includes(row))row.error=asAppError(cause).message
 }finally{
  row.needsPreview=false
  row.loading=false
 }
}

async function discover(server: ServerHome, sessionLoad: HomeLoad) {
 const session=sessionLoad.controller.signal
 if(server.discovering||session.aborted||!servers.value.includes(server))return
 server.discovering=true
 try{
  const result=await sessionLoad.request(server.account,{kind:'root',title:'媒体库'},100)
  if(session.aborted)return
  server.libraries=result.items
  server.error=undefined
 }catch(cause){
  if(!session.aborted)server.error=asAppError(cause).message
 }finally{server.discovering=false}
 if(session.aborted)return
 server.rows=selectedRows(server)
 pruneArtwork()
 await Promise.all(server.rows.filter(row=>row.needsPreview && visibleShelves.has(server.account.id+':'+row.key))
  .map(row=>loadRow(server,row,sessionLoad)))
}

function setShelfVisibility(server: ServerHome,row: HomeRow,visible: boolean) {
 void visibleArtwork(server,row,visible)
 if(visible && row.needsPreview && !server.discovering && homeLoad)void loadRow(server,row,homeLoad)
}

function retryRow(server: ServerHome,row: HomeRow) {
 if(homeLoad)void loadRow(server,row,homeLoad)
}
function retryDiscovery(server: ServerHome) {
 if(homeLoad)void discover(server,homeLoad)
}

async function load() {
 generation++
 homeLoad?.controller.abort()
 pendingArtwork.clear()
 const controller=new AbortController()
 const sessionLoad=homeLoad={controller,request:createServerHomeRequestQueue(controller.signal)}
 const previous=servers.value
 servers.value=props.accounts.filter(account=>['jellyfin','emby','plex'].includes(account.providerId)).map(account=>{
  const cached=previous.find(server=>server.account.id===account.id &&
   server.account.providerId===account.providerId &&
   server.account.baseUrl===account.baseUrl &&
   server.account.userId===account.userId)
  const server: ServerHome = {
   account,preferences:readPreferences(account.id),libraries:cached?.libraries??[],
   rows:cached?.rows.map(row=>({...row,loading:false,needsPreview:row.key.startsWith('library:')}))??[],
   discovering:false,error:cached?.error
  }
  server.rows=selectedRows(server)
  return server
 })
 pruneArtwork()
 // Built-in categories already have their routes. Discovered library rows
 // get their own timeout when their routes are available.
 await Promise.all(servers.value.flatMap(server=>[
  discover(server,sessionLoad),
  ...server.rows.filter(row=>!row.key.startsWith('library:')).map(row=>loadRow(server,row,sessionLoad))
 ]))
}
function save(server:ServerHome,value:ServerPreferences){try{writePreferences(server.account.id,value);server.preferences=value;window.dispatchEvent(new CustomEvent('boxplayer:server-home-changed',{detail:server.account.id}))}catch(cause){server.error=(cause as Error).message}}
function toggle(server:ServerHome,key:string,checked:boolean){save(server,{...server.preferences,home:checked?[...new Set([...server.preferences.home,key])]:server.preferences.home.filter(value=>value!==key)})}
function move(server:ServerHome,key:string,offset:number){const keys=[...server.preferences.home],index=keys.indexOf(key),target=index+offset;if(index<0||target<0||target>=keys.length)return;[keys[index],keys[target]]=[keys[target]!,keys[index]!];save(server,{...server.preferences,home:keys})}
const items=computed<HomeManagementItem[]>(()=>servers.value.flatMap(server=>choices(server).map(choice=>({id:server.account.id+':'+choice.key,title:choice.title,sourceId:server.account.id,sourceTitle:server.account.name,available:true,optIn:true}))))
watch(items,value=>{emit('items',value);navigation.setServerMenus(servers.value.flatMap(server=>server.preferences.home.flatMap(key=>{const choice=choices(server).find(choice=>choice.key===key);return choice?[{accountId:server.account.id,id:server.account.id+':'+key,title:choice.title+' - '+server.account.name,route:choice.route}]:[]})))},{immediate:true})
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
const leadCards = computed(() => leadSources.value.flatMap(({server,row}) =>
 originalServerRow(server, leadKind.value==='resume'
   ? {...row,items:row.items.filter(item=>canResume(item))}
   : row).cards))
watch(leadSources, sources => {
 for (const {server,row} of sources) void visibleArtwork(server,row,true)
}, { flush:'post' })
function shownRows(server: ServerHome) {
 return server.rows.filter(row=> {
  const shown = row.items.length || row.error || row.loading || row.needsPreview
  if (!props.unifiedLead) return shown
  if (row.key==='resume' || row.key==='latest' && leadKind.value==='latest') return row.error && !row.items.length
  return server.preferences.home.includes(row.key) && shown
 })
}
watch([()=>JSON.stringify(props.accounts.map(account=>[account.id,account.providerId,account.baseUrl,account.userId])),()=>props.manager,()=>props.favoritesOnly,()=>props.unifiedLead],()=>void load(),{immediate:true})
function refresh(event?:Event){if(event instanceof StorageEvent&&!event.key?.startsWith('boxplayer:server-workspace:'))return;void load()}
onMounted(()=>{window.addEventListener('storage',refresh);window.addEventListener('boxplayer:server-home-changed',refresh)})
onUnmounted(()=>{generation++;homeLoad?.controller.abort();window.removeEventListener('storage',refresh);window.removeEventListener('boxplayer:server-home-changed',refresh)})
useErrorNotice(()=>error.value,{title:'服务器操作未完成'})
</script>
<template>
 <div class="server-home-sections" :aria-busy="busy"><div v-if="deleting" class="server-prompt-mask"><form role="dialog" aria-label="删除服务器媒体" @submit.prevent="removeItem"><h3>删除 {{deleting.item.name}}？</h3><p>此操作会请求媒体服务器删除媒体文件。</p><button :disabled="busy" type="submit">确认删除</button><button :disabled="busy" type="button" @click="deleting=undefined">取消</button></form></div><SourceCardMenu v-if="sourceContext" :source-id="sourceContext.id" :x="sourceContext.x" :y="sourceContext.y" @close="sourceContext=undefined" @reorder="reordering=true;sourceContext=undefined" @reauthorize="sourceManager=true;sourceContext=undefined"/><SourceManager v-if="sourceManager" @close="sourceManager=false" @saved="sources.refresh();sourceManager=false"/><ServerRating v-if="ratingItem" :account-id="ratingAccount" :item="ratingItem" @close="ratingItem=undefined"/><ServerShare v-if="shareItem" :item="shareItem" @close="shareItem=undefined"/><WorkspaceContextMenu v-if="context" :x="context.x" :y="context.y" :entries="menuEntries" label="服务器分类菜单" @action="action" @close="context=undefined"/><div v-if="prompt" class="server-prompt-mask"><form role="dialog" @submit.prevent="savePrompt"><h3>{{prompt.kind==='add'?'添加到收藏夹':prompt.kind==='rename'?'重命名收藏夹':'选择封面'}}</h3><input v-if="prompt.kind!=='cover'||!isLocalCoverData(prompt.value)" v-model="prompt.value" :aria-label="prompt.kind!=='cover'?'名称':'服务器封面路径'" :disabled="busy"/><img v-else class="favorite-cover-preview" :src="prompt.value" alt="已选封面"/><template v-if="prompt.kind==='cover'"><button type="button" :disabled="busy" @click="chooseFavoriteCover">选择图片…</button><button v-if="prompt.value" type="button" :disabled="busy" @click="prompt.value=''">恢复默认封面</button></template><button type="submit">保存</button><button type="button" @click="prompt=undefined">取消</button></form></div>
  <ServerPlaylistPicker v-if="playlistTarget" :key="JSON.stringify([playlistTarget.account.id, playlistTarget.item.id])" :account="playlistTarget.account" :item="playlistTarget.item" @close="playlistTarget=undefined" />
  <slot v-if="unifiedLead" name="lead" :kind="leadKind" :cards="leadCards" />
  <template v-for="server in orderedServers" :key="server.account.id">
   <section v-if="manager" class="server-home-manager"><h3>{{server.account.name}}</h3><p v-if="server.error" role="alert">{{server.error}} <button :disabled="server.discovering" @click="retryDiscovery(server)">重试</button></p><label v-for="choice in choices(server)" :key="choice.key"><input type="checkbox" :checked="server.preferences.home.includes(choice.key)" @change="toggle(server,choice.key,($event.target as HTMLInputElement).checked)"/><span>{{choice.title}}</span><button aria-label="上移" @click.prevent="move(server,choice.key,-1)">↑</button><button aria-label="下移" @click.prevent="move(server,choice.key,1)">↓</button></label></section>
   <template v-else>
    <section v-if="!hideFavorites" class="server-home-favorites"><header><h2>{{server.account.name}}</h2><button @click="emit('navigate',server.account.id,{kind:'root',title:'媒体库'})">查看全部</button></header><div class="server-home-cards"><div role="button" tabindex="0" class="server-source-card" @contextmenu.prevent="sourceContext={id:server.account.id,x:$event.clientX,y:$event.clientY}" @click="emit('navigate',server.account.id,{kind:'root',title:'媒体库'})"><img v-if="sourceCover(server.account.id)" class="source-symbol source-cover-image" :src="sourceCover(server.account.id)" alt=""/><span v-else class="source-symbol">▣</span><strong>{{server.account.name}}</strong><span v-if="reordering"><button aria-label="前移来源" @click.stop="moveSource(server.account.id,-1)">↑</button><button aria-label="后移来源" @click.stop="moveSource(server.account.id,1)">↓</button><button @click.stop="reordering=false">完成</button></span></div><button v-for="favorite in server.preferences.favorites.filter(favorite=>favoritesOnly||!favorite.hiddenOnHome)" :key="favorite.key" @click="emit('navigate',server.account.id,favorite.route)" @contextmenu.prevent="openMenu($event,server,favorite.route,undefined,favorite)"><div class="favorite-art"><ServerArtwork v-if="favorite.cover" :account="server.account" :path="favorite.cover" :alt="favorite.title"/><span v-else>☆</span></div><strong>{{favorite.title}}</strong></button></div></section>
    <UnifiedMediaRow v-if="server.error && !server.rows.some(row => row.error)" :retrying="server.discovering"
      :row="{ key: server.account.id, title: server.account.name, cards: [], error: server.error, retry: () => retryDiscovery(server), more: () => emit('navigate', server.account.id, { kind: 'root', title: '媒体库' }) }" />
    <template v-for="row in shownRows(server)" :key="row.key"><HomeShelfViewport @visible="visible=>setShelfVisibility(server,row,visible)" :snapshot="snapshot(server.account.id+':'+row.key)" :landscape="row.key==='resume'||!server.preferences.portrait" :reserve-height="row.needsPreview&&!row.items.length"><UnifiedMediaRow :row="originalServerRow(server,row)" :retrying="row.loading"/></HomeShelfViewport></template>

   </template>
  </template>
 </div>
</template>
<style scoped>
.favorite-cover-preview { max-width: 100%; max-height: 160px; object-fit: contain; }
.source-cover-image { display: block; width: 100%; height: 104px; border-radius: 8px; object-fit: cover; }

.server-prompt-mask{position:fixed;inset:0;background:#0004;display:grid;place-items:center;z-index:550}.server-prompt-mask form{padding:24px;background:var(--background);border-radius:14px;display:grid;gap:14px}.server-prompt-mask input{padding:8px;border:1px solid var(--border);border-radius:6px}.server-home-sections{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;gap:26px}h2{font-size:19px;margin:0}header{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}header button{color:var(--primary)}.server-home-cards{display:flex;gap:20px;overflow:auto;padding:4px}.server-home-cards>button,.server-home-cards>.server-source-card{flex:0 0 150px;min-width:0;text-align:left}.server-home-cards strong,.server-home-cards small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:8px}.server-home-poster{aspect-ratio:2/3;border-radius:12px;overflow:hidden}.server-source-card,.favorite-art{border-radius:12px;background:var(--secondary)}.server-source-card{text-align:center!important;min-height:160px;padding:16px}.source-symbol,.favorite-art>span{color:var(--primary);font-size:48px}.favorite-art{height:120px;display:grid;place-items:center;overflow:hidden}.server-home-manager label{display:flex;align-items:center;gap:10px;padding:10px;border-bottom:1px solid var(--border)}.server-home-manager label span{flex:1}.server-home-manager h3{margin:12px 0}.server-home-manager button{padding:6px 10px;color:var(--primary)}[role=alert]{color:#b93838}
</style>
