// Numeric row-track state/geometry/material updates. Texture upload and lifetime are host-owned.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/02-visual/12-lyrics-row-layers.js','public/js/modules/02-visual/14-stage-lyrics-rendering.js','public/js/modules/07-fx/04-preset-grid-uniforms.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const fn=(i,name)=>{const s=sources[i],n=s.ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name);if(!n)throw Error('Missing row function '+name);return n.getText(s.ast)}
let coverBackdropBlock
function findBackdrop(node){if(ts.isIfStatement(node)&&node.expression.getText(sources[2].ast)==='uniforms.uBackdropAdapt'){if(coverBackdropBlock)throw Error('Duplicate cover backdrop block');coverBackdropBlock=node.getText(sources[2].ast)}ts.forEachChild(node,findBackdrop)}
findBackdrop(sources[2].ast)
if(!coverBackdropBlock)throw Error('Missing cover backdrop block')
const update=fn(0,'updateLyricRowLayers')
const stageUpdate=fn(1,'updateStageLyrics3D')
const stageBlock=(start,end)=>{const a=stageUpdate.indexOf(start),b=stageUpdate.indexOf(end,a);if(a<0||b<a)throw Error('Changed row opacity block');return stageUpdate.slice(a,b)}
const profile=stageBlock('  var shelfDetailLyricProfile =','  var shelfLyricAvoid =')
const opacity=stageBlock('      var lyricOpacityTarget =','      if (data.textMat) data.textMat.uniforms.uOpacity.value = opacity;')
const intro=stageBlock('      var contextIntro =','      if (data.contextMat) {')

const block=(start,end)=>{const a=update.indexOf(start),b=update.indexOf(end,a);if(a<0||b<a)throw Error('Changed numeric row block '+start);return update.slice(a,b)}
const track=block('  var opacity =','  var backdropAdapt =').replace(/  if \(data\.(rowLayerGroup|contextGroup|readabilityGroup)\)[^\n]+\n/g,'')
const rowHeader=block('    var liveDelta =','    if (renderWindowActive && !row.renderWindowActive)')
const reveal=block('  var revealOffsets =','  for (var i = 0; i < data.rowLayers.length; i++)')
const peer=block('    if (row.readability) {\n      row.readability.position.x','  registerLyricQualityCandidates').replace(/  }\n$/, '')
const windowReveal=block('    if (renderWindowActive && !row.renderWindowActive)', '    var rowHighQualityAllowed =')
let visibility=block('    var rowRevealAt =','    var target = opacity *')
const qualityRevealStart=visibility.indexOf('      if (row.renderLineUploaded && renderWindowActive'),qualityRevealEnd=visibility.indexOf('\n    }\n    if (row.readability)',qualityRevealStart)
if(qualityRevealStart<0||qualityRevealEnd<qualityRevealStart)throw Error('Changed quality reveal boundary')
visibility=visibility.slice(0,qualityRevealStart)+visibility.slice(qualityRevealStart,qualityRevealEnd).replace('if (row.renderLineUploaded','if (quality && row.renderLineUploaded').replaceAll('lyricQualityCurrentMap(', 'quality.currentMap(')+visibility.slice(qualityRevealEnd)
visibility=visibility.replace('if (row.mesh) {','if (row.mesh && row.ready) {').replaceAll('row.mesh && !row.renderLineUploaded','row.mesh && row.ready && !row.renderLineUploaded').replaceAll('if (row.readability) {','if (row.readability && row.readabilityReady) {').replaceAll('row.readability && !row.renderReadabilityUploaded','row.readability && row.readabilityReady && !row.renderReadabilityUploaded').replaceAll('if (row.glow) {','if (row.glow && row.glowReady) {').replaceAll('row.glow && !row.renderGlowUploaded','row.glow && row.glowReady && !row.renderGlowUploaded')
const initialReveal=block('  if (initialTextRevealPending) {','  if (activeRow && activeRow.mat')
const qualityPerRow=block('    var rowHighQualityAllowed =','    var rowRevealAt =').replaceAll('releaseLyricRowQuality(', 'quality.release(')
const qualityPost=block('  registerLyricQualityCandidates','  if (renderRevealCandidates.length) {')
 .replaceAll('registerLyricQualityCandidates(', 'quality.register(').replaceAll('registerLyricQualityCommitCandidate(', 'quality.registerCommit(').replaceAll('finalizeLyricQualitySelectionFrame()', 'quality.finalize()').replaceAll('lyricQualityState.deferFinalize','quality.deferred()')
const revealCommit=block('  if (renderRevealCandidates.length) {','  updateLyricQualityStats(lyricQualityTier);')
 .replace('commitLyricRowQuality(reveal.row);','quality.commit(reveal.row);')
 .replace('      reveal.row[reveal.flag] = true;','      if (!frame.upload || !frame.upload(reveal.mesh)) continue;\n      reveal.row[reveal.flag] = true;')
const budgetBody=name=>{const node=sources[0].ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name);return node.body.statements.filter(n=>!n.getText(sources[0].ast).includes("typeof window")&&!n.getText(sources[0].ast).includes('beginLyricQualitySelectionFrame')).map(n=>n.getText(sources[0].ast)).join('\n')}
const lineGlow=stageBlock('      var solar = stageLyrics.highBloom * shelfDetailLyricDim;','      updateLyricRowLayers(data, {')
const transform=block('    var target = opacity *','    if (row.readability) {').replace("    if ((row.isPrimary || row.isTranslation)","    baseScale*=row.rasterScale||1;\n    if ((row.isPrimary || row.isTranslation)")
const helpers=['lyricTranslationMeshScale','lyricRowVirtualIndex','lyricLayerVirtualIndex','lyricTrackLineStepWorld','lyricTranslationLineStepWorld','lyricTranslationAnchoredY','lyricLineAllowedForDisplayMode','lyricNearestPrimaryLineIndexForVirtual','lyricViewportSafeMarginPx','lyricViewportFitRatio','lyricRowLogicalWorldWidth']
let viewport=fn(0,'lyricRowLiveViewportScale')
const va=viewport.indexOf('  var documentWidth ='),vb=viewport.indexOf('  var currentScale =',va)
if(va<0||vb<va)throw Error('Changed viewport input block')
viewport=viewport.slice(0,va)+'  var viewportWidth=frame.viewportWidth||1;\n  if(viewportWidth<=1)return 1;\n'+viewport.slice(vb)
viewport=viewport.replace('    row.mesh.updateWorldMatrix(true, false);','    var projectedMesh=row.viewportMesh||row.mesh;\n    projectedMesh.updateWorldMatrix(true, false);').replaceAll('    row.mesh.localToWorld(','    projectedMesh.localToWorld(')
let output=`import {lyricPresentationDefaults} from './lyric-display-upstream.js';
const rowClamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function lyricBackdropCoverStrength(fx){const uniforms={uBackdropAdapt:{value:0}},clampRange=rowClamp;${coverBackdropBlock}
return uniforms.uBackdropAdapt.value;}
${fn(0,'lyricRowLogicalWorldWidth').replace('function lyricRowLogicalWorldWidth','export function lyricRowLogicalWorldWidth').replaceAll('clampRange','rowClamp')}
// Mineradio GPL-3.0-only. Generated row track math; see lyric-rows-upstream.json.
export function createLyricRowTrack(THREE,fx,lyricsLines,display,quality=null,backdropState={}){
 const {normalizeLyricDisplayMode,normalizeLyricTranslationMode,lyricTranslationLayoutActive,lyricTranslationVisualGapValue,lyricTranslationOpacityValue,lyricPrimarySlotStepValue,lyricPrimaryVirtualIndex,lyricTranslationVirtualIndex,lyricDisplayOffsetsForMode,lyricContextSpreadValue,lyricTranslationGapValue,lyricTranslationScaleValue}=display.rowFunctions();
 const fxDefaults=lyricPresentationDefaults;
 const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v)),lyricVerticalFloatEnabled=()=>fx.lyricVerticalFloat!==false;
 const lyricViewportFitLeft=new THREE.Vector3(),lyricViewportFitRight=new THREE.Vector3();
 let frame={now:0,viewportWidth:0,camera:null},camera=null;
 const performance={now:()=>frame.now};
 ${['setLyricTextureMaterialOpacity','getLyricTextureMaterialOpacity','setLyricTextureMaterialColor'].map(name=>fn(0,name)).join('\n')}
 ${['lyricBackgroundAdaptStrengthValue','lyricBackdropAdaptActive','lyricReadabilityColorForBrightBackdrop'].map(name=>fn(0,name)).join('\n')}
 ${helpers.map(name=>fn(0,name)).join('\n')}
 ${fn(1,'stageLyricResidentDisplayedScrollOffset')}
 ${viewport}
 const lyricRenderUploadFrameBudget={frame:0,remaining:1,consumed:0,maxConsumed:0};
 function resetLyricRenderUploadFrameBudget(){${budgetBody('resetLyricRenderUploadFrameBudget')}}
 function consumeLyricRenderUploadFrameBudget(){${budgetBody('consumeLyricRenderUploadFrameBudget')}}
 function updateLyricRowLayers(data,opts){
 ${track}
 ${block('  var backdropAdapt =','  var activeRow =')}
 let activeRow=null;const renderRevealCandidates=[],lyricQualityCandidates=[];
 const lyricQualityTier=quality?quality.tier():1,contextHighQualityEnabled=fx.lyricContextHighQuality!==false,qualityBuildDeferred=!!opts.previewMotionLock;
 var deferQualityCommit=false;
 ${reveal}
 for(var i=0;i<data.rowLayers.length;i++){
  var row=data.rowLayers[i];
  ${rowHeader}
  ${windowReveal}
  if(!row.ready){row.mesh.visible=false;row.renderLineUploaded=false;}
  if(row.readability&&!row.readabilityReady){row.readability.visible=false;row.renderReadabilityUploaded=false;}
  if(row.glow&&!row.glowReady){row.glow.visible=false;row.renderGlowUploaded=false;}
  if(quality){${qualityPerRow}}
  ${visibility}
  ${transform}
  ${peer}
 }
 if(quality){${qualityPost}}
 ${revealCommit}
 ${initialReveal}
 if(activeRow&&activeRow.mat&&activeRow.mat.uniforms){data.textMat=activeRow.mat;data.activeRowMesh=activeRow.mesh;}
 }
 return {consumeUpload:consumeLyricRenderUploadFrameBudget,uploadStats(){return {...lyricRenderUploadFrameBudget};},lineGlow(ctx){
 const stageLyrics=ctx.light,shelfDetailLyricDim=ctx.dim,shelfDetailLyricProfile={glowCap:ctx.cap},fx={lyricGlowBeat:ctx.followBeat},lyricGlowStrength=ctx.strength,glowDrive=Math.min(1.7,Math.max(0,lyricGlowStrength/.50)),lyricMotion={glowLift:ctx.lift},beatPulse=ctx.pulse;
 ${lineGlow}
 return currentLineGlow;
 },opacity(data,open,skull,age){
 const shelfDetailOpen=open,skullShelfDetailOpen=skull,mesh={userData:{age}};let opacity=0;
 ${profile}
 ${opacity}
 ${intro}
 return {opacity,readability:shelfDetailLyricProfile.readability,contextIntro};
 },fontScale:lyricTranslationMeshScale,nearest:lyricNearestPrimaryLineIndexForVirtual,metrics(baseStep){return {line:lyricTrackLineStepWorld({height:1,lineHeight:baseStep},1),translation:lyricTranslationLineStepWorld({height:1,lineHeight:baseStep},1)};},prime(row,center,lineStep,translationStep,usesTrack){
 const delta=row.virtualIndex-center;
 row.mesh.position.set(0,row.isTranslation?lyricTranslationAnchoredY(row,0,center,lineStep,translationStep,center,0,Math.abs(delta)<.001,usesTrack):-delta*lineStep,.055-Math.pow(Math.min(5.5,Math.abs(delta)),1.06)*.145);
 row.mesh.scale.setScalar(clampRange(1-Math.min(5.5,Math.abs(delta))*.026,.84,1.02)*(row.fontScale||1)*(row.rasterScale||1));
 row.baseY=row.mesh.position.y;row.baseZ=row.mesh.position.z;row.baseScale=row.mesh.scale.x;
 },step(data,opts,context){
 frame=context;camera=context.camera;
 resetLyricRenderUploadFrameBudget();if(quality)quality.begin(false);updateLyricRowLayers(data,opts);
 return {offset:data.trackScrollOffset,presentationLine:data.trackPresentationLineIndex};
 }};
}
`
output=output.replaceAll('lyricReadabilityLightColor','backdropState.light').replaceAll('lyricReadabilityDarkColor','backdropState.dark').replaceAll('lyricReadabilityMixColor','backdropState.mix')
if(/fetch\(|\/api\/|document\.|window\.|localStorage|requestAnimationFrame|setTimeout|AudioContext/.test(output))throw Error('Unexpected texture/provider runtime in numeric row track')
writeFileSync(resolve(root,'lyric-rows-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'lyric-rows-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'lyric-rows-upstream.js',sha256:hash(output)},scope:'Original numeric shared scroll phase, row/translation step and anchoring, depth/scale, visible window, glyph opacity/active mix and live viewport fit. Includes original peer readability/glow transforms and alpha; original one-turn frame upload/reveal/prewarm ordering is retained; quality selection uses the separately extracted shared pool; original lyric readability color/alpha and glow attenuation are retained.',adaptations:['Original display helpers are shared through the existing display runtime rather than duplicated.','Host supplies actual CPU glyph readiness, a camera/viewport/time frame, bounded row anchors and the actual glyph mesh used for viewport projection.','CPU readiness and confirmed renderer upload are separate gates. Host supplies a synchronous upload confirmation port; budget is consumed once per attempt before the original reveal flag is set. Quality candidates/commits use the separately extracted pool with the same frame budget. Backdrop color/alpha/glow adaptation uses the original functions. Browser-global diagnostic writes and quality-frame initialization are excluded from the budget helper bodies; the caller begins the quality frame explicitly.','Rows are primed at the displayed scroll phase; host resets shared phase after an explicit time discontinuity, while adjacent playback remains persistent.']},null,2)+'\n')
console.log('Imported original numeric row track, spacing, depth, alpha and viewport fit.')
