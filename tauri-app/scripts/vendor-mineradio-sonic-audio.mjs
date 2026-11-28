// Extract the GPL music monitor only; no panel DOM, player, providers or full-file analysis.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/03-beat/06-sonic-audio-monitor.js','public/js/modules/00-state/04-fx-defaults.js','public/js/modules/01-scene/02-beat-camera-runtime.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const variable=(i,name)=>{const s=sources[i];for(const n of s.ast.statements)if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(d.name.getText(s.ast)===name)return d.initializer;throw Error('Missing '+name)}
const fn=(i,name)=>{const s=sources[i],node=s.ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name);if(!node)throw Error('Missing '+name);return node.getText(s.ast)}
const constants=['SONIC_AUDIO_BASE_BINS','SONIC_AUDIO_MAX_BAND_START','SONIC_AUDIO_MAX_BAND_END','SONIC_AUDIO_AUTO_TRACK_SCAN_BINS','SONIC_AUDIO_DEFAULT_SAMPLE_RATE','SONIC_AUDIO_BAND_EDGES','SONIC_AUDIO_BEAT_WINDOWS'].map(name=>`const ${name}=${variable(0,name).getText(sources[0].ast)};`).join('\n')
const defaults={}
for(const property of variable(1,'fxDefaults').properties)if(property.name?.getText(sources[1].ast).startsWith('sonicAudio')){
 const value=property.initializer;defaults[property.name.getText(sources[1].ast)]=ts.isNumericLiteral(value)?Number(value.text):value.kind===ts.SyntaxKind.TrueKeyword
}
const pure=['sonicAudioClamp','sonicAudioClamp01','normalizeSonicAudioSettings']
const functions=sources[0].ast.statements.filter(ts.isFunctionDeclaration)
const end=functions.findIndex(n=>n.name?.text==='drawSonicAudioMonitorPanel')
if(end<0)throw Error('Missing monitor UI boundary')
const body=functions.slice(0,end).filter(n=>!pure.includes(n.name.text)).map(n=>n.getText(sources[0].ast)).join('\n')
const initial=variable(0,'sonicAudioMonitorState').getText(sources[0].ast)
const panel=fn(0,'drawSonicAudioMonitorPanel')
const drawStart=panel.indexOf('  var w = canvas.width;'),drawEnd=panel.indexOf('  if (meter)')
if(drawStart<0||drawEnd<drawStart)throw Error('Missing original monitor draw block')
const draw=panel.slice(drawStart,drawEnd).replace('sonicAudioMonitorState.raw','snapshot.raw').replace('sonicAudioMonitorState.frame','snapshot.frame')
const output=`// Mineradio GPL-3.0-only. Generated numeric live monitor; see sonic-audio-upstream.json.
${constants}
${pure.map(name=>fn(0,name)).join('\n')}
export const sonicAudioDefaults=${JSON.stringify(defaults)};
export function normalizeSonicAudioConfig(raw){
 const s=normalizeSonicAudioSettings(raw);
 return {sonicAudioMonitorEnabled:s.enabled,sonicAudioAutoTrack:s.autoTrack,sonicAudioSensitivity:s.sensitivity,sonicAudioBandStart:s.bandStart,sonicAudioBandEnd:s.bandEnd,sonicAudioThreshold:s.threshold,sonicAudioPulseStrength:s.pulseStrength};
}
export function createSonicAudioMonitor(){
 let sonicAudioMonitorState=${initial},now=0;
 const performance={now:()=>now},clamp01=value=>Math.max(0,Math.min(1,value)),clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
 ${body}
 ${fn(2,'readSonicRealtimeCameraSample')}
 return {reset(){sonicAudioMonitorState=${initial};now=0;},step(ctx){
 now=Number.isFinite(ctx.now)?ctx.now:now+Math.max(0,ctx.dt)*1000;
 return stepSonicAudioMonitor(ctx.bins,ctx.dt,{fx:ctx.fx,playing:ctx.playing,beat:ctx.beat||0,sampleRate:ctx.sampleRate,fftSize:ctx.fftSize,currentTime:ctx.time});
 },camera:readSonicRealtimeCameraSample,snapshot:getSonicAudioMonitorSnapshot,capture(){return {...getSonicAudioMonitorSnapshot(),raw:new Uint8Array(sonicAudioMonitorState.raw)};}};
}
export function drawSonicAudioFrame(ctx,canvas,snapshot){
${draw}
}
`
if(/fetch\(|\/api\/|document\.|window\.|localStorage|requestAnimationFrame|addEventListener|AudioContext/.test(output))throw Error('Unexpected runtime dependency in live monitor')
writeFileSync(resolve(root,'sonic-audio-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'sonic-audio-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'sonic-audio-upstream.js',sha256:hash(output)},scope:'Original numeric frequency bands, automatic/manual kick tracking, transient/trigger envelopes, camera assistance and original bounded canvas drawing. GPL application module; no non-commercial shader derivative, UI handlers, audio provider or offline analysis.',adaptations:['Factory owns original monitor state; host supplies live FFT/sample format, current audio time, sample delta and monotonic clock.','Settings map original normalized property names back to host configuration.','The original canvas draw block takes host context/canvas/snapshot; original timers, DOM queries and global handlers are excluded. Reset replaces only private transient state.']},null,2)+'\n')
console.log('Imported original numeric Sonic audio monitor and camera assistance.')
