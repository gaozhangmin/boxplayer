import {expect,it} from 'vitest'
import * as THREE from 'three'
import ts from 'typescript'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {createLyricQualityRuntime,type LyricQualityHost,type LyricQualityRuntime} from '@/features/music/mineradio/lyric-quality-upstream'
import {createLyricTextureRuntime,type LyricEffectMask} from '@/features/music/mineradio/lyric-textures-upstream'
import {createLyricMaskLayout} from '@/features/music/mineradio/lyric-display-upstream'
import type {LyricTrackData,LyricTrackRow} from '@/features/music/mineradio/lyric-rows-upstream'

function reference(host:LyricQualityHost,lookup:(mask:unknown)=>LyricTrackRow){
 const source=(name:string)=>ts.createSourceFile(name,readFileSync('src/features/music/mineradio/source-audit/public__js__modules__02-visual__'+name+'.js.txt','utf8'),ts.ScriptTarget.Latest,true)
 const row=source('12-lyrics-row-layers'),river=source('03-lyrics-star-river')
 const fns=row.statements.filter(ts.isFunctionDeclaration),start=fns.findIndex(n=>n.name?.text==='lyricQualityNowMs'),end=fns.findIndex(n=>n.name?.text==='finalizeLyricQualitySelectionFrame')
 const state=row.statements.find(n=>ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(row)==='lyricQualityState'))!.getText(row)
 const dispose=river.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text==='disposeOwnedLyricTexture')!.getText(river)
 return vm.runInNewContext(`const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v)),performance={now:host.now},window={},navigator={scheduling:{isInputPending:host.inputPending}};
 const setTimeout=host.setTimeout,clearTimeout=host.clearTimeout,requestIdleCallback=host.requestIdleCallback,cancelIdleCallback=host.cancelIdleCallback,lyricTextureClarityScale=host.tier,lyricQualityPoolBudgetBytes=host.budget,lyricQualityMaxResidentRows=host.maxRows,lyricQualityTargetMetrics=host.target,isProgressDragPreviewActive=host.preview,consumeLyricRenderUploadFrameBudget=host.consume;
 const makeLyricQualityTexture=(mask,tier)=>host.build(lookup(mask),tier);
 ${state}${dispose}${fns.slice(start,end+1).map(n=>n.getText(row)).join('\n')}
 ({tier:host.tier,begin:beginLyricQualitySelectionFrame,register:registerLyricQualityCandidates,registerCommit:registerLyricQualityCommitCandidate,finalize:finalizeLyricQualitySelectionFrame,release:releaseLyricRowQuality,commit:commitLyricRowQuality,currentMap:lyricQualityCurrentMap,invalid:invalidateLyricQualityTextures,deferred:()=>lyricQualityState.deferFinalize,stats(){updateLyricQualityStats(host.tier());return {...window.__mineradioLyricQualityStats}},clear(){invalidateLyricQualityTextures('clear-stage-lyrics',{release:true});beginLyricQualitySelectionFrame(false)}})`,{host,lookup}) as LyricQualityRuntime
}
function fixture(original=false){
 let now=1000,tier=4,preview=false,confirm=true,id=0,remaining=1
 const jobs=new Map<number,{due:number;run:()=>void}>(),built:THREE.Texture[]=[],uploads:THREE.Texture[]=[]
 const schedule=(run:()=>void,delay=0)=>{jobs.set(++id,{due:now+delay,run});return id}
 const fontCss=(size:number,weight=900)=>`${weight} ${size}px sans-serif`
 const typography=createLyricMaskLayout({createCanvas:()=>document.createElement('canvas'),createContext:()=>document.createElement('canvas').getContext('2d')!,fontCss,weight:900,letterSpacing:0,lineHeightFactor:1.12,contextSpread:1})
 const raster=createLyricTextureRuntime(THREE,{createCanvas:()=>document.createElement('canvas'),fontCss,weight:900,lineHeightFactor:1.12,glowColor:new THREE.Color('#fff'),fill:typography.draw,stroke:typography.stroke,measure:typography.measureText,seed:typography.seed,stone:typography.stone,renderer:{domElement:{width:1280},capabilities:{isWebGL2:true,maxTextureSize:4096,getMaxAnisotropy:()=>8}}})
 const masks=new Map<unknown,LyricTrackRow>()
 const rows=Array.from({length:12},(_,i)=>{
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=192
  const base=new THREE.CanvasTexture(canvas),mat=new THREE.ShaderMaterial({uniforms:{uMap:{value:base}}}),mesh=new THREE.Mesh(new THREE.PlaneGeometry(6.1,1),mat)
  const mask:LyricEffectMask={texture:base,width:1024,height:192,logicalWidth:2048,logicalHeight:384,fontSize:64,logicalFontSize:128,lineHeight:70,logicalLineHeight:140,lineY0:120,logicalLineY0:240,textWidth:400,activeTextWidth:400,lines:[`Line ${i}`],entries:[{text:`Line ${i}`}],activeLine:0,fitScaleX:1,rasterScale:.5}
  const row:LyricTrackRow={mesh,mat,ready:true,lineIndex:i,virtualIndex:i,isPrimary:true,isTranslation:false,targetAlpha:1,fontScale:1,lineMask:mask,lineWorldW:6.1,baseLineTexture:base,renderLineUploaded:true}
  masks.set(mask,row);return row
 })
 const data:LyricTrackData={rowLayers:rows,displayMode:'cinema',usesTrack:true,trackPersistent:true,trackScrollPrimed:true,trackScrollOffset:3,lineWorldStep:.4,translationLineStepWorld:.4,trackVisibleRadius:3,renderInitialTextReady:true,trackTargetLineIndex:3,trackTargetVirtualIndex:3}
 const host:LyricQualityHost={now:()=>now,tier:()=>tier,budget:t=>raster.budget(t),maxRows:()=>raster.maxRows(),target:(mask,t)=>raster.target(mask,t),build:(row,t)=>{
  const target=raster.target(row.lineMask,t);if(!target)return null
  const canvas=document.createElement('canvas');canvas.width=target.width;canvas.height=target.height
  const texture=new THREE.CanvasTexture(canvas);texture.userData.__mineradioLyricOwned=true;built.push(texture)
  return {texture,tier:t,width:target.width,height:target.height,bytes:target.bytes,key:`${t}x|${target.width}x${target.height}|0`}
 },upload:texture=>{uploads.push(texture);return confirm},consume:()=>{if(!remaining)return false;remaining--;return true},preview:()=>preview,inputPending:()=>false,setTimeout:schedule,clearTimeout:handle=>jobs.delete(handle),requestIdleCallback:callback=>schedule(()=>callback({didTimeout:false,timeRemaining:()=>8})),cancelIdleCallback:handle=>jobs.delete(handle)}
 const runtime=original?reference(host,mask=>masks.get(mask)!):createLyricQualityRuntime(host)
 const frame=(center=3,deferred=false)=>{
  remaining=1;runtime.begin(deferred);runtime.register(data,rows.map(row=>({row,priority:row.lineIndex===center?10:24+Math.abs(row.lineIndex-center),hotMs:1100})),tier,0,preview)
  if(!deferred)runtime.finalize()
 }
 const run=()=>{const next=[...jobs].filter(([,job])=>job.due<=now).sort((a,b)=>a[1].due-b[1].due)[0];if(next){jobs.delete(next[0]);next[1].run();return true}return false}
 return {runtime,data,rows,jobs,built,uploads,frame,run,host,advance:(ms:number)=>{now+=ms},tier:(value:number)=>{tier=value},preview:(value:boolean)=>{preview=value},confirm:(value:boolean)=>{confirm=value},signature:()=>({stats:runtime.stats(),jobs:jobs.size,rows:rows.map(row=>({map:row.mat.uniforms.uMap.value===row.baseLineTexture?'base':row.mat.uniforms.uMap.value?.image.width,quality:row.qualityTier,pending:row.qualityPendingTier,bytes:row.qualityBytes,pendingBytes:row.qualityPendingBytes,wanted:row.qualityWanted,queued:row.qualityQueuedKey,fallback:row.qualityFallbackUntil}))}),dispose(){runtime.clear();for(const row of rows){row.baseLineTexture!.dispose();row.mat.dispose();(row.mesh as THREE.Mesh).geometry.dispose()}}}
}
it('matches original pool selection, generations, queue timing and atomic tier transitions across 100 frames',()=>{
 const actual=fixture(),expected=fixture(true)
 try{
  for(let i=0;i<100;i++){
   if(i===35)for(const f of[actual,expected]){f.tier(2);f.runtime.invalid('quality-switch')}
   if(i===80)for(const f of[actual,expected]){f.tier(1);f.runtime.invalid('quality-switch')}
   for(const f of[actual,expected]){
    f.preview(i>=20&&i<25);f.advance(1000/30);f.frame(i<50?3:7);f.run()
    const pending=f.rows.find(row=>row.qualityPendingTexture)
    if(pending&&f.host.consume())f.runtime.commit(pending)
   }
   expect(actual.signature()).toEqual(expected.signature())
   expect(actual.rows.filter(row=>row.qualityPendingTexture).length).toBeLessThanOrEqual(1)
  }
  expect(actual.built.length).toBeGreaterThan(0);expect(actual.runtime.stats().bytes).toBe(0)
 }finally{actual.dispose();expected.dispose()}
})
it('keeps the current map until upload is confirmed and releases pending maps/jobs on clear',()=>{
 const f=fixture()
 try{
  f.frame();f.run();const row=f.rows.find(r=>r.qualityPendingTexture)!,pending=row.qualityPendingTexture!,base=row.mat.uniforms.uMap.value
  expect(row.lineIndex).toBe(3);f.confirm(false);expect(f.runtime.commit(row)).toBe(false)
  expect(row.mat.uniforms.uMap.value).toBe(base);expect(row.qualityPendingTexture).toBe(pending)
  f.confirm(true);expect(f.runtime.commit(row)).toBe(true);expect(row.mat.uniforms.uMap.value).toBe(pending)
  f.advance(40);f.frame();f.run();f.runtime.clear()
  expect(f.jobs.size).toBe(0);expect(f.runtime.stats().bytes).toBe(0)
  expect(f.rows.every(r=>r.mat.uniforms.uMap.value===r.baseLineTexture)).toBe(true)
  expect(f.built.every(t=>t.userData.__mineradioDisposed)).toBe(true)
 }finally{f.dispose()}
})
it('defers raster builds during preview and cancels the owner generation before stale jobs can build',()=>{
 const f=fixture()
 try{
  f.frame();f.preview(true);f.run();expect(f.built).toHaveLength(0)
  f.runtime.disposeOwner(f.data);f.preview(false);f.advance(1000)
  while(f.run()){ /* drain only already due fixture callbacks */ }
  expect(f.built).toHaveLength(0);expect(f.runtime.stats().pending).toBe(0)
 }finally{f.dispose()}
})

it('uses the same admission token for deferred quality commits and restores base on disposal',()=>{
 const f=fixture()
 try{
  f.frame();f.run();const row=f.rows.find(r=>r.qualityPendingTexture)!,pending=row.qualityPendingTexture
  f.frame(3,true);f.runtime.registerCommit(f.data,row,10)
  expect(f.runtime.deferred()).toBe(true);expect(row.mat.uniforms.uMap.value).toBe(row.baseLineTexture)
  f.runtime.finalize();expect(row.mat.uniforms.uMap.value).toBe(pending);expect(f.host.consume()).toBe(false)
 }finally{f.dispose()}
})
