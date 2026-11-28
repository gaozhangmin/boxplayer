import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as THREE from 'three'
import {createLyricGlowRuntime,type LyricGlowState} from '@/features/music/mineradio/lyric-glow-upstream'
const text=readFileSync('src/features/music/mineradio/source-audit/public__js__modules__02-visual__14-stage-lyrics-rendering.js.txt','utf8')
const palette=readFileSync('src/features/music/mineradio/source-audit/public__js__modules__02-visual__07-lyrics-palette-text-utils.js.txt','utf8')
function block(start:string,end:string){return text.slice(text.indexOf(start),text.indexOf(end,text.indexOf(start)))}
function reference(){
 const energy=block('  var lyricGlowStrength =','  var layoutScale ='),follow=block('    if (data.glow) {','    var opacity = 0;'),layers=block('      if (data.textMat && data.textMat.uniforms.uSolar) {','      var breathe =')
 const ast=ts.createSourceFile('palette.js',palette,ts.ScriptTarget.Latest,true)
 const helpers=['getLyricSparkOpacity','setLyricSparkOpacity','getLyricSparkSize','setLyricSparkSize','setLyricSparkColor'].map(name=>ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name)!.getText(ast)).join('\n')
 return vm.runInNewContext(`const stageLyrics={beatGlow:0,highBloom:0,glowFollowX:0,glowFollowY:0,glowFollowRoll:0},clamp01=v=>Math.max(0,Math.min(1,v)),clampRange=(v,a,b)=>Math.max(a,Math.min(b,v)),SKULL_PRESET_INDEX=6,SONIC_PRESET_INDEX=7;${helpers}function updateLyricStarRiver(){}({step(ctx){const t=ctx.time,dt=.016,fx={lyricGlow:ctx.strength>0,lyricGlowStrength:ctx.strength,lyricGlowBeat:ctx.followBeat,preset:ctx.preset},lyricSunEnergy=ctx.sunEnergy||0,beatPulse=ctx.pulse||0,beatCam={punch:0,radiusKick:0,thetaKick:0,phiKick:0,rollKick:0,...ctx.camera},skullBeatFlash=ctx.skullFlash||0;${energy}return {...stageLyrics}},apply(data,ctx){const t=ctx.time,seed=ctx.seed||0,fx={lyricGlowBeat:ctx.followBeat,lyricGlowParticles:ctx.particles},lyricGlowStrength=ctx.strength,glowDrive=Math.min(1.7,Math.max(0,lyricGlowStrength/.50)),shelfDetailOpen=ctx.shelfOpen,shelfDetailLyricDim=ctx.shelfDim,shelfDetailLyricProfile={glowCap:ctx.glowCap},lyricMotion={glowLift:ctx.glowLift||1},style=ctx.style,bass=ctx.bass||0,glowX=stageLyrics.glowFollowX,glowY=stageLyrics.glowFollowY,glowRoll=stageLyrics.glowFollowRoll,textJitterX=ctx.jitterX||0,textJitterY=ctx.jitterY||0,lyricSunColor=ctx.colors.sun,lyricSunHotColor=ctx.colors.hot,lyricStageGlowThreeColor=()=>ctx.colors.glow;let solar=stageLyrics.highBloom*shelfDetailLyricDim;${follow}\n${layers}}})`) as ReturnType<typeof createLyricGlowRuntime>
}
function materialData(){return{textMat:new THREE.ShaderMaterial({uniforms:{uSolar:{value:0}}}),glowMat:new THREE.MeshBasicMaterial({opacity:0}),sunMat:new THREE.MeshBasicMaterial({opacity:0}),sparkMat:new THREE.ShaderMaterial({uniforms:{uOpacity:{value:0},uSize:{value:.052},uColor:{value:new THREE.Color()}}}),sun:new THREE.Group(),glow:new THREE.Group(),sparks:new THREE.Group()}}
function signature(data:ReturnType<typeof materialData>){return{solar:data.textMat.uniforms.uSolar.value,glow:data.glowMat.opacity,sun:data.sunMat.opacity,spark:data.sparkMat.uniforms.uOpacity.value,size:data.sparkMat.uniforms.uSize.value,glowColor:data.glowMat.color.toArray(),sunColor:data.sunMat.color.toArray(),sparkColor:data.sparkMat.uniforms.uColor.value.toArray(),sunPosition:data.sun.position.toArray(),sunScale:data.sun.scale.toArray(),sunRotation:data.sun.rotation.z,glowPosition:data.glow.position.toArray(),sparkPosition:data.sparks.position.toArray(),sparkRotation:data.sparks.rotation.toArray()}}
const colors={glow:new THREE.Color('#008aff'),sun:new THREE.Color('#66aaff'),hot:new THREE.Color('#ddeeff')}
it.each([0,6,7])('matches original sunlight/beat response and light-layer easing for preset %s',preset=>{
 const source=reference(),runtime=createLyricGlowRuntime(),actual=materialData(),expected=materialData()
 try{
  for(let i=0;i<120;i++){
   const ctx={time:i/60,strength:.5,followBeat:i<80,pulse:i%20===0?.7:0,sunEnergy:i>30?.8:0,preset,skullFlash:.2,camera:{punch:.1,radiusKick:.05,thetaKick:.002,phiKick:.003,rollKick:-.001}}
   expect(runtime.step(ctx)).toEqual(source.step(ctx))
   const layer={jitterX:Math.sin(i)*.03,jitterY:.02,time:ctx.time,seed:7,strength:ctx.strength,followBeat:ctx.followBeat,particles:true,shelfOpen:i>100,shelfDim:i>100?.24:1,glowCap:i>100?.07:1,glowLift:1.2,style:'shine',bass:.3,colors}
   runtime.apply(actual,layer);source.apply(expected,layer)
   expect(signature(actual)).toEqual(signature(expected))
  }
 }finally{for(const data of[actual,expected])for(const mat of[data.textMat,data.glowMat,data.sunMat,data.sparkMat])mat.dispose()}
})
it('accepts one shared stage light state without advancing a second row envelope',()=>{
 const state:LyricGlowState={beatGlow:.4,highBloom:.8,glowFollowX:.1,glowFollowY:.2,glowFollowRoll:0},runtime=createLyricGlowRuntime(),data=materialData()
 try{
  runtime.apply(data,{state,time:1,seed:0,strength:.5,followBeat:false,particles:false,shelfOpen:false,shelfDim:1,glowCap:1,style:'smooth',bass:.2,colors})
  expect(data.textMat.uniforms.uSolar.value).toBeCloseTo(.8*.12)
  expect(state.highBloom).toBe(.8)
 }finally{for(const mat of[data.textMat,data.glowMat,data.sunMat,data.sparkMat])mat.dispose()}
})
