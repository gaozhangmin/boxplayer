// Original per-mesh lyric motion and particle drift; host owns row visibility/layout.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const buildPath='public/js/modules/02-visual/13-lyrics-mesh-build.js',buildText=readFileSync(resolve(source,buildPath),'utf8')
const initStart=buildText.indexOf('  var lineStep ='),initEnd=buildText.indexOf('  var context = null;',initStart)
if(initStart<0||initEnd<initStart)throw Error('Changed original lyric initial motion')
const sparkStart=buildText.indexOf('  var sparkCount ='),sparkEnd=buildText.indexOf('  var lineWorldStep =',sparkStart)
if(sparkStart<0||sparkEnd<sparkStart)throw Error('Changed original sparks build')
const sparks=buildText.slice(sparkStart,sparkEnd).replaceAll('Math.random()','random()')
const initialize=buildText.slice(initStart,initEnd).replaceAll('Math.random()','random()')
const path='public/js/modules/02-visual/14-stage-lyrics-rendering.js',text=readFileSync(resolve(source,path),'utf8'),ast=ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const fn=ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text==='updateStageLyrics3D')
if(!fn)throw Error('Missing original lyric update')
const body=fn.getText(ast)
const block=(start,end)=>{const a=body.indexOf(start),b=body.indexOf(end,a);if(a<0||b<a)throw Error('Changed lyric motion block '+start);return body.slice(a,b)}
const preview=block('    if (previewMotionLock) {','    var previewMotionBlend =')
const glitch=block('    var glitchAmount =','    var shownProgress =').replaceAll('Math.random()','random()')
const progress=block('    var shownProgress =','    var followMix =')
const jitter=block('    if (data.textMesh) {','    if (data.glow) {')
const current=block('      var breathe =','      if (data.sparks && data.sparkMat)')
const particles=block('      if (data.sparks && data.sparkMat)','      return true;')
const singleExit=block('\n    if (singleLineSwap) {','\n    if (!isFinite(mesh.userData.exitStartY))').replace('    return a < 1;','')
const exit=block('    if (!isFinite(mesh.userData.exitStartY))','    return a < 1;')
const output=`// Mineradio GPL-3.0-only. Generated lyric motion/glitch/progress; see lyric-motion-upstream.json.
export function createLyricMotionRuntime(random=Math.random){
 const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v));
 return {sparks(THREE,group,ctx){
 const textWorldW=ctx.textWorldW,worldH=ctx.worldH,dotTexture=ctx.dot,pal=null,lyricBeatGlowThreeColor=()=>ctx.color,uniforms={uPixel:ctx.pixel},fx={lyricGlowParticles:ctx.enabled};
 ${sparks}
 return {sparks,sparkMat:pmat,basePositions:new Float32Array(ppos)};
 },prepare(group,ctx){
 const stageLyrics={transitionLineStep:ctx.lineStep||0},payload={mode:ctx.singleLine?'single':'cinema'},normalizeLyricDisplayMode=value=>value,lyricMotionProfile=()=>ctx.motion;
 ${initialize}
 },step(mesh,data,ctx){
 const dt=ctx.dt,t=ctx.time,lyricMotion=ctx.motion,isCurrent=ctx.current!==false,previewMotionLock=!!ctx.preview;
 const stageLyrics={beatGlow:ctx.beatGlow||0},beatCam={punch:0,thetaKick:0,phiKick:0,radiusKick:0,rollKick:0,...ctx.camera},beatPulse=ctx.pulse||0,bass=ctx.bass||0;
 const fx={cinemaShake:ctx.shake||0},verticalFloatOn=!previewMotionLock&&ctx.verticalFloat!==false,lyricFloatAmp=verticalFloatOn?(lyricMotion.floatAmp||1):0,skullMouthLyrics=!!ctx.skullMouth,singleLineSwap=!!ctx.singleLine;
 mesh.userData.age=(mesh.userData.age||0)+dt;
 let a=Math.min(1,mesh.userData.age/(isCurrent?lyricMotion.enter:lyricMotion.exit));a=a*a*(3-2*a);
 const lineStepWorld=clampRange(Number(data.lineWorldStep)||lyricMotion.slide,.20,.94),style=mesh.userData.motionStyle||lyricMotion.style,seed=mesh.userData.floatSeed||0;
 ${preview}
 var previewMotionBlend=previewMotionLock?0:clampRange(Number(mesh.userData.progressPreviewMotionBlend),0,1);
 ${glitch}
 ${progress}
 ${jitter}
 if(isCurrent){${current}}else if(previewMotionLock){mesh.position.set(Number(mesh.userData.progressPreviewHoldX)||0,Number(mesh.userData.progressPreviewHoldY)||0,Number(mesh.userData.progressPreviewHoldZ)||0);mesh.scale.setScalar(Number(mesh.userData.progressPreviewHoldScale)||1);mesh.rotation.z=Number(mesh.userData.progressPreviewHoldRotationZ)||0;}else{${singleExit}else{${exit}}}
 return {a,seed,textJitterX,textJitterY,glitchPulse,shownProgress};
 },particles(data,ctx){
 const dt=ctx.dt,t=ctx.time,seed=ctx.seed||0,bass=ctx.bass||0,mid=ctx.mid||0,stageLyrics={beatGlow:ctx.beatGlow||0},fx={lyricGlowParticles:ctx.particles};
 const getLyricSparkOpacity=data=>data.sparkMat?.uniforms?.uOpacity?.value??data.sparkMat?.opacity??0;
 ${particles}
 }};
}
`
if(/fetch\(|\/api\/|document\.|window\.|localStorage|requestAnimationFrame|setTimeout|AudioContext/.test(output))throw Error('Unexpected host runtime in lyric motion')
writeFileSync(resolve(root,'lyric-motion-upstream.js'),output)
const hash=v=>createHash('sha256').update(v).digest('hex'),snapshot='source-audit/'+path.replaceAll('/','__')+'.txt'
writeFileSync(resolve(root,snapshot),text)
const buildSnapshot='source-audit/'+buildPath.replaceAll('/','__')+'.txt'
writeFileSync(resolve(root,buildSnapshot),buildText)
writeFileSync(resolve(root,'lyric-motion-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files:[{source:path,snapshot,sha256:hash(text)},{source:buildPath,snapshot:buildSnapshot,sha256:hash(buildText)}],generated:{path:'lyric-motion-upstream.js',sha256:hash(output)},scope:'Original per-mesh glitch burst/hold/decay, karaoke progress easing, jitter, float/root transforms, exit and spark drift. No provider or scene ownership.',adaptations:['Host supplies bounded row meshes and their visibility/layout; this factory does not create full-track resident rows.','Original Math.random calls accept an optional RNG, defaulting to Math.random.','Skull-mouth anchoring and camera/group layout remain separate host responsibilities; the per-mesh branch accepts explicit skullMouth only.','Spark motion is a second call after original glow/follow offsets, retaining source update order.','Shelf/readability alpha and row retirement remain host-owned.']},null,2)+'\n')
console.log('Imported original lyric glitch, progress, float, exit and spark motion.')
