import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import * as THREE from 'three'
import {StageLyricRows} from '@/features/music/mineradio/StageLyricRows'
import {lyricPresentationDefaults} from '@/features/music/mineradio/lyric-display-upstream'
// Explicit fake GPU confirmation; these are lifecycle/ordering tests, not GPU acceptance.
let testTime=1000
function createStage(){const stage=new StageLyricRows();stage.setRenderer({capabilities:{isWebGL2:true,maxTextureSize:4096,getMaxAnisotropy:()=>8},initTexture:texture=>texture.onUpdate?.(texture)});const update=stage.update.bind(stage);stage.update=(...args:Parameters<StageLyricRows['update']>)=>{testTime+=args[0]*1000;update(...args)};return stage}
const beat={pulse:0,cam:{radiusKick:0}} as any
const lines=Array.from({length:100},(_,i)=>({time:i*4,text:`Line ${i}`,translation:`翻译 ${i}`}))
function materials(stage:StageLyricRows){const result:THREE.ShaderMaterial[]=[];stage.group.traverse(o=>{const mat=(o as THREE.Mesh).material as THREE.ShaderMaterial;if(mat?.uniforms?.uTextMin)result.push(mat)});return result}
beforeEach(()=>{
 testTime=1000;vi.spyOn(performance,'now').mockImplementation(()=>testTime)
 const gradient={addColorStop:vi.fn()},context={font:'',globalAlpha:1,lineWidth:1,setTransform:vi.fn(),strokeText:vi.fn(),fillText:vi.fn(),fillRect:vi.fn(),clearRect:vi.fn(),save:vi.fn(),restore:vi.fn(),translate:vi.fn(),scale:vi.fn(),beginPath:vi.fn(),ellipse:vi.fn(),fill:vi.fn(),drawImage:vi.fn(),measureText:(s:string)=>({width:s.length*20}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient}
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as any)
})
afterEach(()=>vi.restoreAllMocks())
it('shares its bloom/clock resources while keeping visible row textures reusable across progress ticks',()=>{
 const stage=createStage();stage.sync(lines,5,20);stage.update(1/60,beat)
 expect(stage.rowCount).toBe(10)
 const first=materials(stage),clock=first[0].uniforms.uTime
 expect(first.every(m=>m.uniforms.uTime===clock)).toBe(true);expect(clock.value).toBeCloseTo(1/60)
 const maps=first.map(m=>m.uniforms.uMap.value)
 stage.sync(lines,5,21);stage.update(1/60,beat)
 expect(materials(stage).map(m=>m.uniforms.uMap.value)).toEqual(maps)
 expect(materials(stage).filter(m=>m.uniforms.uActiveMix.value===1)).toHaveLength(1)
 stage.dispose();expect(stage.group.children).toHaveLength(0)
})
it('applies motion uniforms and bounds retired meshes while seeking across the entire track',()=>{
 const stage=createStage();stage.presentation={...lyricPresentationDefaults,lyricMotionStyle:'glitch',lyricGlitchIntensity:1.2}
 for(let i=4;i<90;i+=4)stage.sync(lines,i,i*4)
 expect(stage.retiredRowCount).toBeLessThanOrEqual(24)
 for(let i=0;i<120;i++)stage.update(1/60,beat)
 expect(stage.retiredRowCount).toBe(0)
 expect(materials(stage).every(m=>m.uniforms.uGlitch.value===1.2)).toBe(true)
 stage.dispose()
})
it('keeps one original spark owner and releases its geometry without releasing the borrowed dot map on clear',()=>{
 const disposed=vi.spyOn(THREE.Texture.prototype,'dispose')
 const stage=createStage();stage.sync(lines,4,16)
 const points:THREE.Points[]=[];stage.group.traverse(o=>{if(o instanceof THREE.Points)points.push(o)})
 expect(points).toHaveLength(1);expect(points[0].geometry.getAttribute('position').count).toBe(132)
 const dot=(points[0].material as THREE.ShaderMaterial).uniforms.uMap.value
 const geometry=vi.spyOn(points[0].geometry,'dispose'),material=vi.spyOn(points[0].material as THREE.Material,'dispose')
 stage.clear();expect(geometry).toHaveBeenCalledOnce();expect(material).toHaveBeenCalledOnce();expect(disposed.mock.instances).not.toContain(dot)
 stage.dispose();expect(disposed.mock.instances).toContain(dot)
})

it('picks actual text rows for seeking and ignores empty stage space',()=>{
 const stage=createStage();stage.presentation={...lyricPresentationDefaults,lyricTranslationMode:'off'};stage.sync(lines,5,20);for(let i=0;i<30;i++)stage.update(1/60,beat)
 expect(stage.hitTest(new THREE.Raycaster(new THREE.Vector3(0,.2,10),new THREE.Vector3(0,0,-1)))).toBe(5)
 expect(stage.hitTest(new THREE.Raycaster(new THREE.Vector3(0,20,10),new THREE.Vector3(0,0,-1)))).toBeNull()
 stage.dispose()
})


it('rebuilds visible row masks after the selected font becomes available and keeps them stable afterwards',()=>{
 const stage=createStage();stage.sync(lines,5,20)
 const original=materials(stage).map(m=>m.uniforms.uMap.value)
 stage.config.fontRevision=1;stage.sync(lines,5,20)
 const loaded=materials(stage).map(m=>m.uniforms.uMap.value)
 expect(loaded).toHaveLength(original.length)
 expect(loaded.every((texture,index)=>texture!==original[index])).toBe(true)
 stage.sync(lines,5,21)
 expect(materials(stage).map(m=>m.uniforms.uMap.value)).toEqual(loaded)
 stage.dispose()
})

function primaryRows(stage:StageLyricRows){
 const result:{anchor:THREE.Object3D;text:THREE.Mesh;index:number}[]=[]
 stage.group.traverse(o=>{if(o instanceof THREE.Mesh&&(o.material as THREE.ShaderMaterial).uniforms?.uTextMin)result.push({anchor:o,text:o,index:Number(o.userData.lyricLineIndex)})})
 return result
}
it('moves adjacent lines through one shared scroll phase using real line spacing',()=>{
 const stage=createStage();stage.presentation={...lyricPresentationDefaults,lyricTranslationMode:'off'}
 try{
  for(let i=0;i<120;i++){stage.sync(lines,10,43.95);stage.update(1/60,beat)}
  const before=primaryRows(stage).find(row=>row.index===10)!.anchor.position.y
  stage.sync(lines,11,44);stage.update(1/60,beat)
  const old=primaryRows(stage).find(row=>row.index===10)!,current=primaryRows(stage).find(row=>row.index===11)!
  expect(old.anchor.position.y-before).toBeGreaterThan(0)
  expect(old.anchor.position.y-before).toBeLessThan(.2)
  expect(current.anchor.position.y).toBeLessThan(0)
  for(let i=0;i<120;i++){stage.sync(lines,11,44.05);stage.update(1/60,beat)}
  expect(current.anchor.position.y).toBeCloseTo(0,3)
  expect(old.anchor.position.y).toBeGreaterThan(.3)
 }finally{stage.dispose()}
})
it('keeps a visible corridor and bounded glyph owners while previewing a distant line',()=>{
 const stage=createStage();stage.presentation={...lyricPresentationDefaults,lyricTranslationMode:'off'}
 try{
  for(let i=0;i<60;i++){stage.sync(lines,10,43.95);stage.update(1/60,beat)}
  let previous=10
  for(let i=0;i<260;i++){
   stage.sync(lines,10,43.95,70);stage.update(1/60,beat)
   const shown=primaryRows(stage).filter(row=>row.anchor.visible&&Number((row.text.material as THREE.ShaderMaterial).uniforms.uOpacity.value)>.01)
   expect(shown.length,JSON.stringify({i,track:(stage as any).track.renderInitialTextReady,phase:(stage as any).track.trackScrollOffset,rows:[...(stage as any).rows.values()].map((r:any)=>({i:r.lineIndex,v:r.anchor.visible,alpha:r.layer.mat.uniforms.uOpacity.value,uploaded:r.layer.renderLineUploaded,window:r.layer.renderWindowActive}))})).toBeGreaterThan(0)
   const focused=shown.reduce((a,b)=>Math.abs(a.anchor.position.y)<Math.abs(b.anchor.position.y)?a:b).index
   expect(Math.abs(focused-previous)).toBeLessThanOrEqual(2);previous=focused
   expect(stage.rowCount).toBeLessThanOrEqual(10)
   expect(stage.retiredRowCount).toBeLessThanOrEqual(24)
  }
  expect(previous).toBeGreaterThanOrEqual(69)
 }finally{stage.dispose()}
})
it('ignores hidden row anchors for hit testing and camera lock bounds',()=>{
 const stage=createStage();stage.presentation={...lyricPresentationDefaults,lyricTranslationMode:'off'}
 try{
  for(let i=0;i<60;i++){stage.sync(lines,10,43.95);stage.update(1/60,beat)}
  stage.sync(lines,10,43.95,70);stage.update(1/60,beat)
  const hidden=primaryRows(stage).find(row=>row.index===70)!
  expect(hidden.anchor.visible).toBe(false)
  stage.group.updateWorldMatrix(true,true)
  const point=hidden.text.getWorldPosition(new THREE.Vector3())
  expect(stage.hitTest(new THREE.Raycaster(new THREE.Vector3(point.x,point.y,30),new THREE.Vector3(0,0,-1)))).toBeNull()
  const before=stage.layoutBounds()!
  hidden.anchor.position.y=1000
  expect(stage.layoutBounds()!.h).toBeCloseTo(before.h)
 }finally{stage.dispose()}
})

it('shares paragraph transforms and keeps peer effects attached to the actual row through line changes and clear',()=>{
 const stage=createStage();stage.presentation={...lyricPresentationDefaults,lyricTranslationMode:'off',lyricMotionStyle:'float'}
 stage.sync(lines,5,20)
 const paragraph=stage.group.getObjectByName('lyric-paragraph')!,textGroup=stage.group.getObjectByName('lyric-row-glyphs')!,effectsGroup=stage.group.getObjectByName('lyric-row-effects')!
 expect(textGroup.parent).toBe(paragraph);expect(effectsGroup.parent).toBe(paragraph)
 expect(textGroup.children.every(row=>row instanceof THREE.Mesh)).toBe(true)
 for(let i=0;i<90;i++){stage.sync(lines,5,20+i/1000);stage.update(1/60,beat)}
 const seed=paragraph.userData.floatSeed,age=paragraph.userData.age
 const previous=primaryRows(stage).find(r=>r.index===5)!.text,geometry=vi.spyOn(previous.geometry,'dispose'),map=(previous.material as THREE.ShaderMaterial).uniforms.uMap.value,disposedMap=vi.spyOn(map,'dispose')
 stage.sync(lines,6,24);stage.update(1/60,beat)
 expect(paragraph.userData.age).toBeGreaterThan(age);expect(paragraph.userData.floatSeed).toBe(seed)
 for(const row of primaryRows(stage).filter(r=>r.index===6)){
  const peer=effectsGroup.children.filter(o=>Math.abs(o.position.z-(row.anchor.position.z-.030))<1e-8&&Math.abs(o.position.y-row.anchor.position.y)<1e-8)
  expect(peer.length).toBeGreaterThan(0)
 }
 stage.clear();expect(textGroup.children).toHaveLength(0);expect(effectsGroup.children).toHaveLength(0);expect(geometry).toHaveBeenCalledOnce();expect(disposedMap).toHaveBeenCalledOnce()
 stage.dispose()
})

it('invalidates GPU flags on context loss and restores rows through the budget without replacing glyph masks',()=>{
 const stage=createStage();stage.sync(lines,5,20)
 for(let i=0;i<60;i++)stage.update(1/60,beat)
 const before=materials(stage).map(m=>m.uniforms.uMap.value)
 expect(primaryRows(stage).some(row=>row.text.visible)).toBe(true)
 stage.invalidateUploads();expect(primaryRows(stage).every(row=>!row.text.visible)).toBe(true)
 for(let i=0;i<60;i++)stage.update(1/60,beat)
 expect(primaryRows(stage).some(row=>row.text.visible)).toBe(true)
 expect(materials(stage).map(m=>m.uniforms.uMap.value)).toEqual(before)
 expect((stage as any).rowRuntime.uploadStats().maxConsumed).toBe(1)
 stage.dispose()
})

it('also hides retiring glyph/effect owners on context loss so restoration cannot bypass upload admission',()=>{
 const stage=createStage();stage.sync(lines,5,20)
 for(let i=0;i<60;i++)stage.update(1/60,beat)
 stage.sync(lines,30,120);stage.update(1/60,beat)
 expect(stage.retiredRowCount).toBeGreaterThan(0)
 stage.invalidateUploads()
 const retired=(stage as any).retired as {anchor:THREE.Object3D;layer:{readability:THREE.Object3D;glow:THREE.Object3D}}[]
 expect(retired.every(row=>!row.anchor.visible&&!row.layer.readability.visible&&!row.layer.glow.visible)).toBe(true)
 stage.dispose()
})

it('builds and commits owned high-resolution rows through the shared upload budget and replaces tiers atomically',()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
 const stage=createStage();stage.presentation={...lyricPresentationDefaults,lyricTextureClarity:4};stage.sync(lines,5,20)
 try{
  const row=(stage as any).rows.get('5:primary').layer,base=row.baseLineTexture,geometry=row.mesh.geometry.parameters.width,min=row.mat.uniforms.uTextMin.value
  for(let i=0;i<100;i++){stage.update(1/60,beat);vi.advanceTimersByTime(20)}
  expect(row.qualityTier).toBe(4);expect(row.mat.uniforms.uMap.value.image.width).toBeGreaterThan(base.image.width)
  expect(row.mesh.geometry.parameters.width).toBe(geometry);expect(row.mat.uniforms.uTextMin.value).toBe(min)
  expect(stage.qualityStats().bytes).toBeGreaterThan(0);expect(stage.qualityStats().bytes).toBeLessThanOrEqual(stage.qualityStats().budget)
  expect((stage as any).rowRuntime.uploadStats().maxConsumed).toBe(1)
  const high=row.mat.uniforms.uMap.value,highWidth=high.image.width
  stage.presentation={...stage.presentation,lyricTextureClarity:2};stage.sync(lines,5,20);stage.update(1/60,beat)
  expect(row.mat.uniforms.uMap.value).toBe(high)
  for(let i=0;i<100;i++){stage.update(1/60,beat);vi.advanceTimersByTime(20)}
  expect(row.qualityTier).toBe(2);expect(row.mat.uniforms.uMap.value).not.toBe(base);expect(row.mat.uniforms.uMap.value.image.width).toBeLessThan(highWidth)
  stage.presentation={...stage.presentation,lyricContextHighQuality:false};stage.sync(lines,5,20)
  for(let i=0;i<40;i++){stage.update(1/60,beat);vi.advanceTimersByTime(20)}
  const highRows=[...(stage as any).rows.values()].filter((r:any)=>r.layer.qualityTexture)
  expect(highRows.length).toBeGreaterThan(0);expect(highRows.every((r:any)=>r.lineIndex===5)).toBe(true)
  stage.clear();expect(stage.qualityStats().bytes).toBe(0);expect(stage.qualityStats().pending).toBe(0)
 }finally{stage.dispose();vi.useRealTimers()}
})

it('restores the source white readability color when immutable settings recreate the row runtime with backdrop adaptation off',()=>{
 const stage=createStage();stage.sync(lines,5,20)
 for(let i=0;i<60;i++)stage.update(1/60,beat)
 const effects=stage.group.getObjectByName('lyric-row-effects')!,read=effects.children.find(o=>o instanceof THREE.Mesh&&o.material instanceof THREE.ShaderMaterial&&o.material.blending===THREE.NormalBlending) as THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>
 expect(read.material.uniforms.uColor.value.r).toBeLessThan(.5)
 const map=read.material.uniforms.uMap.value
 stage.presentation={...stage.presentation,lyricBackdropAdapt:false};stage.sync(lines,5,20);stage.update(1/60,beat)
 expect(read.material.uniforms.uColor.value.toArray()).toEqual([1,1,1]);expect(read.material.uniforms.uMap.value).toBe(map)
 stage.presentation={...stage.presentation,lyricBackdropAdapt:true,lyricBackgroundAdapt:.9};stage.sync(lines,5,20);stage.update(1/60,beat)
 expect(read.material.uniforms.uColor.value.r).toBeLessThan(.2)
 stage.dispose()
})
