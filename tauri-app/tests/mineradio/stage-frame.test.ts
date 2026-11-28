import {SceneOrbit} from '@/features/music/mineradio/SceneOrbit'
import {OriginalRealtimeBeatEngine} from '@/features/music/mineradio/OriginalRealtimeBeatEngine'
import {NativeSpectrumReader} from '@/features/music/mineradio/NativeSpectrum'
import {afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import * as THREE from 'three'
import {StageLyrics} from '@/features/media/electron/utils/radio/StageLyrics'
import Stage from '@/features/media/electron/layout/music/MusicImmersiveStage.vue'
import {DEFAULT_MUSIC_FX} from '@/features/media/electron/utils/radio/FxConfig'

vi.mock('@/features/music/mineradio/personalVisuals',()=>({personalVisualsEnabled:true}))
const rendered=vi.hoisted(()=>({frames:[] as {scene:any;camera:any}[],fail:false,resizeFail:false}))
vi.mock('three',async()=>{
 const actual=await vi.importActual<typeof import('three')>('three')
 return {...actual,WebGLRenderer:class{
  initTexture(texture:THREE.Texture){texture.onUpdate?.(texture)}
  setClearAlpha(){}setPixelRatio(){}setSize(){if(rendered.resizeFail)throw Error('GPU resize failed')}dispose(){}
  render(scene:any,camera:any){if(rendered.fail)throw Error('GPU draw failed');scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);rendered.frames.push({scene,camera})}
 }}
})
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();rendered.frames=[];rendered.fail=false;rendered.resizeFail=false})
it('keeps complete stage frames running through standard presets and view changes',async()=>{
 vi.stubEnv('VITE_MINERADIO_VISUAL_AUDIT','1')
 const shown=vi.spyOn(StageLyrics.prototype,'show')
 const gradient={addColorStop(){}}
 const ctx=new Proxy({createImageData:(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)}),measureText:(s:string)=>({width:s.length*12}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
 vi.spyOn(Element.prototype,'getBoundingClientRect').mockReturnValue({x:0,y:0,left:0,top:0,right:1200,bottom:800,width:1200,height:800,toJSON(){}})
 let pending:FrameRequestCallback|null=null
 vi.stubGlobal('requestAnimationFrame',vi.fn((fn:FrameRequestCallback)=>{pending=fn;return 1}))
 vi.stubGlobal('cancelAnimationFrame',vi.fn(()=>{pending=null}))
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}})
 const wrapper=mount(Stage,{attachTo:document.body,props:{active:true,coverUrl:'',title:'Owned song',artist:'Artist',playing:false,showLyrics:false,hasLyrics:false,metaLoad:false,lyricLines:[],activeLine:-1,currentTime:0,lyricDebugText:'',lyricDebugTitle:'',visualFx:{...DEFAULT_MUSIC_FX,visualPreset:0,shelfMode:'off'}}})
 const frame=()=>{const cb=pending;pending=null;expect(cb).toBeTypeOf('function');cb!(performance.now())}
 try{
  await flushPromises();frame()
  expect(rendered.frames).toHaveLength(1)
  for(const preset of [7,0,1,2,3,4,5,9,10,11,12,0]){
   await wrapper.setProps({visualFx:{...DEFAULT_MUSIC_FX,visualPreset:preset,shelfMode:'off'}})
   await flushPromises();frame();await vi.dynamicImportSettled();await flushPromises();frame()
   const {scene,camera}=rendered.frames.at(-1)!
   expect(camera.position.toArray().every(Number.isFinite)).toBe(true)
   const titleMeshes:THREE.Mesh[]=[]
   scene.traverse((o:THREE.Object3D)=>{if(o instanceof THREE.Mesh&&o.material instanceof THREE.ShaderMaterial&&o.material.uniforms.uBaseColor)titleMeshes.push(o)})
   expect(titleMeshes).toHaveLength(1)
   expect(scene.getObjectByName('track-title-root').scale.x).toBe(preset===7?1:2.05)
   if(preset===7)expect(scene.getObjectByName('sonic-topography-root')).toBeDefined()
   else expect(scene.children.some((o:THREE.Object3D)=>o instanceof THREE.Points&&o.visible)).toBe(true)
  }
  expect(rendered.frames).toHaveLength(25)
  const sceneBefore=rendered.frames.at(-1)!.scene
  let titleBefore:THREE.Mesh|undefined
  sceneBefore.traverse((o:THREE.Object3D)=>{if(o instanceof THREE.Mesh&&o.material instanceof THREE.ShaderMaterial&&o.material.uniforms.uBaseColor)titleBefore=o})
  const mesh=titleBefore!
  const projectedWidth=()=>{
   const camera=rendered.frames.at(-1)!.camera
   const left=mesh.localToWorld(new THREE.Vector3(-3.05,0,0)).project(camera)
   const right=mesh.localToWorld(new THREE.Vector3(3.05,0,0)).project(camera)
   return Math.abs(right.x-left.x)
  }
  const originalWidth=projectedWidth()
  await wrapper.setProps({visualFx:{...DEFAULT_MUSIC_FX,visualPreset:0,shelfMode:'off',lyricSize:1.5}})
  frame()
  expect(projectedWidth()/originalWidth).toBeGreaterThan(1.45)
  // The original group scale also moves its local Z anchor, increasing perspective magnification.
  expect(Number.isFinite(projectedWidth())).toBe(true)
  expect(sceneBefore.getObjectByName('track-title-root').scale.x).toBeCloseTo(2.05*1.5)
  await wrapper.setProps({showLyrics:true,hasLyrics:true,lyricLines:[{time:0,text:'Owned lyric'}],activeLine:0})
  frame()
  let lyricMesh:THREE.Mesh|undefined
  rendered.frames.at(-1)!.scene.traverse((o:THREE.Object3D)=>{if(o!==mesh&&o instanceof THREE.Mesh&&o.material instanceof THREE.ShaderMaterial&&o.material.uniforms.uBaseColor)lyricMesh=o})
  expect(lyricMesh).toBeDefined()
  const lyricWidth=()=>{
   const camera=rendered.frames.at(-1)!.camera
   return Math.abs(lyricMesh!.localToWorld(new THREE.Vector3(3.05,0,0)).project(camera).x-lyricMesh!.localToWorld(new THREE.Vector3(-3.05,0,0)).project(camera).x)
  }
  const largeLyricWidth=lyricWidth()
  await wrapper.setProps({visualFx:{...DEFAULT_MUSIC_FX,visualPreset:0,shelfMode:'off',lyricSize:.75}})
  frame()
  expect(lyricWidth()/largeLyricWidth).toBeLessThan(.6)
  await wrapper.setProps({visualFx:{...DEFAULT_MUSIC_FX,visualPreset:0,shelfMode:'off',lyricGlowParticlesEnabled:true}})
  frame()
  const riverRoot=rendered.frames.at(-1)!.scene.getObjectByName('lyric-star-river-root')!
  const river=riverRoot.children[0] as THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>
  expect(river).toBeInstanceOf(THREE.Points)
  expect(river.geometry.drawRange.count).toBe(420)
  expect(river.material.uniforms.uOpacity.value).toBeGreaterThan(0)
  const activeLyricRoot=rendered.frames.at(-1)!.scene.getObjectByName('lyric-rows-root')!
  expect(activeLyricRoot).not.toBeNull()
  expect(riverRoot.position.toArray()).toEqual(activeLyricRoot.position.toArray())
  expect(riverRoot.scale.toArray()).toEqual(activeLyricRoot.scale.toArray())
  await wrapper.setProps({visualFx:{...DEFAULT_MUSIC_FX,visualPreset:0,shelfMode:'off',lyricGlowParticlesEnabled:true,lyricCameraLockEnabled:true}})
  for(let i=0;i<20;i++)frame()
  const lockedRoot=rendered.frames.at(-1)!.scene.getObjectByName('lyric-rows-root')!
  let currentCamera=rendered.frames.at(-1)!.camera as THREE.PerspectiveCamera
  expect(lockedRoot.position.clone().applyMatrix4(currentCamera.matrixWorldInverse).z).toBeCloseTo(-4.85*2.05)
  expect(lockedRoot.quaternion.angleTo(currentCamera.quaternion)).toBeLessThan(1e-7)
  const orbit=vi.spyOn(SceneOrbit.prototype,'apply').mockImplementation(camera=>{camera.position.set(5,3,17);camera.up.set(0,1,0);camera.lookAt(0,0,0)})
  for(let i=0;i<60;i++)frame()
  currentCamera=rendered.frames.at(-1)!.camera
  expect(lockedRoot.position.clone().applyMatrix4(currentCamera.matrixWorldInverse).z).toBeCloseTo(-4.85*2.05,5)
  expect(lockedRoot.quaternion.angleTo(currentCamera.quaternion)).toBeLessThan(1e-6)
  orbit.mockRestore();frame()
  const baselineX=rendered.frames.at(-1)!.camera.position.x
  await wrapper.setProps({queueFocus:true})
  frame()
  expect(rendered.frames.at(-1)!.camera.position.x).not.toBeCloseTo(baselineX,4)
  const engineUpdates=vi.spyOn(OriginalRealtimeBeatEngine.prototype,'update')
  let spectrumTime=0,nativeFrame=0
  vi.spyOn(NativeSpectrumReader.prototype,'read').mockImplementation(()=>({sampleRate:48000,fftSize:2048,bins:new Uint8Array(1024),rms:0,frameId:++nativeFrame,time:spectrumTime}))
  await wrapper.setProps({playing:true,showLyrics:false,queueFocus:false,currentTime:0,beatMap:{mode:'mr',bpm:120,peaks:1,peakTimes:[1],duration:4,updatedAt:1,kicks:[{time:1,strength:1,impact:1,primary:true,low:.9,body:.05,snap:.05}]}})
  frame()
  for(const time of [.1,.2,.3,.4,.5,.6,.7,.8,.9,.95,.99,1.02,1.05]){
   spectrumTime=time;await wrapper.setProps({currentTime:time});frame()
  }
  expect(rendered.frames.at(-1)!.camera.fov).toBeLessThan(45)
  const pulses:number[]=[]
  rendered.frames.at(-1)!.scene.traverse((o:THREE.Object3D)=>{if(o instanceof THREE.Points&&o.material instanceof THREE.ShaderMaterial&&o.material.uniforms.uBeat)pulses.push(o.material.uniforms.uBeat.value)})
  expect(engineUpdates.mock.results.at(-1)!.value).toMatchObject({original:true})
  expect(engineUpdates.mock.results.at(-1)!.value.pulse).toBeGreaterThan(.3)
  expect(Math.max(...pulses)).toBeGreaterThan(.3)
  const frequencyTitle=rendered.frames.at(-1)!.scene.getObjectByName('track-title-root')!
  const hiddenLockedLyrics=rendered.frames.at(-1)!.scene.getObjectByName('lyric-rows-root')!
  expect(frequencyTitle.visible).toBe(true)
  expect(frequencyTitle.position.distanceTo(hiddenLockedLyrics.position)).toBeGreaterThan(1)
  expect(river.visible).toBe(false)
  expect(river.material.uniforms.uOpacity.value).toBe(0)
  await wrapper.setProps({playing:false});frame()
  const pausedPulses:number[]=[]
  rendered.frames.at(-1)!.scene.traverse((o:THREE.Object3D)=>{if(o instanceof THREE.Points&&o.material instanceof THREE.ShaderMaterial&&o.material.uniforms.uBeat)pausedPulses.push(o.material.uniforms.uBeat.value)})
  expect(pausedPulses).not.toHaveLength(0)
  expect(pausedPulses.every(p=>p===0)).toBe(true)
  const particleBackdrop=()=>{const values:number[]=[];rendered.frames.at(-1)!.scene.traverse((o:THREE.Object3D)=>{if(o instanceof THREE.Points&&o.material instanceof THREE.ShaderMaterial&&o.material.uniforms.uBackdropAdapt)values.push(o.material.uniforms.uBackdropAdapt.value)});return values}
  await wrapper.setProps({visualFx:{...DEFAULT_MUSIC_FX,visualPreset:0,lyricBackgroundAdapt:.34,lyricBackdropAdapt:true,coverBackdropAdapt:false}});frame()
  expect(particleBackdrop().length).toBeGreaterThan(0);expect(particleBackdrop().every(value=>value===0)).toBe(true)
  await wrapper.setProps({visualFx:{...DEFAULT_MUSIC_FX,visualPreset:0,lyricBackgroundAdapt:.34,lyricBackdropAdapt:false,coverBackdropAdapt:true}});frame()
  expect(particleBackdrop().every(value=>value===.34)).toBe(true)
  await wrapper.setProps({showLyrics:true})
  await wrapper.setProps({visualFx:{...DEFAULT_MUSIC_FX,visualPreset:0,shelfMode:'off',lyricFont:'gothic'}})
  frame()
  expect((wrapper.get('.music-lyric-stage').element as HTMLElement).style.getPropertyValue('--music-lyric-font')).toContain('UnifrakturCook')
  expect((shown.mock.contexts.at(-1) as StageLyrics).config.fontFamily).toContain('UnifrakturCook')
  await wrapper.setProps({visualFx:{...DEFAULT_MUSIC_FX,visualPreset:0,shelfMode:'off',lyricFont:'stone-song',lyricWeight:500}})
  frame()
  expect((shown.mock.contexts.at(-1) as StageLyrics).config.fontWeight).toBe('900')
  rendered.fail=true
  expect(()=>frame()).not.toThrow()
  await flushPromises()
  expect(wrapper.get('.music-lyric-stage').classes()).toContain('webgl-unavailable')
  expect(wrapper.emitted('stage-frame')!.at(-1)).toEqual([null])
  const audit=wrapper.get('[aria-label="音乐舞台诊断"]').text()
  expect(JSON.parse(audit)).toMatchObject({status:'frame-error',phase:'render',error:'Error'})
  expect(audit).not.toContain('GPU draw failed')
  rendered.fail=false
  const canvas=wrapper.get('canvas.music-stage-canvas')
  await canvas.trigger('webglcontextrestored');frame();await flushPromises()
  expect(wrapper.get('.music-lyric-stage').classes()).not.toContain('webgl-unavailable')
  expect(wrapper.emitted('stage-frame')!.at(-1)![0]).toBe(canvas.element)
  const lost=new Event('webglcontextlost',{cancelable:true})
  canvas.element.dispatchEvent(lost);await flushPromises()
  expect(lost.defaultPrevented).toBe(true)
  expect(wrapper.get('.music-lyric-stage').classes()).toContain('webgl-unavailable')
  expect(pending).toBeNull()
  await canvas.trigger('webglcontextrestored');frame();await flushPromises()
  expect(wrapper.get('.music-lyric-stage').classes()).not.toContain('webgl-unavailable')
  rendered.resizeFail=true
  window.dispatchEvent(new Event('resize'));await flushPromises()
  expect(wrapper.get('.music-lyric-stage').classes()).toContain('webgl-unavailable')
  expect(JSON.parse(wrapper.get('[aria-label="音乐舞台诊断"]').text())).toMatchObject({status:'resize-error',phase:'resize'})
  rendered.resizeFail=false
  await canvas.trigger('webglcontextrestored');frame();await flushPromises()
  expect(wrapper.get('.music-lyric-stage').classes()).not.toContain('webgl-unavailable')
 }finally{wrapper.unmount()}
})
