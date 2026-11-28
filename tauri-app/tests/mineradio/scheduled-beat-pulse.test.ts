import {expect,it,vi} from 'vitest'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {createBeatCamera,type BeatCameraContext,type ScheduledBeatInput} from '@/features/music/mineradio/cover-upstream'
import {OriginalRealtimeBeatEngine} from '@/features/music/mineradio/OriginalRealtimeBeatEngine'
const snapshot=(path:string)=>readFileSync(`src/features/music/mineradio/source-audit/${path.replaceAll('/','__')}.txt`,'utf8')
const parse=(path:string)=>ts.createSourceFile(path,snapshot(path),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const mapSource=parse('public/js/modules/03-beat/04-beat-map-runtime.js'),cameraSource=parse('public/js/modules/01-scene/02-beat-camera-runtime.js'),defaults=parse('public/js/modules/00-state/03-beat-dj-state.js')
const fn=(source:ts.SourceFile,name:string)=>source.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name)!.getText(source)
const initial=(name:string)=>defaults.statements.filter(ts.isVariableStatement).flatMap(n=>[...n.declarationList.declarations]).find(d=>d.name.getText(defaults)===name)!.initializer!.getText(defaults)
function reference(mode:string,map:object){
 // Run the unchanged source pulse/cursor functions. Camera scheduling is a no-op:
 // this reference uses the actual source dynamics/profile when the caller advances them.
 return vm.runInNewContext(`const clamp01=v=>Math.max(0,Math.min(1,v)),clampRange=(v,a,b)=>Math.max(a,Math.min(b,v));const beatCam=${initial('beatCam')},rtBeat=${initial('rtBeat')},djMode=${initial('djMode')},cinemaDynamics=${initial('cinemaDynamics')},cinemaTrackProfile=${initial('cinemaTrackProfile')};const audio={currentTime:0,paused:false};let currentBeatMap=null,currentDjBeatMap=null,beatMapNextIdx=0,djBeatMapNextIdx=0,djBeatPulseNextIdx=0,scheduledBeatPulse=0,scheduledBeatFlag=false;const isPodcastSong=()=>djMode.active;function scheduleBeatCamera(){}function resetBeatCameraSync(){}function alignBeatCameraCursorToTime(){}function syncBeatCameraToTime(){}
 ${['beatEventTime','updateCinemaDynamics','updateCinemaTrackProfile','cameraDynamicsScale','cinemaTrackNameHint','resetCinemaTrackProfile','applyCinemaProfileFromBeatMap'].map(n=>fn(cameraSource,n)).join('\n')}
 ${['syncBeatMapPlaybackCursor','syncPodcastDjMapCursor','tickBeatMap','tickPodcastDjBeatMap','triggerScheduledBeat'].map(n=>fn(mapSource,n)).join('\n')}
 ({start(mode,map){djMode.active=mode==='dj';currentBeatMap=djMode.active?null:map;currentDjBeatMap=djMode.active?map:null;resetCinemaTrackProfile({});applyCinemaProfileFromBeatMap(map);syncBeatMapPlaybackCursor(0,false);},dynamics(profile,energy,low){updateCinemaDynamics(energy,low);updateCinemaTrackProfile(profile);},sample(time,dt,live){audio.currentTime=time;Object.assign(rtBeat,live);tickPodcastDjBeatMap();tickBeatMap();const value={pulse:scheduledBeatPulse,onset:scheduledBeatFlag};scheduledBeatFlag=false;scheduledBeatPulse*=Math.pow(.32,dt);return value;}})`) as {dynamics:(profile:object,energy:number,low:number)=>void;start:(mode:string,map:object)=>void;sample:(time:number,dt:number,live:object)=>{pulse:number;onset:boolean}}
}
const base:BeatCameraContext={dt:.05,time:0,playing:true,enabled:true,shake:.5,mode:'mr',session:'one',map:null,energy:0,low:0}
const realtime={lastHitAt:-10,tempoGap:0,tempoConfidence:0}
const event={time:.2,strength:.8,impact:.7,body:.3,low:.8,combo:'downbeat',primary:true}
it.each(['mr','dj'])('matches original pulse triggering, live locks, caps and decay over 160 audio samples in %s',mode=>{
 const map={duration:8,cameraBeats:[event,{...event,time:1},{...event,time:2},{...event,time:3}],pulseBeats:[.1,{time:.4,strength:.2,impact:.1},{...event,time:.7}, {...event,time:1.1,dj:mode==='dj'}, {...event,time:2.5,combo:'drop'}]}
 const camera=createBeatCamera(),source=reference(mode,map);source.start(mode,map)
 let fired=0
 for(let i=0;i<160;i++){
  const time=i*.05,live=i>15&&i<38?{lastHitAt:time-.1,tempoGap:.5,tempoConfidence:.8}:realtime
  const actual=camera.sample({...base,mode,map,time,realtime:live,liveBeat:null})
  expect(actual).toEqual(source.sample(time,.05,live));if(actual.onset)fired++
 }
 expect(fired).toBeGreaterThan(1)
})
it('uses pulse events at their time, keeps camera-only events silent and consumes suppressed live-lock events',()=>{
 const camera=createBeatCamera(),map={cameraBeats:[event],pulseBeats:[{...event,time:1}]}
 const sample=(time:number,live=realtime)=>camera.sample({...base,map,time,realtime:live,liveBeat:null})
 expect(sample(0).onset).toBe(false)
 for(let t=.1;t<.95;t+=.1)expect(sample(t).pulse).toBe(0)
 expect(sample(.99).pulse).toBe(0)
 expect(sample(1,{lastHitAt:.9,tempoGap:.5,tempoConfidence:.8}).pulse).toBe(0)
 expect(sample(1.5).pulse).toBe(0)
 const onlyCamera=createBeatCamera()
 onlyCamera.sample({...base,map:{cameraBeats:[{...event,time:0}]},realtime,liveBeat:null})
 expect(onlyCamera.sample({...base,time:.1,map:null,realtime,liveBeat:null}).pulse).toBe(0)
})
it('keeps a music-tempo grid locked and observes the DJ partial-map limit',()=>{
 const camera=createBeatCamera(),map={tempoSource:'music-tempo',cameraBeats:[event,event,event,event],pulseBeats:[{...event,time:0}]}
 expect(camera.sample({...base,map,realtime:{...realtime,lastHitAt:.01,tempoGap:.5},liveBeat:null}).onset).toBe(true)
 const partial=createBeatCamera(),djMap={partialUntilSec:.3,pulseBeats:[{...event,time:.8}]}
 partial.sample({...base,mode:'dj',map:djMap,realtime,liveBeat:null})
 expect(partial.sample({...base,mode:'dj',map:djMap,time:.5,realtime,liveBeat:null}).pulse).toBe(0)
 expect(partial.sample({...base,mode:'dj',map:djMap,time:.8,realtime,liveBeat:null}).pulse).toBe(0)
})
it('resets pulse/cursors on forward and backward seek, pause/resume, map and session changes',()=>{
 const camera=createBeatCamera(),map={pulseBeats:[{...event,time:.2},{...event,time:2}]}
 const run=(time:number,extra:Partial<BeatCameraContext>={})=>camera.sample({...base,map,time,...extra,realtime,liveBeat:null})
 run(0);expect(run(.2).pulse).toBeGreaterThan(0)
 expect(run(1.2).pulse).toBe(0)
 expect(run(.1).pulse).toBe(0);expect(run(.2).onset).toBe(true)
 run(.3);expect(run(.15).pulse).toBe(0);expect(run(.2).onset).toBe(true)
 expect(run(.2,{playing:false}).pulse).toBe(0)
 expect(run(.3,{playing:true}).pulse).toBe(0)
 expect(run(.3,{map:{pulseBeats:[]}}).pulse).toBe(0)
 expect(run(.3,{session:'two'}).pulse).toBe(0)
})
it('has the same pulse decay per elapsed audio time at 20 Hz and 60 Hz',()=>{
 const end=(dt:number)=>{const camera=createBeatCamera(),map={pulseBeats:[{...event,time:0}]};let pulse=0;for(let i=0;i<=Math.round(1/dt);i++)pulse=camera.sample({...base,map,time:i*dt,dt,realtime,liveBeat:null}).pulse;return pulse}
 expect(end(1/20)).toBeCloseTo(end(1/60),12)
})
it('merges a newly scheduled beat before the same sample monitor/profile and does not repeat on visual-only frames',()=>{
 const engine=new OriginalRealtimeBeatEngine(),camera=createBeatCamera(),map={pulseBeats:[{...event,time:.1}]},bins=new Uint8Array(1024)
 const schedule=vi.fn(input=>camera.sample({...base,...input,map}))
 engine.update(bins,50,true,{sampleRate:48000,fftSize:2048,rms:0,time:0,frameId:1,beatMap:map,scheduleBeat:schedule})
 const atHit=engine.update(bins,50,true,{sampleRate:48000,fftSize:2048,rms:0,time:.1,frameId:2,beatMap:map,scheduleBeat:schedule})
 expect(atHit.justHit).toBe(true);expect(atHit.pulse).toBeGreaterThan(.4)
 const monitorPulse=engine.sonicFrame!.beat
 expect(monitorPulse).toBeCloseTo(atHit.pulse)
 const projected=engine.visual({preset:0,intensity:1,speed:1,dt:.016})!
 expect(projected.pulse).toBeCloseTo(atHit.pulse)
 engine.update(bins,16,true,{sampleRate:48000,fftSize:2048,rms:0,time:.1,frameId:2,beatMap:map,scheduleBeat:schedule})
 expect(schedule).toHaveBeenCalledTimes(2)
 engine.update(bins,16,false)
 expect(engine.visual({preset:0,intensity:1,speed:1,dt:.016})!.pulse).toBe(0)
})
it('does not requeue a live camera event when the same audio event reaches the visual step',()=>{
 const camera=createBeatCamera(),liveBeat={hit:true,time:1,strength:.95,confidence:.95,low:.9,body:.2,snap:.1,score:.9},ctx={...base,time:1}
 camera.sample({...ctx,realtime,liveBeat})
 const first=camera.step({...ctx,liveBeat}),again=camera.step({...ctx,liveBeat})
 expect(first.eventCount).toBeGreaterThan(0);expect(again.eventCount).toBe(first.eventCount)
})

it.each(['mr','dj'])('shares the previous audio profile/dynamics with original pulse strength in %s mode',mode=>{
 const map={duration:12,tempoSource:'music-tempo',cameraBeats:[event,event,event,event],pulseBeats:Array.from({length:24},(_,i)=>({...event,time:i*.4,dj:mode==='dj'}))}
 const source=reference(mode,map),camera=createBeatCamera();source.start(mode,map)
 for(let i=0;i<240;i++){
  const time=i*.05,live={...realtime,tempoConfidence:.7},energy=i%40<10?.8:.1,low=i%40<10?.9:.1
  expect(camera.sample({...base,mode,map,time,realtime:live,liveBeat:null})).toEqual(source.sample(time,.05,live))
  const profile={energy,low,vocal:.2,melody:.3,lowOnset:.1,energyOnset:.1}
  source.dynamics(profile,energy,low)
  camera.step({...base,mode,map,time,audioSample:{id:i+1,profile,energy,low,tempoConfidence:.7}})
 }
})

it('clears the realtime lock as well as map cursors after a short backward seek',()=>{
 const engine=new OriginalRealtimeBeatEngine(),bins=new Uint8Array(1024),schedule=vi.fn((_input:ScheduledBeatInput)=>({pulse:0,onset:false}))
 for(let i=0;i<40;i++){
  const kick=i%10<2;bins.fill(0);if(kick)bins.fill(220,1,9)
  engine.update(bins,50,true,{sampleRate:48000,fftSize:2048,rms:kick?.25:0,time:i*.05,frameId:i,scheduleBeat:schedule})
 }
 expect(schedule.mock.calls.some(([input])=>input.realtime.lastHitAt>0)).toBe(true)
 engine.update(bins,50,true,{sampleRate:48000,fftSize:2048,rms:0,time:1.75,frameId:41,scheduleBeat:schedule})
 expect(schedule.mock.calls.at(-1)![0].realtime.lastHitAt).toBe(-10)
})
