import {beforeEach,it,expect,vi} from 'vitest'
import {reactive} from 'vue'
import {flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import type {VideoItem} from '@/features/library/catalog'
import {originalItem,originalLibrary,nativeItem,nativeItems,mediaIds,useMediaLibraryStore,setMediaWatched,updateOriginal} from '@/features/library/adapters/libraryData'
import type {MediaLibraryItem, MediaEpisode} from '@/features/files/electron/mediaTypes'
import {menuOpenFile,downloadFile,type IAliGetFileModel} from '@/features/library/adapters/detailNative'
import DownDAL from '@/features/media/electron/down/DownDAL'
import usePlacement from '@/stores/categoryPlacement'
import {saveCustomSeries,loadCustomSeries} from '@/features/library/adapters/customSeries'
const fixture=vi.hoisted(()=>({catalog:null as any,native:vi.fn()}))
vi.mock('@/features/library/catalog',()=>({useVideoCatalog:()=>fixture.catalog}))
vi.mock('@/platform/native',()=>({nativeCall:(...args:unknown[])=>fixture.native(...args)}))
const item=(id:string,patch:Partial<VideoItem>={}):VideoItem=>({id,sourceId:'owner',fileId:'remote-'+id,fileName:id+'.mkv',name:id,type:'tv',tmdbId:12,local:false,addedAt:'2026-11-07',seasonNumber:1,episodeNumber:1,genres:[],size:10,...patch})
beforeEach(()=>{const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)});setActivePinia(createPinia());fixture.native.mockReset();const data=reactive({revision:1,items:[item('ep1'),item('ep1-version'),item('ep2',{episodeNumber:2}),item('other',{type:'movie',tmdbId:33})],playlists:{} as Record<string,string[]>,series:{} as Record<string,string[]>});fixture.catalog=reactive({data,get items(){return data.items},update:vi.fn(async(action:any)=>{action(data);data.revision++}),play:vi.fn(),playMany:vi.fn()})})
it('projects actual episodes and retains alternate versions without generating synthetic episodes',()=>{const library=originalLibrary(),series=library.find(item=>item.type==='tv')!;expect(library).toHaveLength(2);expect(series.seasons![0].episodes!.map(episode=>episode.episodeNumber)).toEqual([1,2]);expect(series.seasons![0].episodes![0].driveFiles.map(file=>file.id).sort()).toEqual(['ep1','ep1-version']);expect(nativeItems([series]).map(item=>item.id)).toEqual(['ep1','ep1-version','ep2'])})

it('resolves rendered cards by catalog order without scanning the catalog for every card', () => {
 let reads = 0
 const rows = Array.from({length:2000}, (_, index) => ({
  ...item('unused'), get id() { reads++; return 'file-' + index },
 }))
 fixture.catalog.data.items = rows
 const first = originalItem(rows[0]!, [rows[0]!])
 const versions = originalItem(rows[1999]!, [rows[1999]!, rows[1998]!])
 expect(nativeItem(first)).toBe(fixture.catalog.items[0])
 reads = 0
 for (let count = 0; count < 20; count++) {
  expect(nativeItem(versions)).toBe(fixture.catalog.items[1998])
 }
 expect(reads).toBeLessThan(100)
 expect(nativeItem({...first, driveFiles:[]})).toBe(fixture.catalog.items[0])

 fixture.catalog.data.items = [rows[1999], rows[0], rows[1998]]
 expect(nativeItem(versions)).toBe(fixture.catalog.items[0])
 expect(nativeItem({...first, id:'missing', driveFiles:[]})).toBeUndefined()
})

it('reads episode metadata in one pass while preserving legacy first matches and fallback files', () => {
 const episode = (seasonNumber: number, episodeNumber: number, name: string): MediaEpisode => ({
  id: 500, seasonNumber, episodeNumber, name, driveFiles: [],
 })
 const metadata = (seasons: MediaLibraryItem['seasons']): MediaLibraryItem => ({
  id: 'metadata', parentId: '', type: 'tv', name: 'Old series', genres: [], addedAt: new Date(0), driveFiles: [], seasons,
 })
 const first = item('v1', { seasonNumber: 2, episodeNumber: 3, overview: 'File description' })
 const alternate = item('v2', { seasonNumber: 2, episodeNumber: 3 })
 const later = item('v3', { seasonNumber: 2, episodeNumber: 2 })
 const missing = item('v4', { seasonNumber: 1, episodeNumber: 1 })
 const saved = [
  metadata([{ id: 10, seasonNumber: 2, name: '', episodeCount: 99, episodes: [episode(2, 4, 'Unowned')] }]),
  metadata([{ id: 11, seasonNumber: 2, name: 'Later season title', episodeCount: 99, episodes: [
   episode(2, 3, 'First episode title'), episode(2, 2, 'Second episode title'),
  ] }]),
  metadata([{ id: 12, seasonNumber: 2, name: 'Another season title', episodeCount: 99, episodes: [
   episode(2, 3, 'Later episode title'),
  ] }]),
 ]
 let reads = 0
 const files = [first, alternate, later, missing].map((file, index) => ({
  ...file, get originalMetadata() { reads++; return saved[index] },
 }))
 const result = originalItem(files[0]!, files)
 expect(reads).toBeLessThanOrEqual(files.length + 2)
 expect(result.seasons?.map(season => [season.seasonNumber, season.name, season.episodeCount]))
  .toEqual([[2, 'Season 2', 2], [1, 'Season 1', 1]])
 const firstEpisode = result.seasons![0]!.episodes![0]!
 expect(firstEpisode).toMatchObject({
  id: 3, name: 'First episode title', overview: 'File description', driveFiles: [{ id: 'v1' }, { id: 'v2' }],
 })
 expect(firstEpisode.driveFiles[0]).not.toBe(result.driveFiles[0])
 expect(result.seasons![0]!.episodes![1]).toMatchObject({ id: 2, name: 'Second episode title' })
 expect(result.seasons![1]!.episodes![0]).toMatchObject({ id: 1, name: 'v4' })
})
it('resolves original series episode identities to native files without affecting another episode',async()=>{expect(mediaIds('ep1_1_1').sort()).toEqual(['ep1','ep1-version']);const media=useMediaLibraryStore();media.markWatched('ep1_1_1',true);await flushPromises();expect(fixture.catalog.items.map((item:VideoItem)=>!!item.watched)).toEqual([true,true,false,false]);expect(media.isWatched('ep1_1_2')).toBe(false)})
it('persists original playlist ordering using only stable native identities',async()=>{const media=useMediaLibraryStore();media.playlists={Mix:['ep1_1_2','ep1_1_1','missing']};await flushPromises();expect(fixture.catalog.data.playlists.Mix[0]).toBe('ep2');expect(fixture.catalog.data.playlists.Mix.slice(1).sort()).toEqual(['ep1','ep1-version'])})
it('preserves scoped episode metadata and leaves unrelated media untouched',async()=>{const series=originalLibrary()[0]!;series.seasons![0].episodes![1].name='Episode Two';series.credits={cast:[],crew:[]};await updateOriginal(series);expect(originalLibrary()[0].seasons![0].episodes![1].name).toBe('Episode Two');expect(fixture.catalog.items.find((item:VideoItem)=>item.id==='other').metadataSource).toBeUndefined();expect(fixture.catalog.items[0].metadataSource).toBe('manual')})
it('starts a native loop from the explicitly selected original version',async()=>{await menuOpenFile({file_id:'ep2'} as IAliGetFileModel,'',{playlistLoop:true,customPlaylist:[{file_id:'ep1'},{file_id:'ep2'}] as any});expect(fixture.catalog.playMany).toHaveBeenCalledWith([fixture.catalog.items[2],fixture.catalog.items[0]],'loop')})
it('downloads through the owning account rather than the original renderer identity',async()=>{await downloadFile('ep1');expect(fixture.native).toHaveBeenCalledWith('source_download',{accountId:'owner',fileId:'remote-ep1',name:'ep1.mkv'})})
it('saves original custom-series membership into the native catalog',async()=>{await saveCustomSeries([{id:'group',title:'Saga',members:[{id:'ep2',title:'Episode Two'}]}]);expect(fixture.catalog.data.series).toEqual({Saga:['ep2']});expect(loadCustomSeries()[0].members.map(item=>item.id)).toEqual(['ep2'])})

it('keeps custom-series Home and Favorites identities when the original picker renames a series',async()=>{fixture.catalog.data.series={Saga:['ep2']};const placement=usePlacement();await placement.change('custom-series/Saga','favorite','My series');await saveCustomSeries([{id:'Saga',title:'Renamed',members:[{id:'ep2',title:'Episode Two'}]}]);expect(fixture.catalog.data.series).toEqual({Renamed:['ep2']});expect(placement.state('custom-series/Renamed').favorite).toBe(true);expect(placement.state('custom-series/Saga').placed).toBe(false)})

it('stops a music download batch when a save picker is canceled', async () => {
 const files = ['first', 'second', 'third'].map(id => ({ user_id: 'owner', file_id: id, name: id + '.mp3' }))
 fixture.native.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
 await expect(DownDAL.aAddDownload(files, '', false)).resolves.toBe(false)
 expect(fixture.native.mock.calls).toEqual(files.slice(0, 2).map(file => [
  'source_download', { accountId: file.user_id, fileId: file.file_id, name: file.name },
 ]))
})

it('marks a whole series and its alternate versions in one catalog transaction', async () => {
 const series = originalLibrary().find(item => item.type === 'tv')!
 setMediaWatched(series, true, useMediaLibraryStore())
 await flushPromises()
 expect(fixture.catalog.update).toHaveBeenCalledOnce()
 expect(fixture.catalog.items.map((item: VideoItem) => [item.watched, item.progress]))
  .toEqual([[true, 100], [true, 100], [true, 100], [undefined, undefined]])
})

it('includes a series in continue watching when an eligible alternate has progress', () => {
 const rows: VideoItem[] = fixture.catalog.items
 rows[0]!.continueHidden = true
 rows[0]!.progress = 50
 const media = useMediaLibraryStore()
 expect(media.continueWatching).toEqual([])
 rows[1]!.continueAdded = true
 expect(media.continueWatching.map(item => item.id)).toEqual(['ep1'])
 rows[1]!.continueAdded = false
 rows[2]!.progress = 25
 expect(media.continueWatching.map(item => item.id)).toEqual(['ep1'])
})
