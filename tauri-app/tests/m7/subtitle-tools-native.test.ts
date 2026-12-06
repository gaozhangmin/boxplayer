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
 const view=mount(Tools,{props:{sessionId:'session',title:'Fixture',timelineRevision:1}})
 try{
  await view.get('form').trigger('submit');await flushPromises();expect(view.text()).toContain('Fixture subtitle')
  const search = vi.mocked(nativeCall).mock.calls.find(([command]) => command === 'media_fetch')
  expect(new URL(String(search?.[1]?.url)).searchParams.get('languages')).toBe('zh-cn,zh-tw,ze')
  await view.get('li button').trigger('click');await flushPromises()
  expect(nativeCall).toHaveBeenCalledWith('player_download_subtitle',{sessionId:'session',timelineRevision:1,url:'https://fixture.example/sub.srt',name:'fixture.srt'})
  expect(view.emitted('close')).toHaveLength(1);expect(fetch).not.toHaveBeenCalled()
 }finally{view.unmount()}
})
it.each(['link lookup', 'native download'])('discards the old subtitle operation during %s after a same-item stream change', async phase => {
  const view = mount(Tools, { props: { sessionId: 'session', title: 'Fixture', timelineRevision: 1 } })
  try {
    await view.get('form').trigger('submit')
    await flushPromises()
    const original = vi.mocked(nativeCall).getMockImplementation()!
    let finish!: (response: unknown) => void
    vi.mocked(nativeCall).mockImplementation((command, args) => {
      if (phase === 'link lookup' || command === 'player_download_subtitle') {
        return new Promise(resolve => { finish = resolve })
      }
      return original(command, args)
    })
    await view.get('li button').trigger('click')
    await flushPromises()
    await view.setProps({ timelineRevision: 2 })
    expect(view.get('li button').attributes('disabled')).toBeUndefined()
    finish(phase === 'native download' ? undefined : {
      status: 200, headers: {}, body: btoa(JSON.stringify({ link: 'https://fixture.example/old.srt', file_name: 'old.srt' })),
    })
    await flushPromises()
    const downloads = vi.mocked(nativeCall).mock.calls.filter(([command]) => command === 'player_download_subtitle')
    expect(downloads).toHaveLength(phase === 'link lookup' ? 0 : 1)
    if (phase === 'native download') expect(downloads[0][1]).toMatchObject({ timelineRevision: 1 })
    expect(view.emitted('close')).toBeUndefined()

    vi.mocked(nativeCall).mockImplementation(original)
    await view.get('li button').trigger('click')
    await flushPromises()
    expect(nativeCall).toHaveBeenLastCalledWith('player_download_subtitle', {
      sessionId: 'session', timelineRevision: 2, url: 'https://fixture.example/sub.srt', name: 'fixture.srt',
    })
    expect(view.emitted('close')).toHaveLength(1)
  } finally {
    view.unmount()
  }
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
