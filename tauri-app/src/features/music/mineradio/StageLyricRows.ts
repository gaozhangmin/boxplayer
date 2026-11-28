import * as THREE from 'three'
import {createLyricKaraokeRuntime,lyricLineHasNativeKaraoke,type NativeLyricLine} from './karaoke-upstream'
import {createLyricQualityRuntime,type LyricQualityRuntime} from './lyric-quality-upstream'
import {createLyricRowTrack,type LyricTrackRow,type LyricTrackData} from './lyric-rows-upstream'
import {createLyricMotionRuntime} from './lyric-motion-upstream'
import {createLyricGlowRuntime} from './lyric-glow-upstream'
import {lyricColor} from './lyricMaterial'
import {LyricGlyphBounds} from './LyricGlyphBounds'
import {StageLyrics,effectTexture,getEffectOpacity,setEffectOpacity,type StageLyricConfig} from '@/features/media/electron/utils/radio/StageLyrics'
import type {RealtimeBeatState} from '@/features/media/electron/utils/radio/RealtimeBeatEngine'
import type {LyricGlowFrame} from './lyric-glow-upstream'
import {lyricPresentationRows,lyricPresentationDefaults,type LyricPresentationSettings} from './lyricPresentation'
import {createLyricDisplayRuntime,type PresentationLine} from './lyric-display-upstream'

type Row={view:StageLyrics;anchor:THREE.Object3D;signature:string;targetAlpha:number;lineIndex:number;retiredAge:number;layer:LyricTrackRow}

/** Bounded glyph owners consume the original shared row-track layout. */
export class StageLyricRows {
 readonly group=new THREE.Group()
 private readonly resources=new StageLyrics()
 private readonly paragraph=new THREE.Group()
 private readonly textGroup=new THREE.Group()
 private readonly effectsGroup=new THREE.Group()
 private readonly motionRuntime=createLyricMotionRuntime()
 private readonly lightRuntime=createLyricGlowRuntime()
 private sparks:ReturnType<ReturnType<typeof createLyricMotionRuntime>['sparks']>|undefined
 private readonly backdropState:{light?:THREE.Color;dark?:THREE.Color;mix?:THREE.Color}={}
 private readonly quality:LyricQualityRuntime
 private lastQualityTier=1
 private paragraphPrimed=false
 private readonly pixel={value:1}
 private palette:{key:string;glow:THREE.Color;sun:THREE.Color;hot:THREE.Color}|undefined
 constructor(){
  this.paragraph.name='lyric-paragraph';this.textGroup.name='lyric-row-glyphs';this.effectsGroup.name='lyric-row-effects'
  this.paragraph.add(this.textGroup,this.effectsGroup);this.group.add(this.paragraph)
  this.quality=createLyricQualityRuntime({
   now:()=>performance.now(),tier:()=>this.presentation.lyricTextureClarity,
   budget:tier=>this.resources.qualityBudget(tier),maxRows:()=>this.resources.qualityMaxRows(),
   target:(mask,tier)=>this.resources.qualityTarget(mask,tier),
   build:(row,tier)=>{if(!row.buildQuality)throw Error('Missing owned lyric raster');return row.buildQuality(tier)},
   upload:texture=>this.resources.uploadTexture(texture),consume:()=>this.rowRuntime?.consumeUpload()??false,
   preview:()=>this.center!==this.lastActive,
   inputPending:()=>!!(navigator as Navigator&{scheduling?:{isInputPending?():boolean}}).scheduling?.isInputPending?.(),
   setTimeout:(callback,delay)=>window.setTimeout(callback,delay),clearTimeout:id=>window.clearTimeout(id),
   requestIdleCallback:typeof window.requestIdleCallback==='function'?(callback,options)=>window.requestIdleCallback(callback,options):undefined,
   cancelIdleCallback:typeof window.cancelIdleCallback==='function'?id=>window.cancelIdleCallback(id):undefined
  })
 }
 config:StageLyricConfig={...this.resources.config}
 presentation:LyricPresentationSettings={...lyricPresentationDefaults}
 // Fallback titles have rows, but no timestamped track in the original payload.
 useTimeline=true
 private rows=new Map<string,Row>()
 private timingLines:NativeLyricLine[]=[]
 private readonly karaoke=createLyricKaraokeRuntime({
  createCanvas:()=>document.createElement('canvas'),
  fontKey:()=>{const c=this.karaokeView().config;return JSON.stringify([c.fontKey,c.fontFamily,c.fontRevision])},
  weight:()=>Number(this.karaokeView().config.fontWeight),letterSpacing:()=>this.config.letterSpacing,
  measure:(ctx,text,size,weight)=>this.karaokeView().measureKaraokeText(ctx,text,size,weight)
 })
 private karaokeView(){return (this.activeKey?this.rows.get(this.activeKey)?.view:undefined)||this.resources}
 private activeKey:string|null=null
 private glyphBounds=new LyricGlyphBounds()
 private retired:Row[]=[]
 shelfDetailMix=0
 shelfDetailProfile:'normal'|'skull'='normal'
 private progress=0
 private lastActive=-1
 private lastSeconds:number|undefined
 private center=0
 private elapsed=0
 private globalOpacity=0
 private previousLines:PresentationLine[]|undefined
 private previousSettings:LyricPresentationSettings|undefined
 private runtime:ReturnType<typeof createLyricDisplayRuntime>|undefined
 private rowRuntime:ReturnType<typeof createLyricRowTrack>|undefined
 private track:LyricTrackData={rowLayers:[],displayMode:'cinema',usesTrack:true,trackPersistent:true,trackScrollPrimed:false,trackScrollOffset:NaN,lineWorldStep:.38,translationLineStepWorld:.38,trackVisibleRadius:3,renderInitialTextReady:false,trackTargetLineIndex:0,trackTargetVirtualIndex:0}
 setRenderer(renderer:Parameters<StageLyrics['setRenderer']>[0]){this.resources.setRenderer(renderer);this.invalidateUploads()}
 invalidateUploads(){this.resources.invalidateUploads();this.quality.invalid('context-lost');for(const row of[...this.rows.values(),...this.retired]){Object.assign(row.layer,{renderLineUploaded:false,renderReadabilityUploaded:false,renderGlowUploaded:false});row.anchor.visible=false;if(row.layer.readability)row.layer.readability.visible=false;if(row.layer.glow)row.layer.glow.visible=false}this.track.renderInitialTextReady=false}
 qualityStats(){return this.quality.stats()}
 get rowCount(){return this.rows.size}
 get retiredRowCount(){return this.retired.length}

 sync(lines:PresentationLine[],active:number,seconds:number,center=active){
  const newLines=this.previousLines!==lines
  if(newLines)this.timingLines=lines.map(line=>({...line,t:line.time}))
  if(this.lastQualityTier!==this.presentation.lyricTextureClarity){this.lastQualityTier=this.presentation.lyricTextureClarity;this.quality.invalid('texture-clarity-change')}
  if(newLines||this.previousSettings!==this.presentation){
   this.runtime=createLyricDisplayRuntime(this.presentation,lines,this.useTimeline&&this.timingLines.some(lyricLineHasNativeKaraoke));this.rowRuntime=createLyricRowTrack(THREE,this.presentation,lines,this.runtime,this.quality,this.backdropState)
   this.previousLines=lines;this.previousSettings=this.presentation;this.config.motion=this.runtime.motion()
  }
  const lineStep=this.lastActive<0?0:Math.max(-2,Math.min(2,active-this.lastActive));this.lastActive=active
  seconds=Number.isFinite(seconds)?seconds:0
  const usesTrack=this.useTimeline&&this.presentation.lyricDisplayMode!=='single'
  if(newLines||(this.lastSeconds!==undefined&&(seconds<this.lastSeconds-.05||seconds-this.lastSeconds>.65))||(!usesTrack&&lineStep!==0)){
   this.track.trackScrollOffset=NaN;this.track.trackScrollPrimed=false
  }
  this.lastSeconds=seconds;this.center=center
  if(newLines){this.track.renderInitialTextReady=false;this.paragraphPrimed=false;this.elapsed=0;this.globalOpacity=0;this.track.globalOpacity=0}
  const runtime=this.runtime!,rowRuntime=this.rowRuntime!,motion=this.config.motion!
  const target=lyricPresentationRows(this.presentation,lines,active,runtime,center)
  let entries=target.entries
  if(center!==active&&Number.isFinite(this.track.trackScrollOffset)){
   const presented=this.track.trackPresentationLineIndex??rowRuntime.nearest(this.track.trackScrollOffset,center)
   const corridor=lyricPresentationRows(this.presentation,lines,active,runtime,presented).entries
   const unique=new Map<string,typeof entries[number]>()
   for(const entry of[...corridor,...entries])unique.set(`${entry.lineIndex??entry.parentIndex}:${entry.translationLine?'translation':'primary'}`,entry)
   entries=[...unique.values()]
  }
  this.config.verticalFloat=this.presentation.lyricVerticalFloat
  this.config.singleLine=this.presentation.lyricDisplayMode==='single'&&this.presentation.lyricTranslationMode==='off'
  const steps=rowRuntime.metrics(6.1*128*this.config.lineHeightFactor/2048)
  this.track.lineWorldStep=steps.line;this.track.translationLineStepWorld=steps.translation
  this.track.displayMode=this.presentation.lyricDisplayMode;this.track.usesTrack=usesTrack;this.track.trackPersistent=usesTrack
  this.track.trackVisibleRadius=Math.max(.85,runtime.lineCount()*.5*runtime.rowFunctions().lyricPrimarySlotStepValue())
  this.track.trackTargetLineIndex=center;this.track.trackTargetVirtualIndex=runtime.virtual(center)
  if(lineStep!==0)this.track.trackTargetCommittedAt=performance.now()
  const nextTime=lines[active+1]?.time??(lines[active]?.time||0)+4
  this.progress=Math.max(0,Math.min(1,(seconds-(lines[active]?.time||0))/Math.max(.8,nextTime-(lines[active]?.time||0))))
  const keep=new Set<string>();this.activeKey=null
  const shared=this.resources.sharedTextures()
  for(const entry of entries){
   const index=entry.lineIndex??entry.parentIndex??active,key=`${index}:${entry.translationLine?'translation':'primary'}`
   keep.add(key)
   let row=this.rows.get(key)
   if(!row){
    const view=new StageLyrics(shared),anchor=new THREE.Group();view.rowManaged=true
    row={view,anchor,signature:'',targetAlpha:0,lineIndex:index,retiredAge:0,layer:{mesh:anchor,mat:null!,ready:false,virtualIndex:entry.virtualIndex,lineIndex:index,isPrimary:!entry.translationLine,isTranslation:!!entry.translationLine,targetAlpha:entry.alpha,fontScale:1,lineMask:{width:1,textWidth:1,activeTextWidth:1},lineWorldW:6.1}}
    this.rows.set(key,row)
   }
   row.view.translationRow=!!entry.translationLine
   row.view.transitionLineStep=lineStep
   const isActive=entry.role==='current';if(isActive)this.activeKey=key
   row.view.config={...this.config,motion,fontWeight:entry.weight?String(entry.weight):this.config.fontWeight}
   row.view.activeMix=isActive?1:0;row.targetAlpha=entry.alpha
   const c=row.view.config,signature=JSON.stringify([entry.text,c.fontKey,c.fontRevision,c.fontFamily,c.fontSize,c.fontWeight,c.letterSpacing,c.lineHeightFactor,c.primaryColor,c.highlightColor,c.glowColor,c.sparkColor])
   const progress=isActive?this.progress:index<active?1:0,rebuild=signature!==row.signature
   if(rebuild){this.quality.release(row.layer,true);row.view.clear();row.view.show(entry.text,progress);row.signature=signature}else row.view.updateCurrentProgress(progress)
   const metrics=row.view.rowMetrics()!
   if(rebuild){
    Object.assign(row.layer,{renderLineUploaded:false,renderReadabilityUploaded:false,renderGlowUploaded:false})
    row.anchor=metrics.mesh;this.textGroup.add(metrics.mesh);this.effectsGroup.add(metrics.readability,metrics.glow)
   }
   Object.assign(row.layer,{mesh:metrics.mesh,readability:metrics.readability,readabilityMat:metrics.readabilityMat,readabilityReady:!!effectTexture(metrics.readabilityMat),glow:metrics.glow,glowMat:metrics.glowMat,glowReady:!!effectTexture(metrics.glowMat),viewportMesh:metrics.mesh,mat:metrics.mat,baseLineTexture:metrics.mask&&'texture' in metrics.mask?metrics.mask.texture:metrics.mat.uniforms.uMap.value,buildQuality:(tier:number)=>row!.view.buildQuality(tier),ready:!!metrics.mesh,virtualIndex:entry.virtualIndex,lineIndex:index,parentIndex:entry.parentIndex,parentRole:entry.parentRole,isPrimary:!entry.translationLine,isTranslation:!!entry.translationLine,targetAlpha:entry.alpha,fontScale:rowRuntime.fontScale(entry),rasterScale:entry.translationLine?entry.scale||1:1,lineMask:metrics.mask,lineWorldW:metrics.worldW})
   if(rebuild){metrics.mat.uniforms.uOpacity.value=0;metrics.mat.uniforms.uActiveMix.value=isActive?1:0;rowRuntime.prime(row.layer,Number.isFinite(this.track.trackScrollOffset)?this.track.trackScrollOffset:runtime.virtual(center),steps.line,steps.translation,usesTrack)}
   for(const mesh of row.view.textMeshes())mesh.userData.lyricLineIndex=index
  }
  for(const[key,row]of this.rows){if(!keep.has(key)){this.rows.delete(key);row.retiredAge=0;row.targetAlpha=Number(row.layer.mat.uniforms.uOpacity.value)||0;row.view.beginExit(lineStep);this.quality.keepFallback(row.layer,performance.now()+(motion.exit||.4)*1000);this.retired.push(row)}}
  while(this.retired.length>24)this.remove(this.retired.shift()!)
  this.track.rowLayers=[...this.rows.values()].map(row=>row.layer)
  const native=this.useTimeline&&lyricLineHasNativeKaraoke(this.timingLines[active])
  if(native){
   this.progress=this.karaoke.progress(this.timingLines[active],this.timingLines[active+1],seconds)
   if(this.activeKey)this.rows.get(this.activeKey)?.view.updateCurrentProgress(this.progress)
  }
  this.paragraph.userData.nativeKaraokeProgress=native
  if(!this.paragraphPrimed&&this.track.rowLayers.length){
   this.motionRuntime.prepare(this.paragraph,{lineStep,singleLine:!!this.config.singleLine,motion})
   if(!this.config.singleLine)this.paragraph.position.y+=(this.paragraph.userData.enterDirection||0)*steps.line
   this.paragraphPrimed=true
   if(this.sparks){this.sparks.sparks.removeFromParent();this.sparks.sparks.geometry.dispose();this.sparks.sparkMat.dispose()}
   const dimensions=(this.activeKey?this.rows.get(this.activeKey):this.rows.values().next().value)?.view.currentDimensions()
   if(dimensions)this.sparks=this.motionRuntime.sparks(THREE,this.paragraph,{...dimensions,dot:shared.dot,color:lyricColor(this.config.sparkColor,.30),pixel:this.pixel,enabled:this.config.glowParticles})
  }
 }

 update(dt:number,beat:RealtimeBeatState,frame?:LyricGlowFrame){
  dt=Math.max(0,Math.min(.1,dt));this.resources.advanceTime(dt);this.elapsed+=dt
  const motion=this.config.motion
  const focusedRow=this.activeKey?this.rows.get(this.activeKey):undefined
  const buildPriority=(row:Row)=>row===focusedRow?-1:Math.abs(row.lineIndex-this.center)
  const ordered=[...this.rows.values()].sort((a,b)=>buildPriority(a)-buildPriority(b))
  for(const row of ordered)if(row.view.advanceTextureBuild())break
  for(const row of this.rows.values()){
   row.layer.readabilityReady=!!effectTexture(row.layer.readabilityMat!);row.layer.glowReady=!!effectTexture(row.layer.glowMat!)
   row.view.update(dt,beat,frame)
  }
  if(this.rowRuntime&&motion&&this.track.rowLayers.length){
   const shelf=frame?.shelfOpen??this.shelfDetailMix>.04,skull=this.shelfDetailProfile==='skull',time=frame?.time??this.elapsed
   const active=this.activeKey?this.rows.get(this.activeKey):null,metrics=active?.view.rowMetrics()??this.rows.values().next().value?.view.rowMetrics()
   if(!metrics)return
   this.track.textMat=metrics.mat
   const light=frame?.state||this.lightRuntime.step({...frame,time,strength:this.config.glowStrength,followBeat:this.config.beatGlowEnabled,pulse:beat.pulse,camera:frame?.camera||{punch:0,...beat.cam}})
   this.paragraph.userData.targetLyricProgress=this.center===this.lastActive?this.progress:0
   this.paragraph.userData.motionStyle=motion.style
   const motionData={textMat:metrics.mat,lineWorldStep:this.track.lineWorldStep,...this.sparks}
   const animated=this.motionRuntime.step(this.paragraph,motionData,{dt,time,motion,preview:this.center!==this.lastActive,skullMouth:frame?.skullMouth,verticalFloat:this.config.verticalFloat,singleLine:this.config.singleLine,beatGlow:light.beatGlow,camera:frame?.camera||{punch:0,...beat.cam},pulse:beat.pulse,bass:beat.bass||0,shake:frame?.shake})
   const profile=this.rowRuntime.opacity(this.track,shelf,skull,this.paragraph.userData.age);this.globalOpacity=profile.opacity
   const dim=shelf?(skull ? .20 : .24):1,cap=shelf?(skull ? .050 : .070):1
   const rowGlow=this.rowRuntime.lineGlow({light,dim,cap,followBeat:this.config.beatGlowEnabled,strength:this.config.glowStrength,lift:motion.glowLift||1,pulse:beat.pulse})
   this.paragraph.renderOrder=shelf?24:260;this.textGroup.renderOrder=this.paragraph.renderOrder;this.effectsGroup.renderOrder=this.paragraph.renderOrder
   this.rowRuntime.step(this.track,{rowGlow,rowGlowBeat:this.config.beatGlowEnabled?light.beatGlow:0,opacity:this.globalOpacity,readability:profile.readability,contextIntro:profile.contextIntro,shownProgress:animated.shownProgress,contextDrift:motion.contextDrift+Math.abs(this.track.lineWorldStep)*.030,style:motion.style,time,seed:animated.seed,jitterX:animated.textJitterX,jitterY:animated.textJitterY,renderBase:shelf?24:260,previewMotionLock:this.center!==this.lastActive,motionBlend:this.paragraph.userData.progressPreviewMotionBlend,glitchPulse:animated.glitchPulse,deltaTime:dt,ease:profile.contextIntro<.98?.19:.135,targetLineIndex:this.center,targetVirtualIndex:this.track.trackTargetVirtualIndex},{upload:mesh=>this.resources.uploadTexture(effectTexture((mesh as THREE.Mesh).material as THREE.ShaderMaterial)),now:performance.now(),viewportWidth:frame?.viewportWidth||0,camera:frame?.layoutCamera||null})
   if(this.palette?.key!==this.config.glowColor)this.palette={key:this.config.glowColor,glow:lyricColor(this.config.glowColor,.36),sun:lyricColor(this.config.glowColor,.44),hot:lyricColor(this.config.glowColor,.54)}
   this.pixel.value=Math.min(globalThis.devicePixelRatio||1,2)
   if(this.sparks)this.sparks.sparks.visible=this.config.glowParticles
   this.lightRuntime.apply({textMat:metrics.mat,...this.sparks,suppressStaticGlow:true},{state:light,time,seed:animated.seed,strength:this.config.glowStrength,followBeat:this.config.beatGlowEnabled,particles:this.config.glowParticles,shelfOpen:shelf,shelfDim:dim,glowCap:cap,style:motion.style,glowLift:motion.glowLift,bass:beat.bass||0,colors:this.palette})
   this.motionRuntime.particles(motionData,{dt,time,seed:animated.seed,bass:beat.bass||0,mid:beat.body||0,beatGlow:light.beatGlow,particles:this.config.glowParticles})
  }
  for(let i=this.retired.length-1;i>=0;i--){const row=this.retired[i];row.retiredAge+=dt;const duration=motion?.exit||.4
   if(row.retiredAge>=duration){this.remove(row);this.retired.splice(i,1)}else{const fade=1-row.retiredAge/duration;row.layer.mat.uniforms.uOpacity.value=row.targetAlpha*fade;setEffectOpacity(row.layer.readabilityMat!,getEffectOpacity(row.layer.readabilityMat!)*fade);setEffectOpacity(row.layer.glowMat!,getEffectOpacity(row.layer.glowMat!)*fade)}
  }
 }

 layoutBounds(){return this.glyphBounds.measure(this.group,[...this.rows.values(),...this.retired].flatMap(row=>row.view.glyphMeshes()))}

 currentDimensions(){
  const row=this.activeKey?this.rows.get(this.activeKey):null,data=row?.view.currentDimensions()
  if(!row||!data)return null
  const x=row.anchor.scale.x*this.paragraph.scale.x,y=row.anchor.scale.y*this.paragraph.scale.y
  return {textWorldW:data.textWorldW*x,textWorldH:data.textWorldH*y,worldW:data.worldW*x,worldH:data.worldH*y}
 }

 hitTest(raycaster:THREE.Raycaster):number|null{
  this.group.updateWorldMatrix(true,true)
  const meshes=[...this.rows.values()].filter(row=>row.anchor.visible).flatMap(row=>row.view.textMeshes()).filter(mesh=>Number((mesh.material as THREE.ShaderMaterial).uniforms.uOpacity.value)>.01)
  for(const hit of raycaster.intersectObjects(meshes,false)){
   const material=(hit.object as THREE.Mesh).material as THREE.ShaderMaterial
   const bounds=hit.object.userData.lyricUvBounds
   if(hit.uv&&hit.uv.x>=material.uniforms.uTextMin.value&&hit.uv.x<=material.uniforms.uTextMax.value&&(!bounds||(hit.uv.y>=bounds.minY&&hit.uv.y<=bounds.maxY)))return Number(hit.object.userData.lyricLineIndex)
  }
  return null
 }
 private remove(row:Row){this.quality.release(row.layer,true);row.view.dispose()}
 clear(){this.karaoke.clear();this.quality.clear();for(const row of this.rows.values())this.remove(row);for(const row of this.retired)this.remove(row);this.rows.clear();this.retired=[];this.activeKey=null;this.lastActive=-1;this.lastSeconds=undefined;this.track.rowLayers=[];this.track.textMat=undefined;this.track.activeRowMesh=undefined;this.track.renderInitialTextReady=false;this.track.trackScrollOffset=NaN;this.track.trackScrollPrimed=false;this.globalOpacity=0;this.track.globalOpacity=0;this.elapsed=0;this.paragraphPrimed=false
 if(this.sparks){this.sparks.sparks.removeFromParent();this.sparks.sparks.geometry.dispose();this.sparks.sparkMat.dispose();this.sparks=undefined}
 }
 dispose(){this.clear();this.resources.dispose();this.group.clear()}
}
