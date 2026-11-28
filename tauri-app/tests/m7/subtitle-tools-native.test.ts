import {mount,flushPromises} from '@vue/test-utils'
import {beforeEach,afterEach,expect,it,vi} from 'vitest'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn(),asAppError:(e:any)=>({message:e.message||String(e)})}))
vi.mock('@/features/media/electron/secrets.generated',()=>({SUBTITLE_SEARCH_API_KEY:'fixture',SUBTITLE_DOWNLOAD_API_KEY:'fixture'}))
import {nativeCall} from '@/platform/native'
import Tools from '@/features/player/SubtitleTools.vue'
beforeEach(()=>{
 vi.clearAllMocks();vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn()})
 vi.stubGlobal('fetch',vi.fn(()=>{throw Error('WebView fetch must not be used')}))
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if(command==='player_download_subtitle')return undefined as any
  expect(command).toBe('media_fetch')
  const path=new URL(args.url).pathname
  const data=path.endsWith('/subtitles')?{data:[{id:'one',attributes:{release:'Fixture subtitle',files:[{file_id:7,file_name:'fixture.srt'}]}}]}:
   path.endsWith('/download')?{link:'https://fixture.example/sub.srt',file_name:'fixture.srt'}:
   path.endsWith('/anime')?{success:true,errorCode:0,animes:[{animeId:3,animeTitle:'Fixture anime'}]}:
   path.endsWith('/bangumi/3')?{success:true,errorCode:0,bangumi:{episodes:[{episodeId:4,episodeTitle:'Episode one'}]}}:
   {comments:[{p:'1,1,16777215',m:'Fixture comment'}]}
  return {status:200,headers:{'content-type':'application/json'},body:btoa(JSON.stringify(data))} as any
 })
})
afterEach(()=>vi.unstubAllGlobals())
it('routes real subtitle search and download builders through native transport then attaches to the current session',async()=>{
 const view=mount(Tools,{props:{sessionId:'session',title:'Fixture'}})
 try{
  await view.get('form').trigger('submit');await flushPromises();expect(view.text()).toContain('Fixture subtitle')
  const search = vi.mocked(nativeCall).mock.calls.find(([command]) => command === 'media_fetch')
  expect(new URL(String(search?.[1]?.url)).searchParams.get('languages')).toBe('zh-cn,zh-tw,ze')
  await view.get('li button').trigger('click');await flushPromises()
  expect(nativeCall).toHaveBeenCalledWith('player_download_subtitle',{sessionId:'session',url:'https://fixture.example/sub.srt',name:'fixture.srt'})
  expect(view.emitted('close')).toHaveLength(1);expect(fetch).not.toHaveBeenCalled()
 }finally{view.unmount()}
})
it('routes real anime, episode and comment builders through native transport and emits parsed comments',async()=>{
 const view=mount(Tools,{props:{sessionId:'session',title:'Fixture'}})
 try{
  await view.findAll('nav button')[1]!.trigger('click');await view.get('form').trigger('submit');await flushPromises()
  await view.get('li button').trigger('click');await flushPromises()
  const episode=view.findAll('li button').find(row=>row.text()==='Episode one')!;await episode.trigger('click');await flushPromises()
  expect(view.emitted('comments')?.[0]?.[0]).toEqual([{text:'Fixture comment',time:1,mode:0,color:'#ffffff'}]);expect(fetch).not.toHaveBeenCalled()
 }finally{view.unmount()}
})
