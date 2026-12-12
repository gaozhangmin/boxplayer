import {useFileSourcesStore} from '@/stores/fileSources'
/** Native persistence boundary for the unchanged Electron category browser. */
import {computed, reactive,toRaw,type ComputedRef} from 'vue'
import {cachedArtwork,originalArtwork} from '../artworkCache'
import {useVideoCatalog, type VideoItem} from '../catalog'
import {videoGroups} from '../presentation'
import {asAppError} from '@/platform/native'
import {message} from '@/features/files/adapters/sourceServices'
import type {MediaLibraryItem, DriveFileItem, MediaSeason, MediaEpisode} from '@/features/files/electron/mediaTypes'
export function nativeFile(item:VideoItem):DriveFileItem{return {id:item.id,name:item.fileName,path:item.fileId,userId:item.sourceId,cloudType:item.local?'local':useFileSourcesStore().accounts.find(account=>account.id===item.sourceId)?.providerId,driveId:item.local?'local':item.sourceId,driveServerId:item.local?'local':item.sourceId,fileSize:item.size,height:item.height,videoDuration:item.duration?String(item.duration):undefined}}
interface EpisodeFiles {
 firstFile: VideoItem
 files: DriveFileItem[]
 metadata?: MediaEpisode
}

function projectSeasons(files: VideoItem[], driveFiles: DriveFileItem[]): MediaSeason[] {
 const seasons = new Map<number, { metadata?: MediaSeason; episodes: Map<number, EpisodeFiles> }>()
 let remainingEpisodes = 0
 files.forEach((file, index) => {
  const seasonNumber = file.seasonNumber || 1
  const episodeNumber = file.episodeNumber || 1
  let season = seasons.get(seasonNumber)
  if (!season) {
   season = { episodes: new Map() }
   seasons.set(seasonNumber, season)
  }
  let episode = season.episodes.get(episodeNumber)
  if (!episode) {
   episode = { firstFile: file, files: [] }
   season.episodes.set(episodeNumber, episode)
   remainingEpisodes++
  }
  episode.files.push({ ...driveFiles[index]! })
 })

 // Season and episode metadata each use their first match in input order.
 // Metadata on a different file can fill an episode whose own file has none.
 let remainingSeasons = seasons.size
 for (const file of files) {
  if (!remainingSeasons && !remainingEpisodes) break
  for (const metadata of file.originalMetadata?.seasons ?? []) {
   const season = seasons.get(metadata.seasonNumber)
   if (!season) continue
   if (!season.metadata) {
    season.metadata = metadata
    remainingSeasons--
   }
   for (const episodeMetadata of metadata.episodes ?? []) {
    const episode = season.episodes.get(episodeMetadata.episodeNumber)
    if (!episode || episode.metadata) continue
    episode.metadata = episodeMetadata
    remainingEpisodes--
   }
  }
 }

 return Array.from(seasons, ([seasonNumber, season]) => ({
  ...season.metadata, id: seasonNumber, seasonNumber,
  name: season.metadata?.name || 'Season ' + seasonNumber,
  episodeCount: season.episodes.size,
  episodes: Array.from(season.episodes, ([episodeNumber, { firstFile, files, metadata }]) => ({
   ...metadata, id: episodeNumber, seasonNumber, episodeNumber,
   stillPath: cachedArtwork(metadata?.stillPath) ?? metadata?.stillPath,
   name: metadata?.name || firstFile.name, overview: metadata?.overview || firstFile.overview,
   driveFiles: files,
  })),
 }))
}

export function originalItem(item:VideoItem,files:VideoItem[]=[item]):MediaLibraryItem{
 const driveFiles = files.map(nativeFile)
 const result:MediaLibraryItem={...item.originalMetadata,...item,id:item.id,parentId:'',posterUrl:cachedArtwork(item.poster),backdropUrl:cachedArtwork(item.backdrop),addedAt:new Date(item.addedAt),lastWatched:item.lastWatched?new Date(item.lastWatched):undefined,watchProgress:(item.progress||0)/100,mediaSubtype:item.mediaSubtype as MediaLibraryItem['mediaSubtype'],metadataSource:item.metadataSource==='server'?undefined:item.metadataSource,networks:item.networks?.map((name,index)=>({id:index,name,logo_path:''})),driveFiles,collectionMovies:undefined}
 if (item.type === 'tv') result.seasons = projectSeasons(files, driveFiles)
 return result
}
export function originalLibrary(){return videoGroups(useVideoCatalog().items).map(group=>originalItem(group.item,group.files))}
function nativeReferences(item: MediaLibraryItem) {
 return [item.id, ...item.driveFiles.map(file => file.id),
  ...(item.seasons || []).flatMap(season => (season.episodes || []).flatMap(episode => episode.driveFiles.map(file => file.id)))]
}
export function nativeItems(items:MediaLibraryItem[]){const ids=new Set(items.flatMap(nativeReferences));return useVideoCatalog().items.filter(item=>ids.has(item.id))}
const positionsByCatalog = new WeakMap<ReturnType<typeof useVideoCatalog>, ComputedRef<Map<string, number>>>()
export function nativeItem(item: MediaLibraryItem) {
 const catalog = useVideoCatalog()
 let index = positionsByCatalog.get(catalog)
 if (!index) {
  index = computed(() => {
   const positions = new Map<string, number>()
   catalog.items.forEach((row, position) => {
    if (!positions.has(row.id)) positions.set(row.id, position)
   })
   return positions
  })
  positionsByCatalog.set(catalog, index)
 }
 const positions = index.value
 let first: number | undefined
 for (const file of item.driveFiles) {
  const position = positions.get(file.id)
  if (position !== undefined && (first === undefined || position < first)) first = position
 }
 const position = first ?? positions.get(item.id)
 return position === undefined ? undefined : catalog.items[position]
}
export function mediaIds(id:string):string[]{const catalog=useVideoCatalog();if(catalog.items.some(item=>item.id===id))return [id];for(const group of videoGroups(catalog.items)){if(id===group.item.id)return group.files.map(item=>item.id);const suffix=id.slice(group.item.id.length).match(/^_(\d+)(?:_(\d+))?$/);if(id.startsWith(group.item.id)&&suffix)return group.files.filter(item=>item.seasonNumber===Number(suffix[1])&&(!suffix[2]||item.episodeNumber===Number(suffix[2]))).map(item=>item.id)}return []}
function persist(action:()=>Promise<unknown>){void action().catch(error=>message.error(asAppError(error).message))}
export function updateOriginal(item:MediaLibraryItem){const catalog=useVideoCatalog(),ids=nativeItems([item]).map(row=>row.id);return catalog.update(draft=>{for(const row of draft.items)if(ids.includes(row.id))Object.assign(row,{name:item.name,type:item.type,year:item.year,rating:item.rating,overview:item.overview,certification:item.certification,poster:originalArtwork(item.posterUrl),backdrop:originalArtwork(item.backdropUrl),genres:item.genres,tmdbId:item.tmdbId,metadataSource:'manual',originalMetadata:JSON.parse(JSON.stringify(toRaw(item)))})})}
export async function setCatalogWatched(ids: readonly string[], watched: boolean) {
 const selected = new Set(ids)
 if (!selected.size) return
 await useVideoCatalog().update(draft => {
  for (const item of draft.items) {
   if (!selected.has(item.id)) continue
   item.watched = watched
   item.progress = watched ? 100 : 0
  }
 })
}
export function useMediaLibraryStore(){const catalog=useVideoCatalog();
 const itemsById = computed(() => new Map(catalog.items.map(item => [item.id, item])))
 const continuing = computed(() => videoGroups(catalog.items)
  .filter(group => group.files.some(item => !item.continueHidden && (item.continueAdded || Number(item.progress) > 0)))
  .map(group => originalItem(group.item, group.files)))
 function areWatched(ids: readonly string[]) {
  const state = itemsById.value
  let found = false
  for (const id of ids) {
   const item = state.get(id)
   if (!item) continue
   if (!item.watched) return false
   found = true
  }
  return found
 }
 const store=reactive({
 get catalogRevision(){return catalog.data.revision},get mediaItems(){return originalLibrary()},
 get watchedItems(){return catalog.items.filter(item=>item.watched).map(item=>item.id)},
 isItemWatched(item: MediaLibraryItem) { return areWatched(nativeReferences(item)) },
 areFilesWatched(files: readonly DriveFileItem[]) { return areWatched(files.map(file => file.id)) },
 get playlists(){return catalog.data.playlists},
 set playlists(value:Record<string,string[]>){persist(()=>catalog.update(draft=>{
   const result:Record<string,string[]>={};for(const [name,ids] of Object.entries(value))result[name]=[...new Set(ids.flatMap(mediaIds))];draft.playlists=result
 }))},
 get continueWatching(){return continuing.value},
 isFavorite(id:string){return mediaIds(id).some(key=>itemsById.value.get(key)?.favorite)},
 isWatched(id:string){return areWatched(mediaIds(id))},
 toggleFavorite(id:string){const ids=mediaIds(id),value=!store.isFavorite(id);persist(()=>catalog.update(draft=>{for(const item of draft.items)if(ids.includes(item.id))item.favorite=value}))},
 markWatched(id: string | readonly string[], value: boolean) {
  persist(() => setCatalogWatched(typeof id === 'string' ? mediaIds(id) : id, value))
 },
 updateMediaItem(_id:string,item:MediaLibraryItem){persist(()=>updateOriginal(item))},
 renamePlaylist(oldName:string,name:string){persist(()=>catalog.update(draft=>{draft.playlists[name]=draft.playlists[oldName]||[];delete draft.playlists[oldName]}))},
 addPlaylist(name:string){persist(()=>catalog.update(draft=>{draft.playlists[name]||=[]}))},
 removePlaylist(name:string){persist(()=>catalog.update(draft=>{delete draft.playlists[name]}))}
 });return store}
export function setMediaWatched(item:MediaLibraryItem,value:boolean,store:ReturnType<typeof useMediaLibraryStore>){store.markWatched(nativeItems([item]).map(row => row.id), value)}
export function loadCustomSeries(){return Object.entries(useVideoCatalog().data.series).map(([title,ids])=>({id:encodeURIComponent(title),title,members:ids.map(id=>({id,serverId:undefined as string|undefined}))}))}
export const originalLibraryRevision=computed(()=>useVideoCatalog().data.revision)
export default {async getHomeMediaLibrary(){return originalLibrary()},async getMediaLibraryCollectionItems(item:MediaLibraryItem){return originalLibrary().filter(row=>row.collectionId===item.collectionId)}}
