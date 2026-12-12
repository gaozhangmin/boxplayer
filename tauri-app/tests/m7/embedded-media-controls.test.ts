import {toast} from 'vue-sonner'
vi.mock('vue-sonner',()=>({toast:{error:vi.fn(),dismiss:vi.fn()}}))
import {mount,flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import {expect,it,vi} from 'vitest'
import {watch} from 'vue'
const handoff=vi.hoisted(()=>{const track={user_id:'local',drive_id:'local',file_id:'fixture.wav',local_url:'mediafile://localhost/fixture.wav',file_name:'fixture.wav',parent_file_id:''};return {checkpoint:{track,playlist:[track],resume:{position:37,playing:false,volume:.6,mode:'loop-list',speed:1.25}},suspend:vi.fn(async()=>{})}})
vi.mock('@tauri-apps/api/event',()=>({listen:vi.fn(async()=>()=>{})}))
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({label:'main'})}))
vi.mock('@/components/WindowBar.vue',()=>({default:{template:'<header><slot/></header>'}}))
vi.mock('@/components/AppFrame.vue',()=>({default:{template:'<main><slot/></main>'}}))
vi.mock('@/platform/native',()=>({nativeCall:vi.fn(async()=>null)}))
vi.mock('@/features/media/windowBridge',()=>({installMediaWindowBridge:vi.fn(async()=>{})}))
vi.mock('@/stores/fileSources',()=>({useFileSourcesStore:()=>({refresh:vi.fn(async()=>{})})}))
vi.mock('@/features/media/electron/layout/PageMusic.vue',()=>({default:{name:'OriginalMusic',props:['active','embedded','fullPage'],emits:['state-change'],setup(_props:any,{expose,emit}:any){const app=useAppStore(),music=useMusicPlayer();watch(()=>app.pageMusic,track=>emit('state-change',{...music.state,hasTrack:!!track,isLoading:false}),{immediate:true});expose({snapshotPlayback:()=>handoff.checkpoint,suspendPlayback:handoff.suspend})},template:'<div class="original-player"><slot name="window-control"/></div>'}}))
vi.mock('@/features/media/electron/layout/PageMusicLibrary.vue',()=>({default:{template:'<div class="music-library-fixture"/>'}}))
vi.mock('@/features/media/electron/layout/PageBookLibrary.vue',()=>({default:{template:'<div/>'}}))
vi.mock('@/features/media/electron/layout/PageBookReader.vue',()=>({default:{template:'<div/>'}}))
vi.mock('@/features/media/electron/layout/PageDocx.vue',()=>({default:{template:'<div/>'}}))
vi.mock('@/features/media/electron/layout/PageSheet.vue',()=>({default:{template:'<div/>'}}))
vi.mock('@/features/media/electron/layout/PageImage.vue',()=>({default:{template:'<div/>'}}))
vi.mock('@/features/media/electron/layout/PageCode.vue',()=>({default:{template:'<div class="code-preview"/>'}}))
vi.mock('@/features/media/electron/lyric/PageLyric.vue',()=>({default:{template:'<div/>'}}))
import {nativeCall} from '@/platform/native'
import {useAppStore} from '@/features/media/electron/store'
import Workspace from '@/features/media/MediaWorkspace.vue'
import useMusicPlayer from '@/features/media/electron/store/musicplayerstore'
it('connects original player state to library transport and routes OS play/pause without reversing an already matching state',async()=>{
 setActivePinia(createPinia());const music=useMusicPlayer()
 const wrapper=mount(Workspace,{props:{embedded:true,kind:'music',payload:{view:'music',track:{user_id:'local',drive_id:'local',file_id:'sample.wav',local_url:'mediafile://localhost/sample.wav',file_name:'sample.wav'}}}})
 try{await flushPromises();const player=wrapper.getComponent({name:'OriginalMusic'})
 player.vm.$emit('state-change',{...music.state,hasTrack:true,isPlaying:true,currentTime:7,duration:20});await flushPromises();expect(music.state).toMatchObject({isPlaying:true,currentTime:7,duration:20})
 const loadSeq=music.loadSeq
 expect(wrapper.find('header').exists()).toBe(false)
 await wrapper.setProps({payload:{view:'musicLibrary'}});await flushPromises()
 expect(wrapper.get('.music-library-fixture').isVisible()).toBe(true)
 expect(music.panelVisible).toBe(false);expect(player.props('active')).toBe(false)
 music.togglePanel();await flushPromises();expect(wrapper.getComponent({name:'OriginalMusic'}).props('active')).toBe(true)
 expect(music.loadSeq).toBe(loadSeq);expect(music.state.currentTime).toBe(7)
 window.dispatchEvent(new CustomEvent('boxplayer:media-key',{detail:'play'}));expect(music.commandSeq).toBe(0)
 window.dispatchEvent(new CustomEvent('boxplayer:media-key',{detail:'pause'}));expect(music.command).toBe('toggle');expect(music.commandSeq).toBe(1)
 player.vm.$emit('state-change',{...music.state,isPlaying:false});await flushPromises();window.dispatchEvent(new CustomEvent('boxplayer:media-key',{detail:'pause'}));expect(music.commandSeq).toBe(1)
 window.dispatchEvent(new CustomEvent('boxplayer:media-key',{detail:'next'}));expect(music.command).toBe('next');expect(music.commandSeq).toBe(2)
 }finally{wrapper.unmount()}
 window.dispatchEvent(new CustomEvent('boxplayer:media-key',{detail:'next'}));expect(music.commandSeq).toBe(2)
})

it('shows missing converter diagnostics without replacing a preview with a stale Office result',async()=>{
 setActivePinia(createPinia());const app=useAppStore();app.pageEpub=undefined
 const file={sourceId:'local',fileId:'sample.pptx',name:'sample.pptx'}
 vi.mocked(nativeCall).mockImplementation(async(command:string)=>{if(command==='office_convert')throw {code:'OFFICE_TOOL_MISSING',message:'Office 转 PDF 需要本机 LibreOffice，请安装后重试'};return 'media-test://code' as any})
 const wrapper=mount(Workspace,{props:{kind:'preview',payload:{view:'office',file}}})
 try{await flushPromises();expect(wrapper.get('header').text()).toContain('网页预览');expect(wrapper.get('.media-load-failure [role=alert]').text()).toContain('LibreOffice');expect(wrapper.get('.media-load-failure button').text()).toBe('重试');expect(toast.error).not.toHaveBeenCalled();expect(app.pageEpub).toBeUndefined()
 let finish!:(url:string)=>void
 vi.mocked(nativeCall).mockImplementation(async(command:string)=>command==='office_convert'?await new Promise<string>(resolve=>{finish=resolve}):'media-test://code' as any)
 await wrapper.get('.media-load-failure button').trigger('click');await flushPromises()
 await wrapper.setProps({payload:{view:'code',file:{sourceId:'local',fileId:'sample.json',name:'sample.json'}}});await flushPromises();expect(wrapper.find('.code-preview').exists()).toBe(true)
 finish('media-test://old-office-result');await flushPromises();expect(app.pageEpub).toBeUndefined();expect(wrapper.find('.code-preview').exists()).toBe(true)
 }finally{wrapper.unmount()}
})

it('hands the paused queue and position to an independent window only after stopping the embedded owner',async()=>{
 setActivePinia(createPinia());vi.mocked(nativeCall).mockResolvedValue(null);handoff.suspend.mockClear()
 const view=mount(Workspace,{props:{embedded:true,kind:'music',payload:{view:'music',track:handoff.checkpoint.track}}})
 try{await flushPromises();const button=view.get('button[aria-label="独立窗口"]');expect(button).toBeTruthy();await button.trigger('click');await flushPromises()
 expect(handoff.suspend).toHaveBeenCalledOnce()
 expect(nativeCall).toHaveBeenCalledWith('media_window_open',{kind:'music',payload:{view:'music',...handoff.checkpoint,windowMode:'detached',musicDetached:false}})
 expect(view.find('.original-player').exists()).toBe(false);expect(useMusicPlayer().state.hasTrack).toBe(false)
 expect(view.find('.detached-recall').text()).toBe('返回主窗口')
 }finally{view.unmount()}
})
it('rolls back the same queue, position and pause state if opening the independent window fails',async()=>{
 setActivePinia(createPinia());vi.mocked(nativeCall).mockImplementation(async(command:string)=>{if(command==='media_window_open')throw Error('Window failed');return null as any})
 const view=mount(Workspace,{props:{embedded:true,kind:'music',payload:{view:'music',track:handoff.checkpoint.track}}})
 try{await flushPromises();await view.get('button[aria-label="独立窗口"]').trigger('click');await flushPromises()
 expect(view.find('.original-player').exists()).toBe(true);expect(toast.error).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({description:'Window failed',position:'bottom-right'}))
 expect(useMusicPlayer().pendingLoad).toMatchObject({...handoff.checkpoint.track,resume:handoff.checkpoint.resume})
 useMusicPlayer().loadMusic({...handoff.checkpoint.track,playlist:handoff.checkpoint.playlist} as any);await flushPromises()
 expect(view.find('[role=alert]').exists()).toBe(false)
 }finally{view.unmount()}
})
it('returns an independent player to the main window using its current checkpoint',async()=>{
 setActivePinia(createPinia());vi.mocked(nativeCall).mockResolvedValue(null)
 const view=mount(Workspace,{props:{kind:'music',payload:{view:'music',track:handoff.checkpoint.track}}})
 try{await flushPromises();expect(view.find('.music-library-fixture').exists()).toBe(false);expect(view.findAll('header button').some(b=>b.text()==='返回音乐库')).toBe(false);useMusicPlayer().hidePanel();await flushPromises();expect(view.get('.original-player').isVisible()).toBe(true);await view.get('button[aria-label="返回主窗口"]').trigger('click');await flushPromises()
 expect(nativeCall).toHaveBeenCalledWith('media_window_open',{kind:'music',payload:{view:'music',...handoff.checkpoint,windowMode:'embedded',musicDetached:false}})
 expect(view.find('.original-player').exists()).toBe(false)
 }finally{view.unmount()}
})

it('keeps the accepted route and panel flag synchronized when docking after a library view',async()=>{
 setActivePinia(createPinia());vi.mocked(nativeCall).mockResolvedValue(null)
 const view=mount(Workspace,{props:{embedded:true,kind:'music',payload:{view:'musicLibrary'}}})
 try{await flushPromises();expect(useMusicPlayer().panelVisible).toBe(false)
 await view.setProps({payload:{view:'music',track:handoff.checkpoint.track,resume:handoff.checkpoint.resume,windowMode:'embedded',musicDetached:false}});await flushPromises()
 expect(useMusicPlayer().panelVisible).toBe(true);expect(view.get('.original-player').isVisible()).toBe(true)
 expect(view.find('button[aria-label="独立窗口"]').exists()).toBe(true)
 await view.setProps({payload:{view:'musicLibrary',musicDetached:false}});await flushPromises()
 expect(view.get('.original-player').isVisible()).toBe(true);expect(useMusicPlayer().panelVisible).toBe(true)
 await view.setProps({payload:{view:'musicLibrary'}});await flushPromises()
 expect(view.get('.music-library-fixture').isVisible()).toBe(true)
 expect(view.getComponent({name:'OriginalMusic'}).props('active')).toBe(false)
 expect(view.get('.original-player').attributes('style')).toContain('display: none')
 }finally{view.unmount()}
})

it('disables music window transfer when empty or loading, then enables it for an accepted track',async()=>{
 setActivePinia(createPinia());vi.mocked(nativeCall).mockResolvedValue(null)
 const wrapper=mount(Workspace,{props:{embedded:true,kind:'music',payload:{view:'musicLibrary'}}})
 try{
  await flushPromises();const music=useMusicPlayer();music.showPanel();await flushPromises()
  expect(wrapper.get('[aria-label="独立窗口"]').attributes('disabled')).toBeDefined()
  await wrapper.setProps({payload:{view:'music',track:handoff.checkpoint.track}});await flushPromises()
  expect(wrapper.get('[aria-label="独立窗口"]').attributes('disabled')).toBeUndefined()
  music.updateState({...music.state,isLoading:true});await flushPromises()
  expect(wrapper.get('[aria-label="独立窗口"]').attributes('disabled')).toBeDefined()
 }finally{wrapper.unmount()}
})
