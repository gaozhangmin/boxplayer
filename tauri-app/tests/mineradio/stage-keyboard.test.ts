import {afterEach,expect,it,vi} from 'vitest'
import {mount} from '@vue/test-utils'
import Stage from '@/features/media/electron/layout/music/MusicImmersiveStage.vue'
import {ShelfManager} from '@/features/media/electron/utils/radio/ShelfManager'
import {DEFAULT_MUSIC_FX} from '@/features/media/electron/utils/radio/FxConfig'
vi.mock('three',async()=>{const actual=await vi.importActual<typeof import('three')>('three');return {...actual,WebGLRenderer:class{constructor(){throw Error('GPU unavailable in keyboard regression')}}}})
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
it('keeps window-capture shelf navigation out of console controls and modal dialogs',async()=>{
 const gradient={addColorStop(){}}
 const context=new Proxy({measureText:(s:string)=>({width:s.length*12}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
 vi.stubGlobal('requestAnimationFrame',vi.fn(()=>1));vi.stubGlobal('cancelAnimationFrame',vi.fn())
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})
 const next=vi.spyOn(ShelfManager.prototype,'next').mockImplementation(()=>{}),prev=vi.spyOn(ShelfManager.prototype,'prev').mockImplementation(()=>{})
 const wrapper=mount(Stage,{attachTo:document.body,props:{active:true,coverUrl:'',title:'sample',artist:'',playing:false,showLyrics:false,hasLyrics:false,metaLoad:false,lyricLines:[],activeLine:-1,currentTime:0,lyricDebugText:'',lyricDebugTitle:'',visualFx:{...DEFAULT_MUSIC_FX,shelfMode:'side'}}})
 const send=(target:EventTarget,code='PageDown')=>{const event=new KeyboardEvent('keydown',{code,key:code,bubbles:true,cancelable:true});target.dispatchEvent(event);return event}
 const console=document.createElement('aside');console.className='mineradio-visual-console';console.innerHTML='<button><span>setting</span></button><input type="range"/>'
 document.body.append(console)
 const modal=document.createElement('div');modal.setAttribute('role','dialog');modal.innerHTML='<p>details</p>'
 try{
  expect(send(document.body).defaultPrevented).toBe(true);expect(next).toHaveBeenCalledOnce()
  expect(send(console.querySelector('span')!).defaultPrevented).toBe(false)
  expect(send(console.querySelector('input')!).defaultPrevented).toBe(false)
  document.body.append(modal)
  expect(send(modal.querySelector('p')!).defaultPrevented).toBe(false)
  expect(send(document.body,'PageUp').defaultPrevented).toBe(false)
  expect(next).toHaveBeenCalledOnce();expect(prev).not.toHaveBeenCalled()
  modal.remove();console.remove()
  expect(send(document.body,'PageUp').defaultPrevented).toBe(true);expect(prev).toHaveBeenCalledOnce()
  await wrapper.setProps({active:false});send(document.body);expect(next).toHaveBeenCalledOnce()
 }finally{modal.remove();console.remove();wrapper.unmount()}
})
it('renders the clean interface through visible DOM cover and lyrics without requiring a WebGL renderer',async()=>{
 const gradient={addColorStop(){}}
 const context=new Proxy({measureText:(s:string)=>({width:s.length*12}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
 vi.stubGlobal('requestAnimationFrame',vi.fn(()=>1));vi.stubGlobal('cancelAnimationFrame',vi.fn())
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})
 const wrapper=mount(Stage,{props:{active:true,coverUrl:'',title:'Clean song',artist:'Artist',playing:false,showLyrics:false,hasLyrics:true,metaLoad:false,lyricLines:[{time:0,text:'Clean lyric'}],activeLine:0,currentTime:0,lyricDebugText:'',lyricDebugTitle:'',visualFx:{...DEFAULT_MUSIC_FX,playerInterface:'fresh'}}})
 try{
  expect(wrapper.get('.music-cover-wrap').classes()).not.toContain('canvas-title-accessible')
  expect(wrapper.find('.music-clean-placeholder').exists()).toBe(true)
  expect(wrapper.get('.music-stage-title').text()).toBe('Clean song')
  expect((wrapper.vm as any).canInteract).toBe(false)
  await wrapper.setProps({showLyrics:true})
  expect(wrapper.get('.music-lyric-stage').classes()).toContain('webgl-unavailable')
  expect(wrapper.get('.music-lyric-line').text()).toBe('Clean lyric')
  await wrapper.setProps({showLyrics:false,coverUrl:'https://cover.invalid/owned.jpg'})
  expect(wrapper.get('.music-clean-cover').attributes('src')).toBe('https://cover.invalid/owned.jpg')
 }finally{wrapper.unmount()}
})
