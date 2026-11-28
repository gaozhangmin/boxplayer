import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {expect,it} from 'vitest'
import * as THREE from 'three'
import {createCoverGeometry,createCoverUniforms,coverVertexShader,coverFragmentShader,coverBloomVertexShader,coverBloomFragmentShader,createSkullLayer} from '@/features/music/mineradio/cover-upstream'
import Presets from '@/features/music/mineradio/MineradioPresets.vue'
import {mount} from '@vue/test-utils'
function uniforms(){const texture=new THREE.Texture();return createCoverUniforms(THREE,{coverTex:texture,prevCoverTex:texture,coverEdgeTex:texture,rippleTex:texture,dotTexture:texture},2)}
it('builds the original UV geometry and provides every declared shader uniform',()=>{
 const geo=createCoverGeometry(THREE,118*1.55),u=uniforms()
 expect(geo.userData.grid).toBe(183)
 expect(geo.getAttribute('position').count).toBe(183*183)
 expect(geo.getAttribute('aUv').count).toBe(183*183)
 expect(geo.getAttribute('position').getX(0)).toBeCloseTo(-2.4)
 expect(geo.getAttribute('position').getY(0)).toBeCloseTo(-2.4)
 for(const shader of [coverVertexShader,coverFragmentShader,coverBloomVertexShader,coverBloomFragmentShader]){
  for(const match of shader.matchAll(/uniform\s+(?:float|int|vec[234]|sampler2D)\s+([^;]+);/g)){
   for(const name of match[1].split(',').map(s=>s.trim()))expect(u[name],name).toBeDefined()
  }
 }
 geo.dispose()
})
it('decodes all five original skull fields and uses the original shaded material and jaw animation',()=>{
 const bytes=readFileSync(resolve('public/assets/@mineradio/skull-decimation-points.bin'))
 const points=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))
 const scene=new THREE.Scene(),u=uniforms(),fx={preset:6,intensity:.85,visualTintColor:'#9db8cf',visualTintMode:'auto',shelf:'off'}
 const palette={coverPalette:{secondary:'#00ff00'}}
 const runtime=createSkullLayer(THREE,scene,points,u,u.uDotTex.value,fx,palette)
 const mesh=runtime.points!
 expect(mesh.geometry.getAttribute('position').count).toBe(52416)
 expect(mesh.geometry.getAttribute('kind').getX(0)).toBe(points[3])
 expect(mesh.geometry.getAttribute('seed').getX(0)).toBe(points[4])
 expect(mesh.geometry.getAttribute('position').getX(1)).toBe(points[5])
 expect(mesh.material.blending).toBe(THREE.NormalBlending)
 expect(mesh.material.vertexShader).toContain('uJawOpen')
 runtime.update(.05,{fx,beat:.8,bass:.7,mid:.4,rotationX:0,rotationY:0,shelfMix:0})
 expect(mesh.visible).toBe(true)
 expect(mesh.material.uniforms.uJawOpen.value).toBeGreaterThan(0)
 expect(mesh.material.uniforms.uOpacity.value).toBeGreaterThan(0)
 const automatic=mesh.material.uniforms.uColorA.value.clone()
 palette.coverPalette.secondary='#0000ff'
 runtime.update(.05,{fx,beat:.8,bass:.7,mid:.4,rotationX:0,rotationY:0,shelfMix:0})
 const nextAutomatic=mesh.material.uniforms.uColorA.value
 expect(Math.hypot(nextAutomatic.r-automatic.r,nextAutomatic.g-automatic.g,nextAutomatic.b-automatic.b)).toBeGreaterThan(.01)
 runtime.update(.05,{fx:{...fx,visualTintMode:'custom',visualTintColor:'#ff0000'},beat:.8,bass:.7,mid:.4,rotationX:0,rotationY:0,shelfMix:0})
 const custom=mesh.material.uniforms.uColorA.value
 expect(Math.hypot(custom.r-automatic.r,custom.g-automatic.g,custom.b-automatic.b)).toBeGreaterThan(.1)
 expect(mesh.material.uniforms.uColorA.value.r).toBeGreaterThan(mesh.material.uniforms.uColorA.value.b)
 for(let i=0;i<100;i++)runtime.update(.05,{fx:{...fx,preset:0},beat:0,bass:0,mid:0,rotationX:0,rotationY:0,shelfMix:0})
 expect(mesh.visible).toBe(false)
 mesh.geometry.dispose();mesh.material.dispose()
})
it('renders source preset cards and emits the geometric preset index without resetting other settings',async()=>{
 const w=mount(Presets,{props:{value:0}})
 expect(w.findAll('.preset-card')).toHaveLength(12)
 expect(w.get('[data-preset="9"]').text()).toContain('月蚀圣环')
 await w.get('[data-preset="9"]').trigger('click')
 expect(w.emitted('change')).toEqual([[9]])
 expect(w.findAll('.pc-icon svg').length).toBe(12)
 w.unmount()
})

it('selects clean playback in the same grid while retaining the previous particle choice',async()=>{
 const w=mount(Presets,{props:{value:9,playerInterface:'particleStage'}})
 expect(w.get('[data-preset="9"]').attributes('aria-pressed')).toBe('true')
 await w.get('[data-preset="fresh"]').trigger('click')
 expect(w.emitted('fresh')).toEqual([[]])
 expect(w.emitted('change')).toBeUndefined()
 await w.setProps({playerInterface:'fresh'})
 expect(w.findAll('[aria-pressed="true"]')).toHaveLength(1)
 expect(w.get('[data-preset="fresh"]').attributes('aria-pressed')).toBe('true')
 await w.get('[data-preset="9"]').trigger('click')
 expect(w.emitted('change')).toEqual([[9]])
 w.unmount()
})
