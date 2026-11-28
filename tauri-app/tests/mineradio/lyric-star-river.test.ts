import {expect,it,vi,afterEach} from 'vitest'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'
import * as THREE from 'three'
import {createLyricStarRiver,type LyricRiverFrame} from '@/features/music/mineradio/lyric-river-upstream'
import {lyricColor} from '@/features/music/mineradio/lyricMaterial'
const source=readFileSync('src/features/music/mineradio/source-audit/public__js__modules__02-visual__03-lyrics-star-river.js.txt','utf8')
const ast=ts.createSourceFile('river.js',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const fn=(name:string)=>ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name)!.getText(ast)
const colour=(css:string,fallback:string,minimum:number)=>lyricColor(css||fallback,minimum)
const random=()=>{let state=42;return()=>{state=(1664525*state+1013904223)>>>0;return state/0x100000000}}
const base:LyricRiverFrame={enabled:true,preset:0,glowEnabled:true,strength:.5,particles:true,current:{textWorldW:4,textWorldH:.5,worldW:6.1,worldH:1},light:{beatGlow:.2,highBloom:.4},palette:{primary:'#a9b8c8',secondary:'#008aff',highlight:'#fac900'},time:0,pixel:2,bass:.4,pulse:.6}
function reference(dot:THREE.Texture){
 const math=Object.create(Math);math.random=random()
 return vm.runInNewContext(`const stageLyrics={group:new THREE.Group(),starRiver:null,starRiverWidth:4.2,starRiverHeight:.58,current:null,palette:${JSON.stringify(base.palette)},highBloom:0,beatGlow:0},uniforms={uTime:{value:0},uPixel:{value:1},uBass:{value:0},uBeat:{value:0}},SKULL_PRESET_INDEX=6;let fx={};const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v));${['ensureLyricStarRiver','disposeLyricStarRiver','updateLyricStarRiver'].map(fn).join('\n')};({update(dt,ctx){stageLyrics.current=ctx.current?{userData:{lyric:ctx.current}}:null;stageLyrics.palette=ctx.palette;stageLyrics.highBloom=ctx.light.highBloom;stageLyrics.beatGlow=ctx.light.beatGlow;fx={preset:ctx.preset,lyricGlow:ctx.glowEnabled,lyricGlowStrength:ctx.strength,lyricGlowParticles:ctx.particles};uniforms.uTime.value=ctx.time;uniforms.uPixel.value=ctx.pixel;uniforms.uBass.value=ctx.bass;uniforms.uBeat.value=ctx.pulse;updateLyricStarRiver(dt);return stageLyrics.starRiver;}})`,{THREE,dotTexture:dot,lyricThreeColor:colour,Math:math}) as {update:(dt:number,frame:LyricRiverFrame)=>THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>}
}
function state(points:THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>){return {visible:points.visible,position:points.position.toArray(),rotation:points.rotation.toArray(),uniforms:Object.fromEntries(Object.entries(points.material.uniforms).map(([key,value])=>[key,value.value instanceof THREE.Color?value.value.toArray():value.value]))}}
afterEach(()=>vi.restoreAllMocks())
it('matches original attributes, shaders, dimensions, motion, colour and light response over 180 frames',()=>{
 const dot=new THREE.Texture(),original=reference(dot),group=new THREE.Group(),runtime=createLyricStarRiver(THREE,group,dot,colour,random())
 for(let i=0;i<180;i++){
  const ctx={...base,time:i/60,preset:i>80&&i<100?6:0,glowEnabled:i<120,particles:i<150,current:i<5||i>160?null:{...base.current!,textWorldW:2+i*.02,textWorldH:.3+i*.003},light:{highBloom:.5+Math.sin(i*.1)*.3,beatGlow:i%15===0?.9:.1},palette:i>130?{primary:'#a9b8c8',secondary:'#0088aa',highlight:'#bbddff'}:base.palette}
  const expected=original.update(1/60,ctx);runtime.update(1/60,ctx)
  expect(state(runtime.points!)).toEqual(state(expected))
  if(i===0){
   for(const key of ['seed','lane','depthSeed'])expect([...runtime.points!.geometry.getAttribute(key).array]).toEqual([...expected.geometry.getAttribute(key).array])
   expect(runtime.points!.material.vertexShader).toBe(expected.material.vertexShader)
   expect(runtime.points!.material.fragmentShader).toBe(expected.material.fragmentShader)
  }
 }
 expect(runtime.points!.geometry.drawRange).toEqual({start:0,count:420})
 expect(runtime.points!.geometry.getAttribute('position')).toBeUndefined()
 expect(runtime.points!.geometry.getAttribute('seed').count).toBe(420)
 expect(runtime.points!.material).toMatchObject({transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending})
 expect(group.children.every(c=>c instanceof THREE.Points)).toBe(true)
 runtime.dispose();dot.dispose()
})
it('hides immediately outside lyric mode, reuses resources on return and disposes only owned resources',()=>{
 const dot=new THREE.Texture(),group=new THREE.Group(),sibling=new THREE.Object3D();group.add(sibling)
 const dotDispose=vi.spyOn(dot,'dispose'),runtime=createLyricStarRiver(THREE,group,dot,colour)
 runtime.update(.016,{...base,enabled:false});expect(runtime.points).toBeNull()
 runtime.update(.016,base);const points=runtime.points!
 const geometryDispose=vi.spyOn(points.geometry,'dispose'),materialDispose=vi.spyOn(points.material,'dispose')
 expect(points.material.uniforms.uOpacity.value).toBeGreaterThan(0)
 runtime.update(.016,{...base,enabled:false})
 expect(points.visible).toBe(false);expect(points.material.uniforms.uOpacity.value).toBe(0)
 runtime.update(.016,base);expect(runtime.points).toBe(points);expect(points.visible).toBe(true)
 runtime.dispose();runtime.dispose()
 expect(group.children).toEqual([sibling]);expect(runtime.points).toBeNull()
 expect(geometryDispose).toHaveBeenCalledTimes(1);expect(materialDispose).toHaveBeenCalledTimes(1);expect(dotDispose).not.toHaveBeenCalled()
 dot.dispose()
})
it('follows the original text bounds/caps with a fixed shared particle budget',()=>{
 const group=new THREE.Group(),dot=new THREE.Texture(),runtime=createLyricStarRiver(THREE,group,dot,colour)
 runtime.update(1,base)
 expect(runtime.points!.material.uniforms.uWidth.value).toBeCloseTo(4*1.12+.8)
 expect(runtime.points!.material.uniforms.uHeight.value).toBeCloseTo(.5*1.85+.18)
 for(let i=0;i<400;i++)runtime.update(.05,{...base,current:{...base.current!,textWorldW:i,textWorldH:i},time:i*.05})
 expect(group.children).toHaveLength(1)
 expect(runtime.points!.material.uniforms.uWidth.value).toBeLessThanOrEqual(7.2)
 expect(runtime.points!.material.uniforms.uHeight.value).toBeLessThanOrEqual(1.35)
 runtime.dispose();dot.dispose()
})
