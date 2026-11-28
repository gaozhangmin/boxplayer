import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as THREE from 'three'
import {createLyricLayout,type LyricLayoutFrame} from '@/features/music/mineradio/lyric-layout-upstream'
import {LyricGlyphBounds} from '@/features/music/mineradio/LyricGlyphBounds'
const paths=['02-visual/02-lyrics-state-layout','02-visual/14-stage-lyrics-rendering','02-visual/01-float-skull-backcover','01-scene/03-focus-cinema-camera']
const sources=paths.map(path=>{const text=readFileSync(`src/features/music/mineradio/source-audit/public__js__modules__${path.replaceAll('/','__')}.js.txt`,'utf8');return ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true)})
const fn=(i:number,name:string)=>sources[i].statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name)!.getText(sources[i])
const init=(i:number,name:string)=>sources[i].statements.filter(ts.isVariableStatement).flatMap(n=>[...n.declarationList.declarations]).find(d=>d.name.getText(sources[i])===name)!.initializer!.getText(sources[i])
function reference(group:THREE.Group){
 const update=fn(1,'updateStageLyrics3D'),body=update.slice(update.indexOf('  var layoutScale ='),update.indexOf('  function tickMesh'))
 const names=['lyricCameraDir','lyricCameraRight','lyricCameraUp','lyricCameraTarget','lyricLayoutBase','lyricLayoutTarget','lyricCoverWorldPos','lyricCoverWorldQuat','lyricBaseQuat','lyricTiltEuler','lyricTiltQuat','lyricTargetQuat','LYRIC_CAMERA_LOCK_MAX_SCALE']
 const mouth=['skullLyricMouthLocal','skullLyricMouthTarget','skullLyricMouthForward','skullLyricMouthQuat','skullLyricReadableQuat']
 return vm.runInNewContext(`const stageLyrics={group,current:null,outgoing:[],lockFitScale:1,snapCameraLockFrames:0},orbit={centerLocked:false,recentering:false},shelfHoverCue={value:0},SKULL_PRESET_INDEX=6;let fx={},camera=null,particles=null,skullParticleGroup=null,shelfFrame={},shelfVisibility=0,shelfPinnedOpen=false,lastLocked=false;const innerWidth=1,innerHeight=1,clampRange=(v,a,b)=>Math.max(a,Math.min(b,v)),normalizeLyricDisplayMode=v=>v||'cinema',normalizeLyricTranslationMode=v=>v||'multi',shelfManager={getMode:()=>shelfFrame.mode,hasOpenContent:()=>shelfFrame.open},shelfAlwaysVisible=()=>shelfFrame.presence==='always';function shouldUseWallpaperLyricCameraLock(){return false;}function shouldDimWallpaperForShelf(){return false;}${names.map(name=>`const ${name}=${init(0,name)};`).join('')}${mouth.map(name=>`const ${name}=${init(2,name)};`).join('')}${['setStageLyricViewBasisFromCameraOrQuaternion','applyStageLyricLayoutOffset','stageLyricTargetQuaternion','getStageLyricLockBounds','lyricCameraLockFit'].map(name=>fn(0,name)).join('\n')}${['shouldOffsetLyricsForShelfDetail','shouldAvoidStageLyricsForShelf'].map(name=>fn(3,name)).join('\n')}({step(ctx){camera=ctx.camera;particles=ctx.cover;skullParticleGroup=ctx.skull;fx={preset:ctx.preset,lyricScale:ctx.scale,lyricOffsetX:ctx.x,lyricOffsetY:ctx.y,lyricOffsetZ:ctx.z,lyricTiltX:ctx.tiltX,lyricTiltY:ctx.tiltY,lyricCameraLock:ctx.lock,lyricDisplayMode:ctx.displayMode,lyricTranslationMode:ctx.translationMode};shelfFrame=ctx.shelf;shelfVisibility=shelfFrame.visibility||0;shelfHoverCue.value=shelfFrame.hover||0;shelfPinnedOpen=!!shelfFrame.pinned;orbit.centerLocked=!!ctx.edgeGuard;stageLyrics.current=ctx.bounds?{userData:{lyric:{textWorldW:ctx.bounds.w,textWorldH:ctx.bounds.h}},scale:{x:1,y:1}}:null;if((ctx.lock&&!lastLocked)||ctx.snap)stageLyrics.snapCameraLockFrames=Math.max(stageLyrics.snapCameraLockFrames,ctx.snap||8);lastLocked=ctx.lock;const sonicLyricPreset=ctx.preset===7;${body}return {locked:!!cameraLockedLyrics,skullMouth:skullMouthLyrics,fit:stageLyrics.lockFitScale};}})`,{THREE,group}) as ReturnType<typeof createLyricLayout>
}
function frame():LyricLayoutFrame{
 const camera=new THREE.PerspectiveCamera(58,1.5,.1,90);camera.position.set(0,1,8.4);camera.lookAt(0,0,0);camera.updateMatrixWorld(true)
 const cover=new THREE.Object3D(),skull=new THREE.Object3D();cover.rotation.set(.05,.1,0);cover.position.set(.1,.2,0);cover.updateMatrixWorld(true);skull.rotation.set(.1,.2,.05);skull.scale.setScalar(1.4);skull.updateMatrixWorld(true)
 return {camera,worldScale:1,cover,skull,bounds:{w:4.2,h:1},preset:0,scale:1,x:.2,y:.1,z:0,tiltX:4,tiltY:-6,lock:false,displayMode:'cinema',translationMode:'multi',shelf:{mode:'side',presence:'always',open:false,visibility:1,hover:0}}
}
const pose=(g:THREE.Group)=>({position:g.position.toArray(),quaternion:g.quaternion.toArray(),scale:g.scale.toArray(),order:g.renderOrder,skull:g.userData.skullMouthLocked})
it('matches the original root layout, lock, shelf, Sonic and skull branches over 240 frames',()=>{
 const actual=new THREE.Group(),expected=new THREE.Group(),runtime=createLyricLayout(THREE,actual),source=reference(expected),base=frame()
 for(let i=0;i<240;i++){
  base.camera.position.set(Math.sin(i*.03)*3,1+Math.cos(i*.02),8);base.camera.lookAt(0,0,0);base.camera.aspect=i>130?.7:1.5;base.camera.updateProjectionMatrix();base.camera.updateMatrixWorld(true)
  const ctx={...base,preset:i>150&&i<200?6:i>100&&i<150?7:0,lock:i>25&&i<80||i>210,edgeGuard:i>170&&i<190,shelf:{...base.shelf,open:i>60&&i<120,hover:i%30/30},bounds:i%7===0?null:base.bounds}
  expect(runtime.step(ctx)).toEqual(source.step(ctx));expect(pose(actual)).toEqual(pose(expected))
 }
})
it('converts world scale in both directions without changing original easing or accumulating drift',()=>{
 const one=new THREE.Group(),scaled=new THREE.Group(),referenceRuntime=createLyricLayout(THREE,one),runtime=createLyricLayout(THREE,scaled),base=frame()
 for(let i=0;i<120;i++){
  const worldScale=i<70?2.05:1,ctx={...base,preset:i>30&&i<60?6:0,lock:i<30||i>60,shelf:{...base.shelf,open:i>45&&i<80}}
  referenceRuntime.step(ctx)
  const camera=ctx.camera.clone();camera.position.multiplyScalar(worldScale);camera.updateMatrixWorld(true)
  const cover=ctx.cover!.clone(),skull=ctx.skull!.clone();for(const owner of[cover,skull]){owner.position.multiplyScalar(worldScale);owner.scale.multiplyScalar(worldScale);owner.updateMatrixWorld(true)}
  runtime.step({...ctx,camera,cover,skull,worldScale})
  expect(scaled.position.clone().divideScalar(worldScale).distanceTo(one.position)).toBeLessThan(1e-12)
  expect(scaled.scale.clone().divideScalar(worldScale).distanceTo(one.scale)).toBeLessThan(1e-12)
  expect(scaled.quaternion.angleTo(one.quaternion)).toBeLessThan(1e-7)
 }
})
it('locks to actual camera basis and leaves the camera and cover transforms unchanged',()=>{
 const group=new THREE.Group(),runtime=createLyricLayout(THREE,group),ctx={...frame(),lock:true,tiltX:0,tiltY:0,shelf:{mode:'off',presence:'auto',open:false,visibility:0,hover:0},x:.2,y:.3,z:.4}
 const before={p:ctx.camera.position.toArray(),q:ctx.camera.quaternion.toArray(),c:ctx.cover!.position.toArray()}
 for(let i=0;i<20;i++)runtime.step(ctx)
 const local=group.position.clone().applyMatrix4(ctx.camera.matrixWorldInverse)
 expect(local.x).toBeCloseTo(.2);expect(local.y).toBeCloseTo(.3);expect(local.z).toBeCloseTo(-5.25)
 expect(group.quaternion.angleTo(ctx.camera.quaternion)).toBeLessThan(1e-7)
 expect(group.scale.x).toBeLessThan(.82)
 expect({p:ctx.camera.position.toArray(),q:ctx.camera.quaternion.toArray(),c:ctx.cover!.position.toArray()}).toEqual(before)
})
it('measures visible glyph UVs and row offsets in root units, ignoring canvas padding and invisible rows',()=>{
 const root=new THREE.Group(),first=new THREE.Group(),second=new THREE.Group(),geometry=new THREE.PlaneGeometry(8,4),material=new THREE.ShaderMaterial({uniforms:{uTextMin:{value:.25},uTextMax:{value:.75},uOpacity:{value:1}}})
 const a=new THREE.Mesh(geometry,material),b=new THREE.Mesh(geometry,material.clone());a.userData.lyricUvBounds=b.userData.lyricUvBounds={minY:.4,maxY:.6};first.add(a);second.add(b);second.position.y=2;root.add(first,second);root.scale.setScalar(2.05);root.rotation.set(.4,.2,.1);root.position.set(4,2,3)
 const bounds=new LyricGlyphBounds()
 try{
  expect(bounds.measure(root,[a,b])!.w).toBeCloseTo(4);expect(bounds.measure(root,[a,b])!.h).toBeCloseTo(2.8)
  b.material.uniforms.uOpacity.value=0
  expect(bounds.measure(root,[a,b])!.h).toBeCloseTo(.8)
  b.material.uniforms.uOpacity.value=1;second.visible=false
  expect(bounds.measure(root,[a,b])!.h).toBeCloseTo(.8)
  root.visible=false;expect(bounds.measure(root,[a,b])).toBeNull()
 }finally{geometry.dispose();material.dispose();b.material.dispose()}
})
