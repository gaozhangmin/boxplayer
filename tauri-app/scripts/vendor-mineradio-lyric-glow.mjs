// Original numeric lyric lighting and material-layer updates; host owns scene and data.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/02-visual/14-stage-lyrics-rendering.js','public/js/modules/02-visual/07-lyrics-palette-text-utils.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const fn=(i,name)=>{const s=sources[i],n=s.ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name);if(!n)throw Error('Missing '+name);return n.getText(s.ast)}
const body=fn(0,'updateStageLyrics3D')
function block(start,end){const a=body.indexOf(start),b=body.indexOf(end,a);if(a<0||b<a)throw Error('Missing lyric light block '+start);return body.slice(a,b)}
const energy=block('  var lyricGlowStrength =','  var layoutScale =').replace('  updateLyricStarRiver(dt);\n','')
const follow=block('    if (data.glow) {','    var opacity = 0;')
const layers=block('      if (data.textMat && data.textMat.uniforms.uSolar) {','      var breathe =')
const helpers=['getLyricSparkOpacity','setLyricSparkOpacity','getLyricSparkSize','setLyricSparkSize','setLyricSparkColor'].map(name=>fn(1,name)).join('\n')
const output=`// Mineradio GPL-3.0-only. Generated lyric lighting; see lyric-glow-upstream.json.
export function createLyricGlowRuntime(){
 const stageLyrics={beatGlow:0,highBloom:0,glowFollowX:0,glowFollowY:0,glowFollowRoll:0};
 const clamp01=value=>Math.max(0,Math.min(1,value)),clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
 const SKULL_PRESET_INDEX=6,SONIC_PRESET_INDEX=7;
 ${helpers}
 return {step(ctx){
 const t=ctx.time,fx={lyricGlow:ctx.strength>0,lyricGlowStrength:ctx.strength,lyricGlowBeat:ctx.followBeat,preset:ctx.preset},lyricSunEnergy=ctx.sunEnergy||0,beatPulse=ctx.pulse||0,beatCam={punch:0,radiusKick:0,thetaKick:0,phiKick:0,rollKick:0,...ctx.camera},skullBeatFlash=ctx.skullFlash||0;
 ${energy}
 return {...stageLyrics};
 },apply(data,ctx){
 const t=ctx.time,seed=ctx.seed||0,fx={lyricGlowBeat:ctx.followBeat,lyricGlowParticles:ctx.particles},lyricGlowStrength=ctx.strength,glowDrive=Math.min(1.7,Math.max(0,lyricGlowStrength/.50)),shelfDetailOpen=!!ctx.shelfOpen,shelfDetailLyricDim=ctx.shelfDim,shelfDetailLyricProfile={glowCap:ctx.glowCap},lyricMotion={glowLift:ctx.glowLift||1},style=ctx.style,bass=ctx.bass||0;
 const light=ctx.state||stageLyrics;
 const glowX=light.glowFollowX*(ctx.followMix??1),glowY=light.glowFollowY*(ctx.followMix??1),glowRoll=light.glowFollowRoll*(ctx.followMix??1),textJitterX=ctx.jitterX||0,textJitterY=ctx.jitterY||0;
 const lyricSunColor=ctx.colors.sun,lyricSunHotColor=ctx.colors.hot,lyricStageGlowThreeColor=()=>ctx.colors.glow;
 let solar=light.highBloom*shelfDetailLyricDim;
 ${follow.replaceAll('stageLyrics.','light.')}
 ${layers.replaceAll('stageLyrics.','light.')}
 }};
}
`
if(/fetch\(|\/api\/|document\.|window\.|localStorage|requestAnimationFrame|AudioContext|updateLyricStarRiver/.test(output))throw Error('Unexpected global runtime in lyric lighting')
writeFileSync(resolve(root,'lyric-glow-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'lyric-glow-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'lyric-glow-upstream.js',sha256:hash(output)},scope:'Original sunlight/beat/camera glow response and text/glow/spark/sun layer easing, scale and follow. No lyric provider, layout/backing plane or audio runtime.',adaptations:['Caller supplies actual sustained sun energy, current camera kicks, preset and canonical glow colour palette.','Star-river update call is excluded; the lighting factory has no scene ownership.','Original per-layer jitter comes from the host motion runtime; optional spark follow offsets precede spark drift.','Shelf dim/caps and motion glow lift are host inputs; original numeric material updates are retained.']},null,2)+'\n')
console.log('Imported original lyric sunlight, camera/beat response and light layers.')
