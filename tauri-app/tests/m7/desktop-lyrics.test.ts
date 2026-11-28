import {mount,flushPromises} from '@vue/test-utils'
import {expect,it,vi} from 'vitest'
import PageLyric from '@/features/media/electron/lyric/PageLyric.vue'
it('renders player text and rich styling through the original floating lyric IPC surface',async()=>{
 const listeners=new Map<string,Function>();const close=vi.fn();window.WebCloseLyric=close
 window.Electron={ipcRenderer:{on:(name:string,callback:Function)=>listeners.set(name,callback),send:vi.fn(),removeAllListeners:(name:string)=>listeners.delete(name)}} as any
 const view=mount(PageLyric)
 await view.get('.lyric-window').trigger('mouseenter')
 listeners.get('lyricData')!(null,{lines:[{time:0,text:'Synthetic lyric'},{time:1,text:'Next'}],activeIndex:0,isPlaying:true,title:'M7'})
 listeners.get('lyricConfig')!(null,{fontSize:40,fontWeight:500,fontFamily:'serif',primaryColor:'#44ff77',secondaryColor:'#aaaaaa',letterSpacing:2,y:.7,opacity:.8,isLocked:false})
 await flushPromises();expect(view.text()).toContain('Synthetic lyric');expect(view.find('.lyric-line.active').text()).toBe('Synthetic lyric')
 const style=view.find('.lyric-window').attributes('style');expect(style).toContain('--lyric-primary: #44ff77');expect(style).toContain('--lyric-font-family: serif');expect(style).toContain('--lyric-font-size: 40px')
 await view.find('button[title="关闭"]').trigger('click');expect(close).toHaveBeenCalledOnce()
 view.unmount();expect(listeners.size).toBe(0)
})

it('updates flowing desktop lyrics from the owner and preserves a local mode choice across routine playback updates',async()=>{
 const listeners=new Map<string,Function>()
 window.Electron={ipcRenderer:{on:(name:string,callback:Function)=>listeners.set(name,callback),send:vi.fn(),removeAllListeners:(name:string)=>listeners.delete(name)}} as any
 const view=mount(PageLyric,{global:{stubs:{MusicFlowingLyrics:{name:'MusicFlowingLyrics',props:{text:String,playing:Boolean,colors:Object,fontSize:Number,transparent:Boolean},emits:['standard'],template:'<div class="flowing-test">{{text}}</div>'}}}})
 try{
 await view.get('.lyric-window').trigger('mouseenter')
 const send=(name:string,data:any)=>listeners.get(name)!(null,data)
 const config={presentation:'flowing',flowingColors:{text:'#123456',light:'#ABCDEF',background:'#010203'},isLocked:false,fontSize:40}
 send('lyricConfig',config)
 send('lyricData',{lines:[{time:0,text:'First verse'},{time:5,text:'Second verse'}],activeIndex:0,isPlaying:true})
 await flushPromises();let flowing=view.getComponent({name:'MusicFlowingLyrics'})
 expect(flowing.props()).toMatchObject({text:'First verse',playing:true,colors:{text:'#123456',light:'#ABCDEF',background:'#010203'}})
 await view.get('button[title="增大字体"]').trigger('click');expect(flowing.props('fontSize')).toBe(42)
 await view.get('button[title="颜色调节"]').trigger('click')
 await view.get('input[aria-label="流光文字颜色"]').setValue('#ff0000')
 await view.get('input[aria-label="流光光效颜色"]').setValue('#00ff00')
 expect(view.find('input[aria-label="流光背景颜色"]').exists()).toBe(false)
 send('lyricConfig',config);await flushPromises()
 expect(flowing.props()).toMatchObject({fontSize:42,colors:{text:'#ff0000',light:'#00ff00',background:'#010203'}})
 send('lyricConfig',{...config,fontSize:44,flowingColors:{...config.flowingColors,text:'#654321'}});await flushPromises()
 expect(flowing.props()).toMatchObject({fontSize:44,colors:{text:'#654321'},transparent:false})
 await view.get('button[title="收起调色"]').trigger('click');await view.get('.lyric-window').trigger('mouseleave')
 expect(view.find('.lyric-controls').exists()).toBe(false);expect(flowing.props('transparent')).toBe(true);expect(view.get('.lyric-window').attributes('style')).toContain('background-color: transparent')
 await view.get('.lyric-window').trigger('mouseenter');expect(view.find('.lyric-controls').exists()).toBe(true)
 send('lyricData',{lines:[{time:0,text:'First verse'},{time:5,text:'Second verse'}],activeIndex:1,isPlaying:false})
 await flushPromises();expect(flowing.props()).toMatchObject({text:'Second verse',playing:false})
 flowing.vm.$emit('standard');await flushPromises();expect(view.find('.flowing-test').exists()).toBe(false)
 send('lyricConfig',{presentation:'flowing',flowingColors:{text:'#123456',light:'#ABCDEF',background:'#010203'}})
 await flushPromises();expect(view.find('.flowing-test').exists()).toBe(false)
 send('lyricConfig',{presentation:'standard'});send('lyricConfig',{presentation:'flowing'})
 await flushPromises();expect(view.getComponent({name:'MusicFlowingLyrics'}).props('text')).toBe('Second verse')
 }finally{view.unmount()}
 expect(listeners.size).toBe(0)
})
