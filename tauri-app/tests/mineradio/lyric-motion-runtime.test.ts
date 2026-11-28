import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as THREE from 'three'
import {createLyricMotionRuntime,type LyricMotionData,type LyricMotionFrame} from '@/features/music/mineradio/lyric-motion-upstream'
import {createLyricDisplayRuntime,lyricPresentationDefaults,type LyricMotionStyle} from '@/features/music/mineradio/lyric-display-upstream'
const text=readFileSync('src/features/music/mineradio/source-audit/public__js__modules__02-visual__14-stage-lyrics-rendering.js.txt','utf8'),ast=ts.createSourceFile('lyrics.js',text,ts.ScriptTarget.Latest,true)
const build=readFileSync('src/features/music/mineradio/source-audit/public__js__modules__02-visual__13-lyrics-mesh-build.js.txt','utf8')
const initialize=build.slice(build.indexOf('  var lineStep ='),build.indexOf('  var context = null;'))
const original=ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text==='updateStageLyrics3D')!.getText(ast)
const block=(start:string,end:string)=>original.slice(original.indexOf(start),original.indexOf(end,original.indexOf(start)))
const rng=()=>{let n=17;return()=>{n=(n*1664525+1013904223)>>>0;return n/0x100000000}}
function reference(){
 const preview=block('    if (previewMotionLock) {','    var previewMotionBlend ='),glitch=block('    var glitchAmount =','    var shownProgress ='),progress=block('    var shownProgress =','    var followMix ='),jitter=block('    if (data.textMesh) {','    if (data.glow) {'),root=block('      var breathe =','      if (data.sparks && data.sparkMat)'),particles=block('      if (data.sparks && data.sparkMat)','      return true;'),exit=block('    if (!isFinite(mesh.userData.exitStartY))','    return a < 1;'),singleExit=block('\n    if (singleLineSwap) {','\n    if (!isFinite(mesh.userData.exitStartY))').replace('    return a < 1;','')
 const math=Object.create(Math);math.random=rng()
 return vm.runInNewContext(`const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v));({prepare(group,ctx){const stageLyrics={transitionLineStep:ctx.lineStep||0},payload={mode:ctx.singleLine?'single':'cinema'},normalizeLyricDisplayMode=v=>v,lyricMotionProfile=()=>ctx.motion;${initialize}},step(mesh,data,ctx){const dt=ctx.dt,t=ctx.time,lyricMotion=ctx.motion,isCurrent=ctx.current!==false,previewMotionLock=!!ctx.preview,stageLyrics={beatGlow:ctx.beatGlow||0},beatCam={punch:0,thetaKick:0,phiKick:0,radiusKick:0,rollKick:0,...ctx.camera},beatPulse=ctx.pulse||0,bass=ctx.bass||0,fx={cinemaShake:ctx.shake||0},verticalFloatOn=!previewMotionLock&&ctx.verticalFloat!==false,lyricFloatAmp=verticalFloatOn?(lyricMotion.floatAmp||1):0,skullMouthLyrics=!!ctx.skullMouth,singleLineSwap=!!ctx.singleLine;mesh.userData.age=(mesh.userData.age||0)+dt;let a=Math.min(1,mesh.userData.age/(isCurrent?lyricMotion.enter:lyricMotion.exit));a=a*a*(3-2*a);const lineStepWorld=clampRange(Number(data.lineWorldStep)||lyricMotion.slide,.20,.94),style=mesh.userData.motionStyle||lyricMotion.style,seed=mesh.userData.floatSeed||0;${preview}var previewMotionBlend=previewMotionLock?0:clampRange(Number(mesh.userData.progressPreviewMotionBlend),0,1);${glitch}${progress}${jitter}if(isCurrent){${root}}else if(previewMotionLock){mesh.position.set(Number(mesh.userData.progressPreviewHoldX)||0,Number(mesh.userData.progressPreviewHoldY)||0,Number(mesh.userData.progressPreviewHoldZ)||0);mesh.scale.setScalar(Number(mesh.userData.progressPreviewHoldScale)||1);mesh.rotation.z=Number(mesh.userData.progressPreviewHoldRotationZ)||0;}else{${singleExit}else{${exit}}}return {a,seed,textJitterX,textJitterY,glitchPulse,shownProgress};},particles(data,ctx){const dt=ctx.dt,t=ctx.time,seed=ctx.seed||0,bass=ctx.bass||0,mid=ctx.mid||0,stageLyrics={beatGlow:ctx.beatGlow||0},fx={lyricGlowParticles:ctx.particles};function getLyricSparkOpacity(data){return data.sparkMat.uniforms.uOpacity.value;}${particles}}})`,{Math:math}) as ReturnType<typeof createLyricMotionRuntime>
}
function fixture(){
 const mesh=new THREE.Group();mesh.position.set(0,.2,1.46);mesh.userData={age:0,floatSeed:.41,targetLyricProgress:.8,enterDirection:-1,exitDirection:1}
 const textMat=new THREE.ShaderMaterial({uniforms:{uGlitchBurst:{value:0},uGlitchSeed:{value:0},uProgress:{value:.1}}}),sparkMat=new THREE.ShaderMaterial({uniforms:{uOpacity:{value:.2}}})
 const geometry=new THREE.BufferGeometry(),basePositions=new Float32Array(48).map((_,i)=>i*.01)
 geometry.setAttribute('position',new THREE.BufferAttribute(basePositions.slice(),3))
 const data:LyricMotionData={textMat,textMesh:new THREE.Group(),readability:new THREE.Group(),context:new THREE.Group(),sparkMat,sparks:new THREE.Points(geometry,sparkMat),basePositions}
 return {mesh,data,dispose(){textMat.dispose();sparkMat.dispose();geometry.dispose()}}
}
function signature(f:ReturnType<typeof fixture>){return {position:f.mesh.position.toArray(),scale:f.mesh.scale.toArray(),rotation:f.mesh.rotation.toArray(),state:{...f.mesh.userData},textPosition:f.data.textMesh!.position.toArray(),readabilityPosition:f.data.readability!.position.toArray(),uniforms:Object.fromEntries(Object.entries(f.data.textMat.uniforms).map(([key,v])=>[key,v.value])),sparks:[...f.data.sparks!.geometry.getAttribute('position').array],sparkRotation:f.data.sparks!.rotation.toArray(),sparkVisible:f.data.sparks!.visible}}
const frame=(style:LyricMotionStyle):LyricMotionFrame=>({dt:1/60,time:0,motion:createLyricDisplayRuntime({...lyricPresentationDefaults,lyricMotionStyle:style}).motion(),pulse:0,bass:0,shake:.5,beatGlow:0})
it.each<LyricMotionStyle>(['glass','smooth','float','quick','shine','glitch'])('matches original %s progress, jitter, entry/exit, preview and sparks for 180 frames',style=>{
 const expected=fixture(),actual=fixture(),runtime=createLyricMotionRuntime(rng()),source=reference()
 try{
  const init={motion:frame(style).motion,lineStep:style==='float'?-1:1,singleLine:style==='quick'}
  source.prepare(expected.mesh,init);runtime.prepare(actual.mesh,init)
  expected.mesh.userData.targetLyricProgress=.8;actual.mesh.userData.targetLyricProgress=.8
  expect(signature(actual)).toEqual(signature(expected))
  for(let i=0;i<180;i++){
   const ctx={...frame(style),time:i/60,pulse:i%15<2?.9:0,bass:i%15<2?.8:.1,beatGlow:.4,preview:i>60&&i<75,verticalFloat:i<125,skullMouth:i>95&&i<115,singleLine:i<30,current:i<150,camera:{punch:.2,radiusKick:.02,rollKick:.003,thetaKick:.002,phiKick:.004}}
   ctx.motion={...ctx.motion,glitchCameraBind:i<90}
   if(i===150){expected.mesh.userData.age=0;actual.mesh.userData.age=0}
   const result=runtime.step(actual.mesh,actual.data,ctx),want=source.step(expected.mesh,expected.data,ctx)
   expect(result).toEqual(want)
   const dust={dt:ctx.dt,time:ctx.time,seed:result.seed,bass:ctx.bass,mid:.3,beatGlow:ctx.beatGlow,particles:i<150}
   if(ctx.current){runtime.particles(actual.data,dust);source.particles(expected.data,dust)}
   expect(signature(actual)).toEqual(signature(expected))
  }
 }finally{actual.dispose();expected.dispose()}
})
it('keeps beat-bound glitch quiet without a drive and retains original burst/hold after a hit',()=>{
 const runtime=createLyricMotionRuntime(()=>.4),f=fixture(),ctx=frame('glitch')
 try{
  for(let i=0;i<180;i++)expect(runtime.step(f.mesh,f.data,{...ctx,time:i/60}).glitchPulse).toBe(0)
  expect(runtime.step(f.mesh,f.data,{...ctx,time:3,pulse:1}).glitchPulse).toBeGreaterThan(.5)
  expect(f.mesh.userData.glitchHold).toBeGreaterThan(0)
  const held=runtime.step(f.mesh,f.data,{...ctx,time:3.016,pulse:.6})
  expect(held.glitchPulse).toBeGreaterThan(0)
 }finally{f.dispose()}
})
it('disables vertical oscillation without disabling shader glitch or progress',()=>{
 const runtime=createLyricMotionRuntime(()=>.4),f=fixture(),ctx={...frame('glitch'),verticalFloat:false,pulse:1}
 try{
  for(let i=0;i<360;i++)runtime.step(f.mesh,f.data,{...ctx,time:i/60})
  const y=f.mesh.position.y,z=f.mesh.position.z
  for(let i=360;i<480;i++)runtime.step(f.mesh,f.data,{...ctx,time:i/60})
  expect(f.mesh.position.y).toBeCloseTo(y,9);expect(f.mesh.position.z).toBeCloseTo(z,9)
  expect(f.data.textMat.uniforms.uProgress.value).toBeGreaterThan(.79)
  expect(f.data.textMat.uniforms.uGlitchBurst.value).toBeGreaterThan(0)
 }finally{f.dispose()}
})
it('uses exact native karaoke progress and original fast catch-up for a large progress jump',()=>{
 const runtime=createLyricMotionRuntime(),f=fixture(),ctx=frame('glass')
 try{
  runtime.step(f.mesh,f.data,ctx)
  expect(f.data.textMat.uniforms.uProgress.value).toBeGreaterThanOrEqual(.1+(.8-.1)*.52)
  f.mesh.userData.nativeKaraokeProgress=true;f.mesh.userData.targetLyricProgress=.92
  runtime.step(f.mesh,f.data,{...ctx,time:.016})
  expect(f.data.textMat.uniforms.uProgress.value).toBe(.92)
 }finally{f.dispose()}
})

it('retains the original single-line exit velocity and scale',()=>{
 const f=fixture(),runtime=createLyricMotionRuntime(),ctx={...frame('glass'),dt:.05,time:1,current:false,singleLine:true}
 try{
  const result=runtime.step(f.mesh,f.data,ctx)
  expect(f.mesh.position.z).toBeCloseTo(1.46-.05*.26)
  expect(f.mesh.position.y).toBeCloseTo(.2+.05*.08)
  expect(f.mesh.scale.x).toBeCloseTo(.98-result.a*.06)
 }finally{f.dispose()}
})
