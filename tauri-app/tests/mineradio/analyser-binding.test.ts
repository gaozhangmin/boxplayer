import {afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import {OriginalRealtimeBeatEngine} from '@/features/music/mineradio/OriginalRealtimeBeatEngine'
import Stage from '@/features/media/electron/layout/music/MusicImmersiveStage.vue'
import {getPlayingAudioAnalyser} from '@/features/media/electron/module/audioplayer'
vi.mock('@/features/media/electron/module/audioplayer',()=>({getPlayingAudioAnalyser:vi.fn()}))
const rendered=vi.hoisted(()=>({scene:null as any}))
vi.mock('three',async()=>{const actual=await vi.importActual<typeof import('three')>('three');return {...actual,WebGLRenderer:class{setClearAlpha(){}setPixelRatio(){}setSize(){}render(scene:any){rendered.scene=scene}dispose(){}}}})
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();rendered.scene=null})
it('refreshes the actual stage frequency buffer after the playing audio graph changes',async()=>{
 const gradient={addColorStop(){}}
 const context=new Proxy({measureText:(s:string)=>({width:s.length*12}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
 const frames:FrameRequestCallback[]=[]
 vi.stubGlobal('requestAnimationFrame',vi.fn((callback:FrameRequestCallback)=>{frames.push(callback);return frames.length}))
 vi.stubGlobal('cancelAnimationFrame',vi.fn());vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})
 const node=(size:number)=>({frequencyBinCount:size,getByteFrequencyData:vi.fn((buffer:Uint8Array)=>buffer.fill(50))})
 const first=node(128),second=node(256)
 vi.mocked(getPlayingAudioAnalyser).mockReturnValue(first as any)
 const wrapper=mount(Stage,{props:{active:true,coverUrl:'fixture-cover',title:'sample',artist:'',playing:true,showLyrics:false,hasLyrics:false,metaLoad:false,lyricLines:[],activeLine:-1,currentTime:0,lyricDebugText:'',lyricDebugTitle:''}})
 const frame=()=>{const callback=frames.shift();expect(callback).toBeDefined();callback!(16)}
 try{
  frame();expect(first.getByteFrequencyData).toHaveBeenCalledOnce();expect(first.getByteFrequencyData.mock.calls[0][0]).toHaveLength(128)
  expect(wrapper.emitted('stage-frame')?.[0]?.[0]).toBe(wrapper.get('canvas.music-stage-canvas').element)
  vi.mocked(getPlayingAudioAnalyser).mockReturnValue(second as any);frame()
  expect(first.getByteFrequencyData).toHaveBeenCalledOnce();expect(second.getByteFrequencyData).toHaveBeenCalledOnce()
  expect(second.getByteFrequencyData.mock.calls[0][0]).toHaveLength(256)
  vi.mocked(getPlayingAudioAnalyser).mockReturnValue(null);frame()
  expect(second.getByteFrequencyData).toHaveBeenCalledOnce()
  await wrapper.setProps({playing:false});frame();expect(second.getByteFrequencyData).toHaveBeenCalledOnce()
  await wrapper.setProps({active:false});expect(wrapper.emitted('stage-frame')?.at(-1)).toEqual([null])
 }finally{wrapper.unmount()}
})
it('feeds native decoded spectrum into the actual stage beat engine and stops sampling on pause',async()=>{
 const gradient={addColorStop(){}}
 const context=new Proxy({measureText:(s:string)=>({width:s.length*12}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
 const frames:FrameRequestCallback[]=[]
 vi.stubGlobal('requestAnimationFrame',vi.fn((callback:FrameRequestCallback)=>{frames.push(callback);return frames.length}))
 vi.stubGlobal('cancelAnimationFrame',vi.fn());vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})
 vi.mocked(getPlayingAudioAnalyser).mockReturnValue(null)
 const bins=Array(128).fill(0);bins[2]=180
 const now=vi.spyOn(performance,'now').mockReturnValue(1000)
 const fetch=vi.fn(async()=>({sessionId:'native-owned',sampleRate:44100,bins,rms:.125,position:.4}))
 window.WebMusicAudioSpectrum=fetch
 const update=vi.spyOn(OriginalRealtimeBeatEngine.prototype,'update')
 const visual=vi.spyOn(OriginalRealtimeBeatEngine.prototype,'visual')
 const w=mount(Stage,{props:{active:true,audioSessionId:'native-owned',coverUrl:'',title:'native',artist:'',playing:true,showLyrics:false,hasLyrics:false,metaLoad:false,lyricLines:[],activeLine:-1,currentTime:0,lyricDebugText:'',lyricDebugTitle:''}})
 const frame=()=>{const next=frames.shift();expect(next).toBeDefined();next!(16)}
 try{
  frame();await flushPromises();frame()
  expect(update).toHaveBeenCalledWith(expect.any(Uint8Array),expect.any(Number),true,expect.objectContaining({sampleRate:44100,fftSize:256,rms:.125,time:.4}))
  expect(update.mock.calls.at(-1)![1]).toBeGreaterThan(0)
  expect(update.mock.calls.at(-1)![1]).toBeLessThanOrEqual(50)
  expect(update.mock.calls.at(-1)![0][2]).toBe(180)
  expect(update.mock.results.at(-1)!.value.original).toBe(true)
  const projected=visual.mock.results.at(-1)!.value!
  expect(projected).not.toBeNull()
  let uniforms:any
  rendered.scene.traverse((object:any)=>{if(object.isPoints&&object.material.uniforms?.uVinylSpin)uniforms=object.material.uniforms})
  expect(uniforms.uBass.value).toBe(projected.bass)
  expect(uniforms.uMid.value).toBe(projected.mid)
  expect(uniforms.uTreble.value).toBe(projected.treble)
  expect(uniforms.uEnergy.value).toBe(projected.energy)
  expect(uniforms.uVinylSpin.value).toBe(projected.vinylSpin)
  // While the next native request is pending, a >200ms frame is already invalid.
  now.mockReturnValue(1300);frame()
  expect(update.mock.calls.at(-1)![2]).toBe(false)
  expect(update.mock.results.at(-1)!.value).toMatchObject({bass:0,body:0,snap:0,justHit:false,pulse:0})
  await flushPromises();frame()
  expect(update.mock.calls.at(-1)![2]).toBe(true)
  await w.setProps({playing:false});const count=fetch.mock.calls.length;frame();await flushPromises();expect(fetch).toHaveBeenCalledTimes(count)
  expect(update.mock.calls.at(-1)![2]).toBe(false)
  const paused=update.mock.results.at(-1)!.value
  expect(paused).toMatchObject({bass:0,body:0,snap:0,justHit:false,pulse:0})
 }finally{w.unmount();delete window.WebMusicAudioSpectrum}
})
