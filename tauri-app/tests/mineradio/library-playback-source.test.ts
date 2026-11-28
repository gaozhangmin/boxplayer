import {afterEach,expect,it,vi} from 'vitest'
import {shallowMount,flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import Library from '@/features/media/electron/layout/PageMusicLibrary.vue'
import useLibrary from '@/features/media/electron/store/musiclibrary'
import usePlayer from '@/features/media/electron/store/musicplayerstore'
import UserDAL from '@/features/media/electron/user/userdal'
import {useFileSourcesStore} from '@/stores/fileSources'
import {getMediaServerMusicTracks} from '@/features/media/electron/media-server/contentGateway'
import Browser from '@/features/media/electron/layout/music/MusicLibraryBrowser.vue'
import {setLocale,useLocale} from '@/features/media/electron/i18n'
vi.mock('@/features/media/electron/media-server/contentGateway',()=>({getMediaServerMusicTracks:vi.fn(async()=>[])}))
vi.mock('@/features/media/electron/utils/radio/WeatherService',()=>({fetchWeather:vi.fn(async()=>null),getWeatherRadioMood:()=>null}))
vi.mock('@/features/media/electron/utils/musicHeadMetadata',()=>({scheduleLocalTrackHeads:vi.fn()}))
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
const track={id:'owned',user_id:'account',drive_id:'drive',file_id:'owned',parent_file_id:'root',file_name:'Owned.flac',title:'Owned',artist:'Artist',ext:'flac',size:1,category:'audio',scanned_at:1} as any

it('labels registered folders and imported music as local, uses the actual remote account and never guesses Aliyun for an unknown drive',async()=>{
 const previousLocale=useLocale().value;setLocale('zh-CN')
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{},removeItem:()=>{}})
 const pinia=createPinia();setActivePinia(pinia)
 const library=useLibrary()
 vi.spyOn(library,'loadFromDB').mockResolvedValue(undefined)
 vi.spyOn(library,'loadAllTracks').mockResolvedValue(undefined)
 vi.spyOn(UserDAL,'GetUserListFromDB').mockResolvedValue([])
 const files=useFileSourcesStore()
 files.replaceSnapshot({localFolders:[{id:'registered-root',name:'My Music'}],drives:[],mediaServers:[],hasDirectURLs:false})
 files.accounts=[{id:'remote-drive',providerId:'googledrive',name:'My Drive'} as any]
 library.sources=[['root','registered-root','registered-root'],['import','local','local'],['remote','remote-drive','drive'],['unknown','unknown-account','unknown-drive']].map(([id,user_id,drive_id])=>({id,user_id,drive_id,name:id,path:'/',folder_id:'/',item_count:1})) as any
 const w=shallowMount(Library,{global:{plugins:[pinia],stubs:{MusicLibraryRail:false}}})
 try{
  await flushPromises();w.findComponent(Browser).vm.$emit('sources');await flushPromises()
  const labels=w.findAll('.aml-card-sub').map(row=>row.text())
  expect(labels).toHaveLength(4)
  expect(labels[0]).toContain('本地音乐 · My Music');expect(labels[1]).toContain('本地音乐')
  expect(labels[2]).toContain('My Drive');expect(labels[3]).toContain('未知网盘')
  expect(labels.join(' ')).not.toContain('阿里云盘')
  expect(w.get('.music-rail-brand small').text()).toBe('0 首音乐')
  setLocale('en-US');await flushPromises()
  expect(w.findAll('.aml-card-sub')[0].text()).toContain('Local music · My Music')
  expect(w.get('.music-rail-brand small').text()).toBe('0 tracks')
 }finally{w.unmount();setLocale(previousLocale)}
})

it('exposes server songs as keyboard buttons and preserves the chosen server identity after filtering',async()=>{
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{},removeItem:()=>{}})
 const pinia=createPinia();setActivePinia(pinia)
 const library=useLibrary();library.subTab='server'
 vi.spyOn(library,'loadFromDB').mockResolvedValue(undefined)
 vi.spyOn(UserDAL,'GetUserListFromDB').mockResolvedValue([])
 useFileSourcesStore().accounts=[{id:'emby-test',providerId:'emby',name:'Local Emby',baseUrl:'http://127.0.0.1:8096'} as any]
 vi.mocked(getMediaServerMusicTracks).mockResolvedValueOnce([
  {id:'one',serverId:'emby-test',provider:'emby',serverName:'Local Emby',title:'First',sourceId:'source-one'},
  {id:'two',serverId:'emby-test',provider:'emby',serverName:'Local Emby',title:'Second',sourceId:'source-two'}
 ])
 const w=shallowMount(Library,{global:{plugins:[pinia]}})
 try{
  await flushPromises()
  w.findComponent(Browser).vm.$emit('servers');await flushPromises()
  expect(w.findAll('button.aml-server-track')).toHaveLength(2)
  await w.get('input').setValue('Second')
  expect(w.findAll('button.aml-server-track')).toHaveLength(1)
  await w.get('button.aml-server-track').trigger('click')
  expect(usePlayer().pendingLoad?.playlist).toMatchObject([{file_id:'two',media_server_id:'emby-test',media_server_item_id:'two',media_server_source_id:'source-two'}])
 }finally{w.unmount()}
})

it('retains source markers through the actual library conversion so a legacy play request cannot launder metadata into the queue',async()=>{
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{},removeItem:()=>{}})
 const pinia=createPinia();setActivePinia(pinia)
 vi.spyOn(useLibrary(),'loadFromDB').mockResolvedValue(undefined)
 vi.spyOn(UserDAL,'GetUserListFromDB').mockResolvedValue([])
 const w=shallowMount(Library,{global:{plugins:[pinia]}})
 await flushPromises()
 const player=usePlayer()
 const api=w.vm as unknown as {playFromList:(list:any[],target:any)=>void}
 try{
  api.playFromList([track],track)
  const pending=player.pendingLoad,sequence=player.loadSeq
  for(const marker of [{source:'wy'},{source:'qq'},{provider:'kg'},{type:'qq'},{tokenfrom:'netease'}]){
   const metadata={...track,id:'metadata',file_id:'metadata',...marker}
   expect(()=>api.playFromList([track,metadata],metadata)).toThrow()
   expect(player.pendingLoad).toEqual(pending);expect(player.loadSeq).toBe(sequence)
  }
  const described={...track,metadata_provider:'qq',tokenfrom:'aliyun',lyric_text:'owned lyrics'}
  api.playFromList([described],described)
  expect(player.pendingLoad?.playlist[0]).toMatchObject({metadata_provider:'qq',tokenfrom:'aliyun',lyric_text:'owned lyrics'})
 }finally{w.unmount()}
})
