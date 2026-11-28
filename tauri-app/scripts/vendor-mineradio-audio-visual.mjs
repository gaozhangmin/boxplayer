// Numeric main-loop extraction. No analyser creation, file analysis or source access.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/11-main-loop.js','public/js/modules/00-state/00-core-stores.js','public/js/modules/01-scene/02-beat-camera-runtime.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
function between(start,end){const text=sources[0].text,a=text.indexOf(start),b=text.indexOf(end,a);if(a<0||b<a)throw Error('Changed main-loop block '+start);return text.slice(a,b)}
function initial(name){for(const n of sources[1].ast.statements)if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(d.name.getText(sources[1].ast)===name)return d.initializer.getText(sources[1].ast);throw Error('Missing state '+name)}
const names=['bass','mid','treble','audioEnergy','beatPulse','prevEnergy','smoothBass','smoothMid','smoothTreb','smoothEnergy','bassPeak','midPeak','treblePeak','energyPeak','beatOnsetFlag','lyricSunEnergy','lyricSunTarget','lyricSunHold','lyricSunAvg','lyricSunPeak']
const init=names.map(name=>`${name}=${initial(name)}`).join(',')
const band=sources[2].ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text==='beatBandRms').getText(sources[2].ast)
const sample=between('    var analysisSampleRate =','  } else {\n    var audioIdleDecay')
const projection=between('  audioEnergy = Math.max(smoothEnergy,','  var visualUniformPerfStart =').replaceAll('wallpaperAudio','discAudio')
const output=`// Mineradio GPL-3.0-only. Generated numeric visual envelopes; see audio-visual-upstream.json.
export function createAudioVisualEnvelope(){
 let ${init};
 const uniforms={uVinylSpin:{value:0}},beatBandRangeCache=Object.create(null);
 const clamp01=value=>Math.max(0,Math.min(1,value)),clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
 ${band}
 return {reset(){${names.map(name=>`${name}=${initial(name)};`).join('')}},step(ctx){
 const frequencyData=ctx.bins,len=frequencyData.length,audioCtx={sampleRate:ctx.sampleRate},analyser={fftSize:ctx.fftSize},audio={currentTime:ctx.time},audioStepDt=ctx.dt;
 const fx=ctx.fx||{},djMode={active:ctx.mode==='dj'},currentBeatMap=djMode.active?null:ctx.map,currentDjBeatMap=djMode.active?ctx.map:null;
 const beatMapBusy=false,beatAnalysisTimer=null;
 let bKick=0,mInst=0,tHigh=0,voc=0,rms=ctx.rms,scheduledBeatFlag=false,scheduledBeatPulse=clamp01(ctx.mapPulse||0),sonicAudioFrame=null,liveEvent=null,profile=null,dynamicsEnergy=0,dynamicsLow=0;
 beatOnsetFlag=false;
 const processRealtimeBeatEngine=()=>ctx.realtimeBeat;
 function scheduleBeatCamera(beat){liveEvent={...(ctx.realtimeBeat||{}),...beat,hit:true};}
 function tickPodcastDjBeatMap(){}
 function tickBeatMap(){if(ctx.scheduledBeat){const value=ctx.scheduledBeat(liveEvent);scheduledBeatPulse=value.pulse;scheduledBeatFlag=value.onset;}}
 function stepSonicAudioMonitor(data,dt,opts){return ctx.monitor?ctx.monitor(opts.beat):null;}
 function updateCinemaDynamics(energy,low){dynamicsEnergy=energy;dynamicsLow=low;}
 function updateCinemaTrackProfile(value){profile=value;}
 ${sample}
 return {energy:Math.max(smoothEnergy,beatPulse*.30),bass:smoothBass,mid:smoothMid,treble:smoothTreb,pulse:beatPulse,onset:beatOnsetFlag,sunEnergy:lyricSunEnergy,liveEvent,profile,dynamicsEnergy,dynamicsLow,normalized:{low:rb,melody:rm,treble:rt,energy:re,vocal:voc,lowOnset:bassOnset,energyOnset}};
 },render(ctx){
 const fx={preset:ctx.preset,intensity:ctx.intensity,speed:ctx.speed},dt=ctx.dt,djMode={active:ctx.mode==='dj',sectionEnergy:ctx.sectionEnergy||0,sectionChange:ctx.sectionChange||0};
 ${projection}
 return {bass,mid,treble,energy:audioEnergy,pulse:beatPulse,sunEnergy:lyricSunEnergy,vinylSpin:uniforms.uVinylSpin.value};
 }};
}
`
if(/fetch\(|\/api\/|document\.|window\.|localStorage|requestAnimationFrame|setTimeout|AudioContext|createMediaElementSource/.test(output))throw Error('Unexpected source/analysis runtime in visual envelopes')
writeFileSync(resolve(root,'audio-visual-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'audio-visual-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'audio-visual-upstream.js',sha256:hash(output)},scope:'Original live band normalization, dynamic peaks, camera acceptance gates, smooth energy/profile and per-preset intensity/vinyl projection. Numeric inputs only.',adaptations:['Host supplies genuine FFT/RMS and a previously computed original realtime event; detector and Sonic monitor remain separate owned factories.','Existing map readiness and scheduled pulse are host data. The fresh-audio hook executes original map pulse scheduling before monitor/profile/envelope updates; it does not launch analysis; busy/timer flags are false because offline analysis is explicitly skipped.','Camera scheduling and dynamics/profile updates return data to the camera owner; no independent camera or audio session is created.','Preset 5 keeps original numeric gains; the local variable is renamed discAudio and no wallpaper runtime or assets are imported.','Original sustained sunlight energy/voice/melody/air envelope and its adaptive hold/peak thresholds are included; visual glow layers consume this numeric value separately.']},null,2)+'\n')
console.log('Imported original numeric audio/visual envelopes, gates and preset projection.')
