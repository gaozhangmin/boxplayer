import {expect,it} from 'vitest'
import {mount} from '@vue/test-utils'
import Console from '@/features/media/electron/layout/music/MusicBottomConsole.vue'
const props={title:'Owned song',artist:'Artist',album:'Album',coverUrl:'',ext:'flac',index:0,total:1,playing:false,loading:false,metaLoad:false,errMsg:'',showLyrics:false,showPanel:false,showFxPanel:false,isFav:false,muted:false,vol:.6,progressPercent:25,displayTime:'0:15',durationText:'1:00',mode:'loop-list' as const,modeLabel:'Loop',modeOn:true,lyricDebugText:'',lyricDebugTitle:''}
it('keeps original transport order and sends collection, queue, visual, immersion and fullscreen actions to the host',async()=>{
 const w=mount(Console,{props,global:{stubs:{SoundEffectBtn:true}}})
 expect(w.find('.control-cluster.actions .control-title').text()).toContain('Owned song')
 expect(w.find('.file-quality').text()).toBe('FLAC')
 expect(w.find('.control-cluster.transport #mini-queue-btn').exists()).toBe(true)
 expect(w.find('.control-cluster.modes .lyrics-word-icon').text()).toBe('词')
 expect(w.find('.quality-popover').exists()).toBe(false)
 await w.get('.control-cover').trigger('click');await w.get('.control-title').trigger('click');await w.get('.artist-detail-trigger').trigger('click')
 expect(w.emitted('detail')).toEqual([['album'],['song'],['artist']])
 await w.get('#mini-queue-btn').trigger('click');await w.get('.mineradio-fx-fab').trigger('click')
 await w.get('[aria-label="全沉浸式"]').trigger('click');await w.get('[aria-label="全屏"]').trigger('click')
 await w.get('[aria-label="控制条自动隐藏"]').trigger('click')
 for(const event of ['toggle-panel','toggle-fx','immersive','fullscreen','auto-hide'])expect(w.emitted(event)).toHaveLength(1)
 w.unmount()
})

it('opens an operable volume and fade popover without muting on click',async()=>{
 const w=mount(Console,{props,global:{stubs:{SoundEffectBtn:true}}})
 expect(w.find('[aria-label="音量"]').exists()).toBe(false)
 await w.get('[aria-label="音量 / 静音"]').trigger('click')
 expect(w.emitted('toggle-mute')).toBeUndefined()
 await w.get('[aria-label="音量"]').setValue('.25')
 await w.get('[aria-label="音乐淡入秒数"]').setValue('1.5')
 await w.get('[aria-label="音乐淡出秒数"]').setValue('2')
 expect(w.emitted('volume')?.at(-1)).toEqual([.25])
 expect(w.emitted('fade-in')?.at(-1)).toEqual([1500])
 expect(w.emitted('fade-out')?.at(-1)).toEqual([2000])
 await w.get('[aria-label="静音"]').trigger('click')
 expect(w.emitted('toggle-mute')).toHaveLength(1)
 await w.get('.volume-control').trigger('keydown',{key:'Escape'})
 expect(w.find('[aria-label="音量与淡入淡出"]').exists()).toBe(false)
 w.unmount()
})

it('offers an inline retry for playback failure without an alert overlay',async()=>{
 const w=mount(Console,{props:{...props,errMsg:'暂时无法播放这首音乐，请重试。'},global:{stubs:{SoundEffectBtn:true}}})
 const retry=w.get('.playback-retry')
 expect(retry.attributes('aria-label')).toBeTruthy()
 expect(w.get('.track-status').attributes('role')).toBe('status')
 await retry.trigger('click');expect(w.emitted('retry')).toEqual([[]])
 await w.setProps({errMsg:''});expect(w.find('.playback-retry').exists()).toBe(false)
 w.unmount()
})
