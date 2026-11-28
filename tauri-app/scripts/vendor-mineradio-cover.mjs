import ts from 'typescript'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/02-visual/00-pointer-cover-particles.js','public/js/modules/02-visual/04-visual-settings-persistence.js','public/js/modules/02-visual/01-float-skull-backcover.js','public/js/modules/07-fx/04-preset-grid-uniforms.js','public/js/modules/02-visual/15-ripples-cover-depth.js','public/js/modules/01-scene/01-orbit-free-camera.js','public/js/modules/01-scene/03-focus-cinema-camera.js','public/js/modules/10-shell/02-peek-panels-upload.js','public/js/modules/01-scene/02-beat-camera-runtime.js','public/js/modules/00-state/03-beat-dj-state.js','public/js/modules/03-beat/04-beat-map-runtime.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const variable=(i,name)=>{const s=sources[i];for(const n of s.ast.statements)if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(d.name.getText(s.ast)===name)return d.initializer;throw Error('Missing '+name)}
const fn=(i,name)=>{const s=sources[i],node=s.ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name).at(-1);if(!node)throw Error('Missing '+name);return node.getText(s.ast)}
const literal=name=>{const node=variable(0,name);if(!ts.isNoSubstitutionTemplateLiteral(node))throw Error('Unexpected shader initializer');return node.text}
const vs=literal('vs'),fs=literal('fs'),bloomFs=literal('bloomFs')
const bloomVs=vs.replace('uniform float uMouseActive, uPixel, uColorMixT, uLoading;', 'uniform float uMouseActive, uPixel, uColorMixT, uLoading, uBloomSize;').replace('gl_PointSize = sz * uPixel * uPointScale;', 'gl_PointSize = sz * uPixel * uPointScale * uBloomSize;')
let output=`export const skullAssetPath='/assets/@mineradio/skull-decimation-points.bin';\n// Mineradio GPL-3.0-only. Generated visual and beat runtime; see cover-upstream.json.\nexport const coverVertexShader=${JSON.stringify(vs)};\nexport const coverFragmentShader=${JSON.stringify(fs)};\nexport const coverBloomVertexShader=${JSON.stringify(bloomVs)};\nexport const coverBloomFragmentShader=${JSON.stringify(bloomFs)};\nexport function createCoverGeometry(THREE, grid) {\nconst PLANE_SIZE=${variable(0,'PLANE_SIZE').getText(sources[0].ast)};\nlet positions,uvs,aRand;\n${fn(1,'clampRange')}\n${fn(1,'normalizeCoverResolution')}\n${fn(1,'coverParticleGridForResolution')}\n${fn(0,'buildCoverParticleGeometry')}\nreturn buildCoverParticleGeometry(grid);\n}\nexport function createCoverUniforms(THREE,textures,pixelRatio){\nconst {coverTex,prevCoverTex,coverEdgeTex,rippleTex,dotTexture}=textures;\nconst renderer={getPixelRatio:()=>pixelRatio};\nreturn ${variable(0,'uniforms').getText(sources[0].ast)};\n}\nexport function createCoverDotTexture(THREE,document){\n${fn(0,'makeDotTexture')}\nreturn makeDotTexture();\n}\n`
const skullVariables=['SKULL_PRESET_INDEX','SKULL_MODEL_BASE_ROTATION_X','SKULL_MODEL_BASE_ROTATION_Y','SKULL_MODEL_SCALE','SKULL_MODEL_BASE_POSITION','skullBaseColors','skullTintScratch'].map(name=>`const ${name}=${variable(2,name).getText(sources[2].ast)};`).join('\n')
const skullFunctions=['effectiveSkullVisualTint','syncSkullParticleColors','buildSkullParticleGeometryFromAsset','skullPushPoint','skullPushCurve','createSkullParticleLayer','isSkullShelfCompositionActive','skullBreathOffset','updateSkullParticleLayer'].map(name=>fn(2,name)).join('\n\n')
output+=`export function createSkullLayer(THREE,scene,points,uniforms,dotTexture,fx,stageLyrics={}){\nlet skullParticleGroup=null;\nconst skullParticleAsset={data:points};\nconst fxDefaults={visualTintColor:'#9db8cf'};\nlet skullAmpPulse=0,skullBeatFlash=0,skullJawOpen=0,skullParticleOpacity=0,skullWheelZoom=0,skullShelfCameraMix=0,beatPulse=0,bass=0,mid=0,shelfVisibility=0;\nconst shelfPinnedOpen=false,orbit={centerLocked:false},headParallax={active:false},gestureRotation={x:0,y:0},shelfManager={getMode:()=>fx.shelf,hasOpenContent:()=>shelfVisibility>.18};\nfunction loadSkullParticleAsset(){}\n${fn(1,'clampRange')}\n${fn(1,'normalizeHexColor')}\n${skullVariables}\n${skullFunctions}\nreturn {points:createSkullParticleLayer(),get beatFlash(){return skullBeatFlash;},update(dt,ctx){fx=ctx.fx;beatPulse=ctx.beat||0;bass=ctx.bass||0;mid=ctx.mid||0;gestureRotation.x=ctx.rotationX||0;gestureRotation.y=ctx.rotationY||0;shelfVisibility=skullShelfCameraMix=ctx.shelfMix||0;syncSkullParticleColors();updateSkullParticleLayer(dt);}};\n}\n`
output+=`export function defaultOrbitStateForPreset(p){
 const SONIC_PRESET_INDEX=7,SONIC_ORBIT_BASELINE={theta:0,phi:.18,radius:8.4};
 return original(p);
 ${fn(5,'defaultOrbitStateForPreset').replace('function defaultOrbitStateForPreset(', 'function original(')}
}\n`;
const lensBody=fn(6,'updateCamera').slice(fn(6,'updateCamera').indexOf('  var cameraShake'),-1);
// Keep the original pulse/ripple math; DOM card animation belongs to Vue.
const transitionTrigger=fn(3,'triggerPresetParticleTransition').split('  var card =')[0]+'}';
const rippleTrigger=fn(4,'triggerRipple').replace('  var r =', '  rippleActiveCount = Math.max(1, rippleActiveCount);\n  var r =');
output+=`export function createCoverTransition(THREE){
const RIPPLE_MAX=12,PLANE_SIZE=4.8;
const rippleData=new Float32Array(RIPPLE_MAX*4);
const rippleTex=new THREE.DataTexture(rippleData,1,RIPPLE_MAX,THREE.RGBAFormat,THREE.FloatType);
rippleTex.minFilter=rippleTex.magFilter=THREE.NearestFilter;
const ripples=Array.from({length:RIPPLE_MAX},()=>({x:0,y:0,age:-10,str:0}));
let rippleIdx=0,lastRippleAt=0,lastBassRising=false,rippleActiveCount=0,bass=0,camPunch=0;
const BASS_THRESHOLD=.30,RIPPLE_COOLDOWN=.32,regions=[];
for(let ry=0;ry<3;ry++)for(let rx=0;rx<3;rx++)regions.push({x:(rx/2-.5)*PLANE_SIZE*.72,y:(ry/2-.5)*PLANE_SIZE*.72});
let fx={scatter:0,point:1};
const presetTransition={active:false,start:0,duration:.24,from:0,to:0};
const uniforms={uTime:{value:0},uScatter:{value:0},uBurstAmt:{value:0},uPointScale:{value:1},uRippleCount:{value:0}};
function syncFxUniforms(){uniforms.uScatter.value=fx.scatter;uniforms.uPointScale.value=fx.point;}
${rippleTrigger}
${fn(4,'updateRipples')}
${transitionTrigger}
${fn(3,'tickPresetTransition')}
return {texture:rippleTex,step(time,dt,config,from,to,bassValue){
 fx=config;uniforms.uTime.value=time;bass=bassValue;
 if(!presetTransition.active)syncFxUniforms();
 if(from!==to)triggerPresetParticleTransition(from,to);
 uniforms.uBurstAmt.value*=.90;tickPresetTransition();updateRipples(dt);
 return {scatter:uniforms.uScatter.value,point:uniforms.uPointScale.value,burst:uniforms.uBurstAmt.value,rippleCount:uniforms.uRippleCount.value};
},addCameraPulse(punch){camPunch=Math.max(camPunch,punch);},updateCameraLens(camera,fx,beatCam,djMode){
 const BASE_FOV=45;
 ${fn(1,'clampRange')}
 ${lensBody}
},dispose(){rippleTex.dispose();}};
}\n`;
const focusUpdate=fn(6,'updateCamera').slice(fn(6,'updateCamera').indexOf('  var fa ='),fn(6,'updateCamera').indexOf('  var cameraShake'));
output+=`export function createShelfFocus(THREE){
 const orbit=${variable(5,'orbit').getText(sources[5].ast)},camera=new THREE.PerspectiveCamera(45,1,.1,90),ZERO_VEC=new THREE.Vector3();
 const position=new THREE.Vector3(),lookAt=new THREE.Vector3(),beatCam={punch:0};
 const PEEK_HIDE_DELAY=${variable(7,'PEEK_HIDE_DELAY').getText(sources[7].ast)};
 let fx={},portrait=false,camPunch=0,wanted=null,pending=0,initialized=false;
 const focusHover={wantType:null};
 function unlockCenteredView(){orbit.centerLocked=false;}
 function shelfLayoutProfile(){return {portrait};}
 ${fn(1,'clampRange')}
 ${fn(5,'shortestAngleDelta')}
 ${fn(6,'shouldUseWallpaperSafeShelfCamera')}
 function requestStageLyricCameraSnap(){}
 function shelfSummonSettings(){return {cameraEnterSpeed:clampRange(Number(fx.shelfCameraEnterSpeed)||.24,.2,1.5),cameraExitSpeed:clampRange(Number(fx.shelfCameraExitSpeed)||.24,.2,1.5)};}
 ${fn(6,'activateFocusZone')}
 function updateFocusCamera(){${focusUpdate}}
 return {get active(){return orbit.focus.active;},reset(){initialized=false;wanted=null;pending=0;orbit.focus.active=false;orbit.focus.type=null;},
 step(dt,baseline,target,worldScale,config,type,isPortrait,motion=null){
 fx=config;portrait=isPortrait;orbit.cineTheta=motion?.theta||0;orbit.cinePhi=motion?.phi||0;orbit.cineRadius=motion?.radius||0;beatCam.punch=motion?.punch||0;
 const x=baseline.x/worldScale,y=baseline.y/worldScale,z=baseline.z/worldScale;
 orbit.userTheta=Math.atan2(x,z);orbit.userPhi=Math.atan2(y,Math.hypot(x,z));orbit.userRadius=Math.hypot(x,y,z);
 ZERO_VEC.copy(target).multiplyScalar(1/worldScale);
 if(!initialized){orbit.theta=orbit.userTheta;orbit.phi=orbit.userPhi;orbit.radius=orbit.userRadius;orbit.lookAt.copy(ZERO_VEC);initialized=true;}
 if(fx.shelfCameraMode!=='dynamic'&&type!=='queue'){type=null;if(/^shelf-/.test(String(orbit.focus.type||'')))orbit.focus.active=false;}
 focusHover.wantType=type;
 if(type!==wanted){wanted=type;pending=0;}
 pending+=Math.max(0,dt);
 if(type&&(type==='queue'||pending>=.26)&&(!orbit.focus.active||orbit.focus.type!==type))activateFocusZone(type);
 if(!type&&pending>=(orbit.focus.type==='queue'?PEEK_HIDE_DELAY/1000:.12))orbit.focus.active=false;
 updateFocusCamera();
 position.copy(camera.position).multiplyScalar(worldScale);lookAt.copy(orbit.lookAt).multiplyScalar(worldScale);
 const punch=camPunch;camPunch=0;
 return {position,lookAt,punch};
 }};
}\n`;
const beatFunctions=['beatEventTime','easeBeatCamera','updateCinemaDynamics','cameraDynamicsScale','mergeRealtimeBeatCamera','scheduleBeatCamera','updateBeatCamera','alignBeatCameraCursorToTime','resetBeatCameraSync','resetRealtimeBeatEngine','applyCinemaProfileFromBeatMap','cinemaTrackNameHint','resetCinemaTrackProfile','updateCinemaTrackProfile'].map(name=>fn(8,name)).join('\n');
const mrTick=fn(10,'tickBeatMap').split('  while (beatMapNextIdx')[0]+'}';
const djTick=fn(10,'tickPodcastDjBeatMap').split('  while (djBeatPulseNextIdx')[0]+'}';
output+=`export function createBeatCamera(){
 const beatCam=${variable(9,'beatCam').getText(sources[9].ast)},cinemaDynamics=${variable(9,'cinemaDynamics').getText(sources[9].ast)},cinemaTrackProfile=${variable(9,'cinemaTrackProfile').getText(sources[9].ast)},rtBeat=${variable(9,'rtBeat').getText(sources[9].ast)},djMode=${variable(9,'djMode').getText(sources[9].ast)};
 const orbit={rotating:false,focus:{active:false},cineTheta:0,cinePhi:0,cineRadius:0},uniforms={uTime:{value:0}};
 let fx={cinema:true,cinemaShake:.5},audio={currentTime:0,paused:true},currentBeatMap=null,currentDjBeatMap=null,djBeatMapNextIdx=0,djBeatPulseNextIdx=0,cinemaT=0,camPunch=0,liveCamAvg=0,liveCamPeak=.28,liveCamLastRaw=0,lastSession='',lastMap=null,lastMode=false,lastPlaying=false,lastAudioSample=null,lastPreparedTime=NaN,lastLiveEvent=null,beatMapNextIdx=0,scheduledBeatPulse=0,scheduledBeatFlag=false;
 const clamp01=value=>Math.max(0,Math.min(1,value)),isPodcastSong=()=>djMode.active;
 ${fn(1,'clampRange')}
 ${beatFunctions}
 ${fn(10,'syncPodcastDjMapCursor')}
 ${fn(10,'syncBeatMapPlaybackCursor')}
 ${fn(10,'triggerScheduledBeat')}
 ${fn(10,'tickBeatMap').replace('function tickBeatMap()', 'function tickFullBeatMap()')}
 ${fn(10,'tickPodcastDjBeatMap').replace('function tickPodcastDjBeatMap()', 'function tickFullDjBeatMap()')}
 function syncBeatCameraToTime(t){resetBeatCameraSync(t);alignBeatCameraCursorToTime(t);}
 ${mrTick}
 ${djTick}
 ${fn(6,'updateCinema')}
 function reset(t){syncBeatMapPlaybackCursor(t,false);scheduledBeatPulse=0;scheduledBeatFlag=false;lastLiveEvent=null;}
 function prepare(ctx){
 audio.currentTime=Math.max(0,Number(ctx.time)||0);audio.paused=!ctx.playing;
 fx={cinema:ctx.enabled,cinemaShake:ctx.shake};djMode.active=ctx.mode==='dj';orbit.rotating=!!ctx.dragging;orbit.focus.active=!!ctx.focused;
 currentBeatMap=djMode.active?null:ctx.map;currentDjBeatMap=djMode.active?ctx.map:null;
 const changed=lastSession!==ctx.session||lastMap!==ctx.map||lastMode!==djMode.active;
 if(changed){cinemaDynamics.avg=0;cinemaDynamics.lowAvg=0;cinemaDynamics.peak=.30;cinemaDynamics.scale=.82;resetCinemaTrackProfile(ctx.song||{});lastAudioSample=null;orbit.cineTheta=orbit.cinePhi=orbit.cineRadius=0;reset(audio.currentTime);applyCinemaProfileFromBeatMap(ctx.map);}
 else if((ctx.playing&&!lastPlaying)||Math.abs(audio.currentTime-lastPreparedTime)>.55||audio.currentTime<lastPreparedTime-.05)reset(audio.currentTime);
 lastSession=ctx.session;lastMap=ctx.map;lastMode=djMode.active;lastPlaying=ctx.playing;lastPreparedTime=audio.currentTime;
 }
 function acceptLive(beat){if(!audio.paused&&beat?.hit&&beat!==lastLiveEvent){scheduleBeatCamera(beat,'live');lastLiveEvent=beat;}}
 return {sample(ctx){
 prepare(ctx);
 if(audio.paused)return {pulse:0,onset:false};
 rtBeat.lastHitAt=ctx.realtime.lastHitAt;rtBeat.tempoGap=ctx.realtime.tempoGap;rtBeat.tempoConfidence=ctx.realtime.tempoConfidence;
 acceptLive(ctx.liveBeat);
 tickFullDjBeatMap();tickFullBeatMap();
 const value={pulse:scheduledBeatPulse,onset:scheduledBeatFlag};scheduledBeatFlag=false;
 scheduledBeatPulse*=Math.pow(0.32,ctx.dt);
 return value;
 },step(ctx){
 prepare(ctx);
 if(ctx.audioSample)rtBeat.tempoConfidence=ctx.audioSample.tempoConfidence||0;
 acceptLive(ctx.liveBeat);
 if(djMode.active)tickPodcastDjBeatMap();else tickBeatMap();
 if(ctx.audioSample){if(ctx.playing&&ctx.audioSample.id!==lastAudioSample){updateCinemaDynamics(ctx.audioSample.energy,ctx.audioSample.low);updateCinemaTrackProfile(ctx.audioSample.profile);lastAudioSample=ctx.audioSample.id;}}else updateCinemaDynamics(ctx.energy||0,ctx.low||0);
 updateCinema(Math.max(0,Math.min(.1,ctx.dt)));
 return {punch:beatCam.punch,thetaKick:beatCam.thetaKick,phiKick:beatCam.phiKick,radiusKick:beatCam.radiusKick,rollKick:beatCam.rollKick,theta:orbit.cineTheta,phi:orbit.cinePhi,radius:orbit.cineRadius,eventCount:beatCam.events.length,sectionEnergy:djMode.sectionEnergy,sectionChange:djMode.sectionChange,profileScale:cinemaTrackProfile.scale,profileFrames:cinemaTrackProfile.frames};
 }};
}\n`;
// The original detector consumes waveform data only to calculate RMS. The host
// supplies actual decoded PCM RMS (or WebAudio RMS), never a synthesized waveform.
let realtimeProcess=fn(8,'processRealtimeBeatEngine');
for(const line of ['  beatAnalyser.getByteFrequencyData(beatFrequencyData);\\n','  beatAnalyser.getByteTimeDomainData(beatTimeDomainData);\\n']){
 const actual=line.replace('\\n','\n');if(!realtimeProcess.includes(actual))throw Error('Missing realtime analyser read');
 realtimeProcess=realtimeProcess.replace(actual,'');
}
const rmsStart=realtimeProcess.indexOf('  var rms = 0;'),rmsEnd=realtimeProcess.indexOf('\n\n  function follow',rmsStart);
if(rmsStart<0||rmsEnd<rmsStart)throw Error('Missing original realtime RMS block');
realtimeProcess=realtimeProcess.slice(0,rmsStart)+'  var rms = liveRms;'+realtimeProcess.slice(rmsEnd);
output+=`export function createRealtimeBeatDetector(){
 const rtBeat=${variable(9,'rtBeat').getText(sources[9].ast)},djMode=${variable(9,'djMode').getText(sources[9].ast)},beatCam=${variable(9,'beatCam').getText(sources[9].ast)};
 const audio={currentTime:0,paused:true},audioCtx={sampleRate:44100},beatAnalyser={fftSize:2048};
 let beatFrequencyData=new Uint8Array(0),liveRms=0,sonicCamera=null,lastTime=null,lastMode=false;
 const clamp01=value=>Math.max(0,Math.min(1,value));
 function readSonicRealtimeCameraSample(){return sonicCamera;}
 const beatBandRangeCache=Object.create(null);
 ${fn(8,'beatBandRms')}
 ${fn(8,'resetRealtimeBeatEngine')}
 ${realtimeProcess}
 return {reset(){lastTime=null;resetRealtimeBeatEngine();},step(ctx){
 audio.currentTime=ctx.time;audio.paused=!ctx.playing;audioCtx.sampleRate=ctx.sampleRate;beatAnalyser.fftSize=ctx.fftSize;
 djMode.active=ctx.mode==='dj';beatFrequencyData=ctx.bins;liveRms=ctx.rms;sonicCamera=ctx.sonicCamera||null;
 if(lastTime===null||Math.abs(ctx.time-lastTime)>.55||ctx.time<lastTime-.05||lastMode!==djMode.active||!ctx.playing)resetRealtimeBeatEngine();
 lastTime=ctx.time;lastMode=djMode.active;
 const event=processRealtimeBeatEngine(ctx.dt);
 return {event,pulse:rtBeat.pulse,score:rtBeat.score,count:rtBeat.beatCount,lastHitAt:rtBeat.lastHitAt,tempoGap:rtBeat.tempoGap,tempoConfidence:rtBeat.tempoConfidence};
 }};
}\n`;
if(/fetch\(|\/api\/|playQueue|localStorage|addEventListener|window\./.test(output))throw Error('Unexpected runtime in cover presentation')
writeFileSync(resolve(root,'cover-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
const assetSource='public/assets/skull-decimation-points.bin',assetTarget='public/assets/@mineradio/skull-decimation-points.bin',asset=readFileSync(resolve(source,assetSource))
mkdirSync(dirname(resolve(app,assetTarget)),{recursive:true});writeFileSync(resolve(app,assetTarget),asset)
writeFileSync(resolve(root,'cover-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,assets:[{source:assetSource,target:assetTarget,sha256:hash(asset)}],generated:{path:'cover-upstream.js',sha256:hash(output)},scope:'Original cover shader, geometry, skull motion, MR/DJ camera, scheduled map pulse and realtime beat detector; host-provided live signal inputs only. No pointer hooks, player/provider calls or wallpaper runtime.',adaptations:['Shelf focus extracts activateFocusZone and the target/interpolation block of updateCamera. Host frame time replaces source timers, and source portrait threshold is retained. Host SceneOrbit owns free 360-degree input; source recenter and wallpaper lyric-snap hooks are excluded. Queue hover uses the original immediate focus and PEEK_HIDE_DELAY exit; Existing maps use the original MR/DJ camera scheduling, envelopes and cinema drift with an audio-clock-only host context. Realtime detection directly extracts the original process/reset/band functions. The host supplies actual decoder PCM RMS or WebAudio RMS in place of the source waveform-to-RMS loop; no synthetic waveform is used. Analysis, provider audio and full-file reads are excluded.','Shared globals are factory parameters. Geometry scratch arrays remain local.','Bloom shader uses the exact two original string replacements.','Textures and live uniforms are supplied by the Tauri music stage.','Original preset pulse and bass ripples run in a presentation-only factory; DOM card animation is excluded. External trigger marks ripple activity so idle preset ripples upload on the next tick. Camera pulse, roll and FOV easing use the original updateCamera lens statements; the host supplies explicit beat/visual state.','Original map pulse ticks/trigger gates share the camera profile, dynamics and detector lock; the audio-sample hook returns the pulse before original time-based decay. Visual-only ticks advance camera scheduling without creating extra pulses.','Host seek isolation resets both mapped cursors/pulse and the realtime detector on a backward timestamp jump over 50ms, including jumps smaller than the existing 550ms discontinuity threshold.','Skull asset loading is host-owned; extracted model runtime receives validated points only. Camera/shelf state is passed as explicit values.']},null,2)+'\n')
console.log('Imported original cover/bloom shaders, geometry and dot texture.')
