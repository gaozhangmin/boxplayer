import {expect,it,vi} from 'vitest'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'
import * as THREE from 'three'
import {createLyricRowTrack,lyricRowLogicalWorldWidth,lyricBackdropCoverStrength,type LyricTrackData,type LyricTrackRow} from '@/features/music/mineradio/lyric-rows-upstream'
import {createLyricDisplayRuntime,lyricPresentationDefaults,type LyricDisplayMode} from '@/features/music/mineradio/lyric-display-upstream'
const source=(name:string)=>{const text=readFileSync(`src/features/music/mineradio/source-audit/public__js__modules__02-visual__${name}.js.txt`,'utf8');return ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true)}
const rowsSource=source('12-lyrics-row-layers'),stageSource=source('14-stage-lyrics-rendering')
const fn=(ast:ts.SourceFile,name:string)=>ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name)!.getText(ast)
const lines=Array.from({length:50},(_,i)=>({time:i*4,text:`Line ${i}`,translation:i%2?undefined:`Translation ${i}`}))
function reference(fx:typeof lyricPresentationDefaults,display:ReturnType<typeof createLyricDisplayRuntime>,limited=false){
 let now=0
 const helpers=['lyricBackgroundAdaptStrengthValue','lyricBackdropAdaptActive','lyricReadabilityColorForBrightBackdrop','setLyricTextureMaterialOpacity','getLyricTextureMaterialOpacity','setLyricTextureMaterialColor','lyricRowVirtualIndex','lyricLayerVirtualIndex','lyricTrackLineStepWorld','lyricTranslationLineStepWorld','lyricTranslationAnchoredY','lyricLineAllowedForDisplayMode','lyricNearestPrimaryLineIndexForVirtual','lyricViewportSafeMarginPx','lyricViewportFitRatio','lyricRowLogicalWorldWidth','lyricRowLiveViewportScale']
 const stageBody=fn(stageSource,'updateStageLyrics3D')
 const stageBlock=(a:string,b:string)=>stageBody.slice(stageBody.indexOf(a),stageBody.indexOf(b,stageBody.indexOf(a)))
 const profile=stageBlock('  var shelfDetailLyricProfile =','  var shelfLyricAvoid ='),opacity=stageBlock('      var lyricOpacityTarget =','      if (data.textMat) data.textMat.uniforms.uOpacity.value = opacity;'),intro=stageBlock('      var contextIntro =','      if (data.contextMat) {')
 const budget=limited?`const lyricRenderUploadFrameBudget={frame:0,remaining:1,consumed:0,maxConsumed:0};function beginLyricQualitySelectionFrame(){}${fn(rowsSource,'resetLyricRenderUploadFrameBudget')}${fn(rowsSource,'consumeLyricRenderUploadFrameBudget')}`:'function consumeLyricRenderUploadFrameBudget(){return true;}'
 const instance=vm.runInNewContext(`const lyricViewportFitLeft=new THREE.Vector3(),lyricViewportFitRight=new THREE.Vector3(),clampRange=(v,a,b)=>Math.max(a,Math.min(b,v)),lyricVerticalFloatEnabled=()=>fx.lyricVerticalFloat!==false,performance={now:now},lyricQualityState={deferFinalize:false};let camera=null;let lyricReadabilityLightColor=null,lyricReadabilityDarkColor=null,lyricReadabilityMixColor=null;const lyricTextureClarityScale=()=>1,isProgressDragPreviewActive=()=>false;function registerLyricQualityCandidates(){}function finalizeLyricQualitySelectionFrame(){}function updateLyricQualityStats(){}${budget}${helpers.map(n=>fn(rowsSource,n)).join('\n')}${fn(stageSource,'stageLyricResidentDisplayedScrollOffset')}${fn(rowsSource,'updateLyricRowLayers')}({opacity(data,open,skull,age){const shelfDetailOpen=open,skullShelfDetailOpen=skull,mesh={userData:{age}};let opacity=0;${profile}${opacity}${intro}return {opacity,readability:shelfDetailLyricProfile.readability,contextIntro};},metrics(base){return {line:lyricTrackLineStepWorld({height:1,lineHeight:base},1),translation:lyricTranslationLineStepWorld({height:1,lineHeight:base},1)};},step(data,opts,view){camera=view.camera;if(limited)resetLyricRenderUploadFrameBudget();updateLyricRowLayers(data,opts);return {offset:data.trackScrollOffset,presentationLine:data.trackPresentationLineIndex}}})`,{THREE,fx,fxDefaults:lyricPresentationDefaults,limited,lyricsLines:lines,document:{documentElement:{clientWidth:1200}},window:{innerWidth:1200},now:()=>now,...display.rowFunctions()}) as ReturnType<typeof createLyricRowTrack>
 return {runtime:instance,setNow:(value:number)=>{now=value}}
}
function fixture(mode:LyricDisplayMode,display:ReturnType<typeof createLyricDisplayRuntime>){
 const root=new THREE.Group(),rows:LyricTrackRow[]=[]
 for(let line=0;line<14;line++)for(const translation of[false,true]){
  if(translation&&!lines[line].translation)continue
  const mat=new THREE.ShaderMaterial({uniforms:{uOpacity:{value:0},uProgress:{value:0},uActiveMix:{value:line===3&&!translation?1:0},uSolar:{value:.2},uGlitchBurst:{value:0}}}),geometry=new THREE.PlaneGeometry(6.1,1),mesh=new THREE.Mesh(geometry,mat)
  const virtual=translation?display.rowFunctions().lyricTranslationVirtualIndex(line):display.virtual(line),delta=virtual-display.virtual(3)
  mesh.position.set(0,-delta*.43,.055-Math.pow(Math.min(5.5,Math.abs(delta)),1.06)*.145);root.add(mesh)
  rows.push({mesh,viewportMesh:mesh,mat,ready:true,virtualIndex:virtual,lineIndex:line,parentIndex:translation?line:undefined,parentRole:line===3?'current':'context',isPrimary:!translation,isTranslation:translation,targetAlpha:translation?.6:.8,fontScale:1,rasterScale:1,lineMask:{width:2048,textWidth:1300,activeTextWidth:1300},lineWorldW:6.1,...{renderLineUploaded:true,renderReadabilityUploaded:true,renderGlowUploaded:true}})
 }
 const data:LyricTrackData={rowLayers:rows,displayMode:mode,usesTrack:mode!=='single',trackPersistent:mode!=='single',trackScrollPrimed:false,trackScrollOffset:NaN,lineWorldStep:.43,translationLineStepWorld:.4,trackVisibleRadius:4,renderInitialTextReady:true,trackTargetLineIndex:3,trackTargetVirtualIndex:display.virtual(3)}
 return {root,data,dispose(){for(const row of rows){(row.mesh as THREE.Mesh).geometry.dispose();row.mat.dispose()}}}
}
const state=(f:ReturnType<typeof fixture>)=>({offset:f.data.trackScrollOffset,presentation:f.data.trackPresentationLineIndex,corridor:f.data.trackPreviewCorridorActive,rows:f.data.rowLayers.map(row=>({position:row.mesh.position.toArray(),scale:row.mesh.scale.toArray(),visible:row.mesh.visible,order:row.mesh.renderOrder,isActive:row.isActive,uniforms:Object.fromEntries(Object.entries(row.mat.uniforms).map(([k,v])=>[k,v.value]))}))})
it.each<LyricDisplayMode>(['single','dual','triple','cinema','custom'])('matches complete source numeric transforms, alpha, progress and scroll for %s over 180 frames',mode=>{
 const fx={...lyricPresentationDefaults,lyricDisplayMode:mode,lyricCustomLineCount:7},display=createLyricDisplayRuntime(fx,lines),actual=fixture(mode,display),expected=fixture(mode,display),runtime=createLyricRowTrack(THREE,fx,lines,display),source=reference(fx,display),camera=new THREE.PerspectiveCamera(58,1.5,.1,90)
 camera.position.set(0,0,12);camera.lookAt(0,0,0);camera.updateMatrixWorld(true)
 try{
  expect(runtime.metrics(.43)).toEqual(source.runtime.metrics(.43))
  for(let i=0;i<180;i++){
   const index=i<60?3:i<120?5:8,context={now:i/60*1000,viewportWidth:1200,camera},opts={opacity:i>145?.38:.96,contextIntro:1,shownProgress:(i%60)/60,contextDrift:.03,style:'glass',time:i/60,seed:.4,renderBase:i>145?24:260,previewMotionLock:i>115&&i<150,jitterX:.003,jitterY:.002,glitchPulse:i%25===0?.7:0,deltaTime:1/60,ease:.135,targetLineIndex:index,targetVirtualIndex:display.virtual(index)}
   actual.data.trackTargetLineIndex=expected.data.trackTargetLineIndex=index;actual.data.trackTargetVirtualIndex=expected.data.trackTargetVirtualIndex=display.virtual(index)
   source.setNow(context.now)
   expect(runtime.step(actual.data,opts,context)).toEqual(source.runtime.step(expected.data,opts,context))
   expect(state(actual)).toEqual(state(expected))
  }
 }finally{actual.dispose();expected.dispose()}
})
it('uses the original spread/translation metrics and expands logical canvases instead of squeezing long rows',()=>{
 const plain={...lyricPresentationDefaults,lyricTranslationMode:'off' as const},translated={...lyricPresentationDefaults,lyricTranslationMode:'multi' as const},display=createLyricDisplayRuntime(plain,lines),runtime=createLyricRowTrack(THREE,plain,lines,display)
 expect(runtime.metrics(.43).line).toBeCloseTo(.43*(1+(plain.lyricContextSpread-1)*.32))
 const translatedRuntime=createLyricRowTrack(THREE,translated,lines,createLyricDisplayRuntime(translated,lines))
 expect(translatedRuntime.metrics(.43).translation).toBeCloseTo(.43*1.04)
 expect(lyricRowLogicalWorldWidth({width:2048},6.1)).toBe(6.1)
 expect(lyricRowLogicalWorldWidth({logicalWidth:4096},6.1)).toBe(12.2)
 expect(lyricRowLogicalWorldWidth({logicalWidth:20000},6.1)).toBeCloseTo(18.3)
})
it('does not reveal a row with no actual glyph material readiness',()=>{
 const fx={...lyricPresentationDefaults},display=createLyricDisplayRuntime(fx,lines),f=fixture('cinema',display),runtime=createLyricRowTrack(THREE,fx,lines,display)
 try{
  for(const row of f.data.rowLayers)row.ready=false
  f.data.renderInitialTextReady=false
  runtime.step(f.data,{opacity:1,shownProgress:.5,contextDrift:0,style:'glass',time:0,seed:0,renderBase:260,deltaTime:1/60,ease:.135,targetLineIndex:3,targetVirtualIndex:display.virtual(3)},{now:0,viewportWidth:0,camera:null})
  expect(f.data.rowLayers.every(row=>!row.mesh.visible&&row.mat.uniforms.uOpacity.value===0)).toBe(true)
 }finally{f.dispose()}
})

it('matches original global opacity, shelf dimming and context introduction',()=>{
 const fx={...lyricPresentationDefaults},display=createLyricDisplayRuntime(fx,lines),actual=fixture('cinema',display),expected=fixture('cinema',display),runtime=createLyricRowTrack(THREE,fx,lines,display),source=reference(fx,display)
 try{
  for(let i=0;i<180;i++)expect(runtime.opacity(actual.data,i>50&&i<130,i>90,i/60)).toEqual(source.runtime.opacity(expected.data,i>50&&i<130,i>90,i/60))
 }finally{actual.dispose();expected.dispose()}
})

it('stops per-row camera projection when live viewport fit is disabled',()=>{
 const fx={...lyricPresentationDefaults},display=createLyricDisplayRuntime(fx,lines),f=fixture('cinema',display),runtime=createLyricRowTrack(THREE,fx,lines,display),camera=new THREE.PerspectiveCamera(58,1.5,.1,90)
 camera.position.z=12;camera.updateMatrixWorld(true)
 const project=vi.spyOn(THREE.Object3D.prototype,'localToWorld')
 const opts={opacity:1,shownProgress:.5,contextDrift:0,style:'glass',time:0,seed:0,renderBase:260,deltaTime:1/60,ease:.135,targetLineIndex:3,targetVirtualIndex:display.virtual(3)},view={now:0,viewportWidth:1200,camera}
 try{
  runtime.step(f.data,opts,view);expect(project).toHaveBeenCalled()
  project.mockClear();fx.lyricLiveViewportFit=false
  runtime.step(f.data,opts,view);expect(project).not.toHaveBeenCalled()
 }finally{project.mockRestore();f.dispose()}
})

it('matches original same-parent readability and glow motion, visibility and alpha through active/translation/preview switches',()=>{
 const fx={...lyricPresentationDefaults},display=createLyricDisplayRuntime(fx,lines),actual=fixture('cinema',display),expected=fixture('cinema',display),runtime=createLyricRowTrack(THREE,fx,lines,display),original=reference(fx,display)
 const addPeers=(f:ReturnType<typeof fixture>)=>{for(const row of f.data.rowLayers){
  row.readabilityReady=true;row.glowReady=true
  row.readabilityMat=new THREE.MeshBasicMaterial({transparent:true,opacity:0});row.glowMat=new THREE.MeshBasicMaterial({transparent:true,opacity:0})
  row.readability=new THREE.Mesh(new THREE.PlaneGeometry(6.1,1),row.readabilityMat);row.glow=new THREE.Mesh(new THREE.PlaneGeometry(6.1,1),row.glowMat)
  f.root.add(row.readability,row.glow)
  Object.assign(row,{renderLineUploaded:true,renderReadabilityUploaded:true,renderGlowUploaded:true})
 }}
 const peerState=(f:ReturnType<typeof fixture>)=>f.data.rowLayers.map(r=>({read:{position:r.readability!.position.toArray(),scale:r.readability!.scale.toArray(),visible:r.readability!.visible,order:r.readability!.renderOrder,color:(r.readabilityMat instanceof THREE.ShaderMaterial?r.readabilityMat.uniforms.uColor.value:r.readabilityMat!.color).toArray(),opacity:r.readabilityMat!.opacity},glow:{position:r.glow!.position.toArray(),scale:r.glow!.scale.toArray(),visible:r.glow!.visible,order:r.glow!.renderOrder,opacity:r.glowMat!.opacity}}))
 addPeers(actual);addPeers(expected)
 try{
  for(let i=0;i<160;i++){
   fx.lyricBackgroundAdapt=i<40?.72:i<80?1:i<120?0:.35;fx.lyricBackdropAdapt=i<145
   const index=i<80?3:5,frame={now:100+i*1000/60,viewportWidth:0,camera:null},opts={opacity:.96,readability:.86,contextIntro:1,shownProgress:(i%60)/60,contextDrift:.03,style:'glitch',time:i/60,seed:.4,renderBase:260,previewMotionLock:i>100&&i<125,jitterX:Math.sin(i)*.03,jitterY:.02,glitchPulse:i%25===0?.7:0,rowGlow:i<130?.6:0,rowGlowBeat:i%20<3?.8:0,deltaTime:1/60,ease:.135,targetLineIndex:index,targetVirtualIndex:display.virtual(index)}
   original.setNow(frame.now);runtime.step(actual.data,opts,frame);original.runtime.step(expected.data,opts,frame)
   expect(peerState(actual)).toEqual(peerState(expected))
   if(i===60){expect(actual.data.rowLayers.some(r=>r.readability!.visible&&r.readabilityMat!.opacity>.1)).toBe(true);expect(actual.data.rowLayers.some(r=>r.glow!.visible&&r.glowMat!.opacity>.1)).toBe(true)}
  }
 }finally{for(const f of[actual,expected]){for(const r of f.data.rowLayers){r.readability!.geometry.dispose();r.readabilityMat!.dispose();r.glow!.geometry.dispose();r.glowMat!.dispose()}f.dispose()}}
})

it('retains original one-upload ordering, initial reveal and transparent prewarm over 90 frames',()=>{
 const fx={...lyricPresentationDefaults},display=createLyricDisplayRuntime(fx,lines),actual=fixture('cinema',display),expected=fixture('cinema',display),runtime=createLyricRowTrack(THREE,fx,lines,display),original=reference(fx,display,true)
 for(const f of[actual,expected]){f.data.renderInitialTextReady=false;for(const r of f.data.rowLayers)Object.assign(r,{renderLineUploaded:false,renderReadabilityUploaded:false,renderGlowUploaded:false})}
 const flags=(f:ReturnType<typeof fixture>)=>f.data.rowLayers.map(r=>[r.renderLineUploaded,r.renderReadabilityUploaded,r.renderGlowUploaded])
 try{
  for(let i=0;i<90;i++){
   const index=i<50?3:7,opts={opacity:.96,contextIntro:1,shownProgress:.4,contextDrift:.03,style:'glass',time:i/60,seed:.4,renderBase:260,deltaTime:1/60,ease:.135,targetLineIndex:index,targetVirtualIndex:display.virtual(index)},frame={now:100+i*1000/60,viewportWidth:0,camera:null}
   const uploaded:THREE.Object3D[]=[];original.setNow(frame.now)
   runtime.step(actual.data,opts,{...frame,upload:mesh=>{uploaded.push(mesh);return true}});original.runtime.step(expected.data,opts,frame)
   expect(uploaded.length).toBeLessThanOrEqual(1);expect(runtime.uploadStats().maxConsumed).toBeLessThanOrEqual(1)
   expect(flags(actual)).toEqual(flags(expected));expect(actual.data.renderInitialTextReady).toBe(expected.data.renderInitialTextReady);expect(state(actual)).toEqual(state(expected))
   if(i===0){expect(uploaded[0]).toBe(actual.data.rowLayers.find(r=>r.lineIndex===3&&r.isPrimary)!.mesh);expect(actual.data.renderInitialTextReady).toBe(false)}
  }
  expect(actual.data.renderInitialTextReady).toBe(true)
 }finally{actual.dispose();expected.dispose()}
})
it('does not promote CPU-ready glyphs after an unconfirmed renderer upload',()=>{
 const fx={...lyricPresentationDefaults},display=createLyricDisplayRuntime(fx,lines),f=fixture('cinema',display),runtime=createLyricRowTrack(THREE,fx,lines,display),upload=vi.fn(()=>false)
 f.data.renderInitialTextReady=false;for(const r of f.data.rowLayers)r.renderLineUploaded=false
 try{
  for(let i=0;i<12;i++)runtime.step(f.data,{opacity:.96,shownProgress:.4,contextDrift:0,style:'glass',time:i/60,seed:0,renderBase:260,deltaTime:1/60,ease:.135,targetLineIndex:3,targetVirtualIndex:display.virtual(3)},{now:100+i*1000/60,viewportWidth:0,camera:null,upload})
  expect(upload).toHaveBeenCalledTimes(12);expect(runtime.uploadStats().maxConsumed).toBe(1)
  expect(f.data.renderInitialTextReady).toBe(false);expect(f.data.rowLayers.every(r=>!r.renderLineUploaded&&!r.mesh.visible&&r.mat.uniforms.uOpacity.value===0)).toBe(true)
 }finally{f.dispose()}
})

it('uses the exact original cover strength clamp with independent lyric and particle switches',()=>{
 for(const strength of[0,.25,.72,1,-1,2,NaN])for(const enabled of[false,true]){
  const fx={...lyricPresentationDefaults,lyricBackgroundAdapt:strength,coverBackdropAdapt:enabled,lyricBackdropAdapt:!enabled}
  expect(lyricBackdropCoverStrength(fx)).toBe(enabled?Math.max(0,Math.min(1,Number(strength)||0)):0)
 }
})
