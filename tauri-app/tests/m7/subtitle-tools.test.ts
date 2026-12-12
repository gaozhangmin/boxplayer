import {mount,flushPromises} from '@vue/test-utils'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn(),asAppError:(e:any)=>({message:e.message})}))
vi.mock('@/features/media/electron/utils/subtitleApi',()=>({searchSubtitles:vi.fn(),getSubtitleDownload:vi.fn()}))
vi.mock('@/features/media/electron/utils/danmakuApi',()=>({searchAnime:vi.fn(),getBangumiDetail:vi.fn(),loadDanmakuComments:vi.fn()}))
import {searchSubtitles,getSubtitleDownload} from '@/features/media/electron/utils/subtitleApi'
import {searchAnime,getBangumiDetail} from '@/features/media/electron/utils/danmakuApi'
import {nativeCall} from '@/platform/native'
import Tools from '@/features/player/SubtitleTools.vue'
beforeEach(()=>{vi.clearAllMocks();vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn()})})
afterEach(()=>vi.unstubAllGlobals())
it('switches tools during a slow search without leaving the new tab disabled',async()=>{
 let finish!:(value:any)=>void;vi.mocked(searchSubtitles).mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
 vi.mocked(searchAnime).mockResolvedValue([])
 const view=mount(Tools,{props:{sessionId:'one',title:'Fixture'}})
 try{await view.get('form').trigger('submit');expect(view.get('form button').attributes('disabled')).toBeDefined()
 await view.findAll('nav button')[1]!.trigger('click');expect(view.get('form button').attributes('disabled')).toBeUndefined()
 await view.get('form').trigger('submit');await flushPromises();expect(searchAnime).toHaveBeenCalledOnce()
 finish([{id:'stale',name:'Old subtitle'}]);await flushPromises();expect(view.text()).not.toContain('Old subtitle')
 }finally{view.unmount()}
})
it('does not show an old episode failure in a different playback session',async()=>{
 vi.mocked(searchAnime).mockResolvedValue([{animeId:1,animeTitle:'Fixture anime'}] as any)
 let fail!:(error:Error)=>void;vi.mocked(getBangumiDetail).mockImplementation(()=>new Promise((_resolve,reject)=>{fail=reject}))
 const view=mount(Tools,{props:{sessionId:'one',title:'Fixture'}})
 try{await view.findAll('nav button')[1]!.trigger('click');await view.get('form').trigger('submit');await flushPromises();await view.get('li button').trigger('click')
 await view.setProps({sessionId:'two',title:'Next fixture'});fail(Error('Old request failed'));await flushPromises();expect(view.find('[role="alert"]').exists()).toBe(false)
 }finally{view.unmount()}
})
it('never attaches a delayed subtitle download to a new playback session',async()=>{
 vi.mocked(searchSubtitles).mockResolvedValue([{id:'sub',fileId:1,name:'Fixture subtitle'}] as any)
 let finish!:(value:any)=>void;vi.mocked(getSubtitleDownload).mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
 const view=mount(Tools,{props:{sessionId:'one',title:'Fixture'}})
 try{await view.get('form').trigger('submit');await flushPromises();await view.get('li button').trigger('click')
 await view.setProps({sessionId:'two'});finish({link:'https://fixture.example/sub.srt',fileName:'sub.srt'});await flushPromises();expect(nativeCall).not.toHaveBeenCalled();expect(view.emitted('close')).toBeUndefined()
 }finally{view.unmount()}
})

it('does not leave a result from the previous title attachable after a new search fails',async()=>{
 vi.mocked(searchSubtitles).mockResolvedValueOnce([{id:'old',fileId:1,name:'旧片字幕',language:'zh',format:'srt'}] as any).mockRejectedValueOnce(new Error('离线测试'))
 const view=mount(Tools,{props:{sessionId:'ux',title:'旧片'}})
 try{await view.get('form').trigger('submit');await flushPromises();expect(view.findAll('li')).toHaveLength(1)
 await view.get('[aria-label="搜索名称"]').setValue('新片');await view.get('form').trigger('submit');await flushPromises()
 expect(view.get('[role=alert]').text()).toBe('离线测试');expect(view.findAll('li')).toHaveLength(0)
 }finally{view.unmount()}
})
