import {expect,it,vi} from 'vitest'
import * as THREE from 'three'
import {createSonicTopography} from '@/features/music/mineradio/sonic-upstream'
import {DEFAULT_MUSIC_FX} from '@/features/media/electron/utils/radio/FxConfig'
import {OriginalRealtimeBeatEngine} from '@/features/music/mineradio/OriginalRealtimeBeatEngine'
it('creates the original instanced terrain, responds to real bands and ripples, and disposes on switching away',()=>{
 const scene=new THREE.Scene(),runtime=createSonicTopography(THREE),fx={...DEFAULT_MUSIC_FX,preset:7}
 runtime.update(.016,{scene,fx,audio:{bass:.7,mid:.4,treble:.2,beat:.8,energy:.5}})
 const root=scene.getObjectByName('sonic-topography-root') as THREE.Group
 expect(root).toBeDefined()
 const terrain=root.children[0] as THREE.InstancedMesh<THREE.BufferGeometry,THREE.ShaderMaterial>
 expect(terrain.isInstancedMesh).toBe(true);expect(terrain.count).toBe(156*156)
 expect(terrain.material.vertexShader).toContain('snoise')
 runtime.pointerRipple(3,4,1.2)
 runtime.update(.016,{scene,fx,audio:{sonicDetailed:true,bass:.8,subBass:.5,kickEnvelope:.8,energy:.6}})
 expect(terrain.material.uniforms.uRipples.value.some((v:THREE.Vector4)=>v.x===3&&v.y===4)).toBe(true)
 const geometryDispose=vi.spyOn(terrain.geometry,'dispose'),materialDispose=vi.spyOn(terrain.material,'dispose')
 runtime.onPresetChange(7,0,{scene,fx:{preset:0}})
 expect(scene.children).toHaveLength(0);expect(geometryDispose).toHaveBeenCalledOnce();expect(materialDispose).toHaveBeenCalledOnce()
 runtime.update(.016,{scene,fx:{...fx,sonicGroundFloatingCount:0},audio:{}})
 expect(scene.children).toHaveLength(1)
 runtime.clear();expect(scene.children).toHaveLength(0)
})
it('drives original terrain uniforms and kick ripples from the actual monitor frame',()=>{
 const scene=new THREE.Scene(),runtime=createSonicTopography(THREE),engine=new OriginalRealtimeBeatEngine(),bins=new Uint8Array(1024)
 bins.fill(230,1,8)
 const fx={...DEFAULT_MUSIC_FX,preset:7}
 try{
  engine.update(bins,50,true,{sampleRate:48000,fftSize:2048,rms:.25,time:1,frameId:1,sonicFx:fx})
  expect(engine.sonicFrame?.sonicHzDetailed).toBe(true)
  expect(Number(engine.sonicFrame?.kickEnvelope)).toBeGreaterThan(.58)
  runtime.update(.05,{scene,fx,audio:engine.sonicFrame!})
  // Original update writes uniforms before adding new audio-triggered ripples.
  runtime.update(.016,{scene,fx,audio:engine.sonicFrame!})
  const terrain=scene.getObjectByName('sonic-topography-root')!.children[0] as THREE.InstancedMesh<THREE.BufferGeometry,THREE.ShaderMaterial>
  expect(terrain.material.uniforms.uSubBass.value).toBeGreaterThan(0)
  expect(terrain.material.uniforms.uBass.value).toBeGreaterThan(0)
  expect(terrain.material.uniforms.uEnergy.value).toBeGreaterThan(0)
  expect(terrain.material.uniforms.uRipples.value.some((r:THREE.Vector4)=>r.w>0)).toBe(true)
 }finally{runtime.clear()}
})
