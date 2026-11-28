import {afterEach,expect,it,vi} from 'vitest'
import * as THREE from 'three'
import {createLyricMaterial} from '@/features/music/mineradio/lyricMaterial'
import {lyricFragmentShader,createLyricSunBloomTexture} from '@/features/music/mineradio/lyrics-upstream'
import {StageLyrics} from '@/features/media/electron/utils/radio/StageLyrics'
afterEach(()=>vi.restoreAllMocks())
function mockCanvas(){
 const gradient={addColorStop:vi.fn()}
 const context={font:'',globalCompositeOperation:'source-over',createImageData:(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:vi.fn(),rotate:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn(),fillText:vi.fn(),fillRect:vi.fn(),clearRect:vi.fn(),save:vi.fn(),restore:vi.fn(),translate:vi.fn(),scale:vi.fn(),beginPath:vi.fn(),ellipse:vi.fn(),fill:vi.fn(),drawImage:vi.fn(),measureText:(s:string)=>({width:s.length*20}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient}
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as any)
 return context
}
it('adapts actual mask bounds and colors to the exact original shader without losing double-sided karaoke',()=>{
 const texture=new THREE.Texture(),material=createLyricMaterial({texture,textMin:.15,textMax:.85,primary:'#000000',highlight:'#ffffff',glow:'#112233'})
 expect(material.fragmentShader).toBe(lyricFragmentShader)
 expect(material.uniforms.uMap.value).toBe(texture)
 expect(material.uniforms.uTextMin.value).toBe(.15);expect(material.uniforms.uTextMax.value).toBe(.85)
 expect(material.side).toBe(THREE.DoubleSide)
 const c=material.uniforms.uBaseColor.value as THREE.Color;expect(c.r*.299+c.g*.587+c.b*.114).toBeCloseTo(.38)
 material.dispose();texture.dispose()
})
it('creates the original large sun texture and preserves its filter and mipmap budget',()=>{
 const ctx=mockCanvas(),tex=createLyricSunBloomTexture()
 expect(tex.image.width).toBe(1024);expect(tex.image.height).toBe(512)
 expect(ctx.ellipse).toHaveBeenCalledTimes(2)
 expect(tex.generateMipmaps).toBe(false);expect(tex.minFilter).toBe(THREE.LinearFilter);tex.dispose()
})
it('uses text padding for horizontal progress and disposes owned stage textures',()=>{
 mockCanvas();const stage=new StageLyrics();stage.show('Hello',0)
 const mesh=stage.group.children[0] as THREE.Group
 const text=(mesh.children[0] as THREE.Mesh).material as THREE.ShaderMaterial
 expect(text.uniforms.uTextMin.value).toBeGreaterThan(0);expect(text.uniforms.uTextMax.value).toBeLessThan(1)
 expect(text.uniforms.uProgress.value).toBe(0);stage.updateCurrentProgress(1)
 stage.update(1/60,{pulse:0,cam:{radiusKick:0}} as any)
 expect(text.uniforms.uProgress.value).toBeGreaterThan(0);expect(text.uniforms.uProgress.value).toBeLessThan(1)
 const disposed=vi.spyOn(text.uniforms.uMap.value,'dispose')
 stage.dispose();expect(disposed).toHaveBeenCalledOnce();expect(stage.group.children).toHaveLength(0)
})
it('keeps sustained sunlight when beat following is off and updates uniforms without rebuilding the glyph mask',()=>{
 mockCanvas();const stage=new StageLyrics()
 stage.config={...stage.config,beatGlowEnabled:false,glowStrength:.5}
 stage.show('Sunlight',.3)
 const mesh=stage.group.children[0] as THREE.Group,text=(mesh.children[0] as THREE.Mesh).material as THREE.ShaderMaterial,texture=text.uniforms.uMap.value
 try{
  const beat={pulse:0,bass:0,cam:{punch:0,radiusKick:0,thetaKick:0,phiKick:0,rollKick:0}} as any
  for(let i=0;i<120;i++)stage.update(1/60,beat,{time:i/60,sunEnergy:.8,preset:0})
  expect(text.uniforms.uSolar.value).toBeGreaterThan(.4)
  expect(text.uniforms.uMap.value).toBe(texture)
  expect(stage.beatGlow).toBe(0)
  const sun=(mesh.children[2] as THREE.Mesh).material as THREE.MeshBasicMaterial
  expect(sun.opacity).toBeGreaterThan(0)
 }finally{stage.dispose()}
})

it('keeps the lyric glow transparent outside the glyph mask',()=>{
 const contexts:any[]=[]
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){
  const ctx:any={clearRect:vi.fn(),save:vi.fn(),restore:vi.fn(),translate:vi.fn(),scale:vi.fn(),beginPath:vi.fn(),ellipse:vi.fn(),fill:vi.fn(),createRadialGradient:()=>({addColorStop:vi.fn()}),font:'',globalCompositeOperation:'source-over',filter:'none',fillStyle:'',measureText:(text:string)=>({width:text.length*20}),fillText:vi.fn(),drawImage:vi.fn(),fillRect:vi.fn(),createLinearGradient:()=>({addColorStop:vi.fn()})}
  const fills:{operation:string,filter:string}[]=[]
  ctx.fillRect.mockImplementation(()=>fills.push({operation:ctx.globalCompositeOperation,filter:ctx.filter}))
  ctx.fills=fills;contexts.push(ctx);return ctx
 } as any)
 const stage=new StageLyrics();stage.show('Glow',0)
 const glow=contexts.find(ctx=>ctx.drawImage.mock.calls.length&&ctx.drawImage.mock.calls.some((call:any[])=>call[0] instanceof HTMLCanvasElement)&&ctx.fills.some((fill:any)=>fill.operation!=='source-in'))
 try{expect(glow,'no color layer may paint outside the glyph alpha mask').toBeUndefined()}finally{stage.dispose()}
})


it('keeps the original single-row mask canvas and baseline rather than cropping around short text',()=>{
 mockCanvas();const stage=new StageLyrics();stage.show('Hello',0)
 try{
  const mesh=stage.textMeshes()[0] as THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>
  const image=mesh.material.uniforms.uMap.value.image
  expect(image.width).toBe(2048);expect(image.height).toBe(384)
  expect(mesh.geometry.parameters.height).toBeCloseTo(6.1*384/2048)
  expect(mesh.material.uniforms.uTextMin.value).toBeCloseTo((2048-100)/2/2048)
  expect(mesh.userData.lyricUvBounds.maxY).toBeCloseTo(1-(192+128*.36-128*.84)/384)
 }finally{stage.dispose()}
})


it('applies deterministic stone-song erosion to the glyph mask and leaves other fonts intact',()=>{
 const ctx=mockCanvas(),stage=new StageLyrics(),operations:string[]=[]
 ctx.fillRect.mockImplementation(()=>{operations.push(ctx.globalCompositeOperation)})
 try{
  stage.show('Stone',0)
  expect(ctx.putImageData).not.toHaveBeenCalled()
  stage.config={...stage.config,fontKey:'stone-song'} as typeof stage.config
  stage.show('Stone',0)
  expect(ctx.putImageData).toHaveBeenCalledOnce()
  const first=new Uint8ClampedArray(ctx.putImageData.mock.calls[0][0].data)
  expect(first.some((value,index)=>index%4===3&&value>0)).toBe(true)
  expect(operations).toContain('destination-out')
  stage.clear();stage.show('Stone',0)
  expect(ctx.putImageData.mock.calls[1][0].data).toEqual(first)
 }finally{stage.dispose()}
})

it('starts an outgoing line at age zero instead of dropping a long-lived line immediately',()=>{
 mockCanvas();const stage=new StageLyrics(),beat={pulse:0,bass:0,body:0,cam:{radiusKick:0}} as any
 try{
  stage.show('First',.5)
  for(let i=0;i<120;i++)stage.update(1/60,beat)
  const outgoing=stage.group.children[0]
  stage.transitionLineStep=1;stage.show('Second',0);stage.update(1/60,beat)
  expect(outgoing.parent).toBe(stage.group)
  expect(outgoing.userData.age).toBeCloseTo(1/60)
  expect(outgoing.scale.x).toBeGreaterThan(.9)
  for(let i=0;i<120;i++)stage.update(1/60,beat)
  expect(outgoing.parent).toBeNull()
 }finally{stage.dispose()}
})
