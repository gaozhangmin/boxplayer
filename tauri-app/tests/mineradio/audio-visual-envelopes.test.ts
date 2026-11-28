import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {createAudioVisualEnvelope,type AudioVisualSample} from '@/features/music/mineradio/audio-visual-upstream'
import {createBeatCamera,type RealtimeBeatEvent} from '@/features/music/mineradio/cover-upstream'
import {OriginalRealtimeBeatEngine} from '@/features/music/mineradio/OriginalRealtimeBeatEngine'
const original=readFileSync('src/features/music/mineradio/source-audit/public__js__modules__11-main-loop.js.txt','utf8')
function reference(){
 const sample=original.slice(original.indexOf('    var analysisSampleRate ='),original.indexOf('  } else {\n    var audioIdleDecay'))
 const projection=original.slice(original.indexOf('  audioEnergy = Math.max(smoothEnergy,'),original.indexOf('  var visualUniformPerfStart ='))
 return vm.runInNewContext(`let bass=0,mid=0,treble=0,audioEnergy=0,beatPulse=0,prevEnergy=0,smoothBass=0,smoothMid=0,smoothTreb=0,smoothEnergy=0,bassPeak=.12,midPeak=.10,treblePeak=.08,energyPeak=.10,beatOnsetFlag=false,lyricSunEnergy=0,lyricSunTarget=0,lyricSunHold=0,lyricSunAvg=0,lyricSunPeak=.55;const uniforms={uVinylSpin:{value:0}},clamp01=v=>Math.max(0,Math.min(1,v)),clampRange=(v,a,b)=>Math.max(a,Math.min(b,v));function beatBandRms(data,sr,fft,lo,hi){let sum=0,count=0;for(let i=Math.max(1,Math.floor(lo/(sr/fft)));i<=Math.min(data.length-1,Math.ceil(hi/(sr/fft)));i++){sum+=(data[i]/255)**2;count++;}return count?Math.sqrt(sum/count):0;}({run(ctx,config){const frequencyData=ctx.bins,len=frequencyData.length,audioCtx={sampleRate:ctx.sampleRate},analyser={fftSize:ctx.fftSize},audio={currentTime:ctx.time},audioStepDt=ctx.dt,fx={...ctx.fx,preset:config.preset,intensity:config.intensity,speed:config.speed},djMode={active:ctx.mode==='dj',sectionEnergy:config.sectionEnergy||0,sectionChange:config.sectionChange||0},currentBeatMap=djMode.active?null:ctx.map,currentDjBeatMap=djMode.active?ctx.map:null,beatMapBusy=false,beatAnalysisTimer=null;let bKick=0,mInst=0,tHigh=0,voc=0,rms=0,scheduledBeatFlag=false,scheduledBeatPulse=ctx.mapPulse||0,sonicAudioFrame=null,liveEvent=null,profile=null,dynamicsEnergy=0,dynamicsLow=0;for(const v of ctx.pcm)rms+=((v-128)/128)**2;rms=Math.sqrt(rms/ctx.pcm.length);beatOnsetFlag=false;const processRealtimeBeatEngine=()=>ctx.realtimeBeat;function scheduleBeatCamera(beat){liveEvent={...(ctx.realtimeBeat||{}),...beat,hit:true};}function tickPodcastDjBeatMap(){}function tickBeatMap(){}function stepSonicAudioMonitor(){return ctx.sonicFrame;}function updateCinemaDynamics(e,l){dynamicsEnergy=e;dynamicsLow=l;}function updateCinemaTrackProfile(p){profile=p;}${sample}const result={energy:Math.max(smoothEnergy,beatPulse*.30),bass:smoothBass,mid:smoothMid,treble:smoothTreb,pulse:beatPulse,onset:beatOnsetFlag,sunEnergy:lyricSunEnergy,liveEvent,profile,dynamicsEnergy,dynamicsLow,normalized:{low:rb,melody:rm,treble:rt,energy:re,vocal:voc,lowOnset:bassOnset,energyOnset}};const dt=config.dt;${projection}return{sample:result,render:{bass,mid,treble,energy:audioEnergy,pulse:beatPulse,sunEnergy:lyricSunEnergy,vinylSpin:uniforms.uVinylSpin.value}};}})`) as {run:(ctx:any,config:any)=>{sample:AudioVisualSample;render:unknown}}
}
const hit:RealtimeBeatEvent={hit:true,time:1,strength:.9,confidence:.9,low:.9,body:.2,snap:.1,mass:.8,sharpness:.1,score:.9,lowDominance:2}
const plain=(value:unknown)=>JSON.parse(JSON.stringify(value))
it.each(['mr','dj'])('matches original main-loop peaks, envelopes, map gates and preset gains in %s mode',mode=>{
 const source=reference(),runtime=createAudioVisualEnvelope();let accepted=0
 for(let frame=0;frame<240;frame++){
  const kick=frame%10===0,bins=new Uint8Array(1024),pcm=new Uint8Array(2048)
  bins.fill(kick?230:10,1,9);bins.fill(frame%7<2?130:30,20,180);pcm.fill(kick?160:132)
  const sonicFrame={sonicDetailed:true,bass:kick?.8:.05,subBass:kick?.6:0,kickEnvelope:kick?.7:0,energy:kick?.6:.04,kickFlux:kick?.2:0,kickOnset:kick?1:0,triggerPulse:0}
  const map=frame>120&&frame<180?{cameraBeats:[{},{},{},{}]}:null
  const ctx={bins,pcm,rms:kick?.25:4/128,sampleRate:48000,fftSize:2048,time:frame*.1,dt:.05,mode,map,mapPulse:frame%40===0?.4:0,fx:{sonicAudioMonitorEnabled:true},realtimeBeat:kick?{...hit,time:frame*.1}:null,sonicFrame}
  const config={preset:[0,4,5,9,12][Math.floor(frame/48)],intensity:.85,speed:.8,dt:.016,mode,sectionEnergy:.3,sectionChange:.1}
  const expected=source.run(ctx,config),sample=runtime.step({...ctx,monitor:()=>sonicFrame}),render=runtime.render(config)
  expect(plain(sample)).toEqual(plain(expected.sample));expect(plain(render)).toEqual(plain(expected.render))
  if(sample.liveEvent)accepted++
 }
 expect(accepted).toBeGreaterThan(2)
})
it('does not schedule low-confidence hits or duplicate a camera-ready map with live hits',()=>{
 const context={bins:new Uint8Array(1024),rms:.25,sampleRate:48000,fftSize:2048,time:2,dt:.05,mode:'mr',realtimeBeat:hit}
 context.bins.fill(255,1,8)
 expect(createAudioVisualEnvelope().step({...context,realtimeBeat:{...hit,confidence:.1}}).liveEvent).toBeNull()
 expect(createAudioVisualEnvelope().step({...context,map:{cameraBeats:[1,2,3,4]}}).liveEvent).toBeNull()
 expect(createAudioVisualEnvelope().step(context).liveEvent).toMatchObject({hit:true,preview:true,primary:true})
})
it('updates original track profiles once per audio sample, retains a track hint, and resets on a new session',()=>{
 const camera=createBeatCamera(),profile={energy:.8,low:.9,vocal:.1,melody:.1,lowOnset:.3,energyOnset:.2}
 const ctx={dt:.016,time:1,playing:true,enabled:true,shake:.5,mode:'mr',session:'one',map:null,energy:.8,low:.9,song:{name:'after17',artist:''},audioSample:{id:1,profile,energy:.8,low:.9,tempoConfidence:.5}}
 const first=camera.step(ctx),duplicate=camera.step({...ctx,time:1.016})
 expect(first.profileFrames).toBe(1);expect(duplicate.profileFrames).toBe(1)
 let energetic=first
 for(let i=2;i<40;i++)energetic=camera.step({...ctx,time:1+i*.05,audioSample:{...ctx.audioSample,id:i}})
 expect(energetic.profileFrames).toBe(39)
 const next=camera.step({...ctx,session:'two',time:0,song:{name:'other',artist:''},audioSample:{...ctx.audioSample,id:40}})
 expect(next.profileFrames).toBe(1);expect(next.profileScale).toBeGreaterThan(energetic.profileScale)
})
it('keeps vinyl orientation continuous while pause clears decoded music energy',()=>{
 const engine=new OriginalRealtimeBeatEngine(),bins=new Uint8Array(1024);bins.fill(220,1,8)
 const ctx={preset:0,intensity:1,speed:1,dt:.05,mode:'mr'}
 engine.update(bins,50,true,{sampleRate:48000,fftSize:2048,rms:.2,time:1})
 const first=engine.visual(ctx)!
 expect(first.vinylSpin).toBeGreaterThan(0)
 engine.update(bins,16,false)
 const paused=engine.visual({...ctx,mode:'dj',sectionEnergy:1,sectionChange:1})!
 expect(paused.vinylSpin).toBeGreaterThan(first.vinylSpin)
 expect(paused).toMatchObject({energy:0,bass:0,mid:0,treble:0,pulse:0})
 engine.update(bins,50,true,{sampleRate:48000,fftSize:2048,rms:.2,time:2})
 expect(engine.visual(ctx)!.vinylSpin).toBeGreaterThan(paused.vinylSpin)
})
it('builds sunlight from sustained upper-band energy independently of particle intensity, then clears on reset',()=>{
 const soft=createAudioVisualEnvelope(),strong=createAudioVisualEnvelope(),oneHit=createAudioVisualEnvelope(),bins=new Uint8Array(1024)
 bins.fill(255,20,700)
 const ctx={bins,rms:.65,sampleRate:48000,fftSize:2048,time:0,dt:1/60,mode:'mr',realtimeBeat:null}
 const render={preset:0,intensity:.2,speed:1,dt:1/60,mode:'mr'}
 const single=oneHit.step(ctx)
 expect(single.sunEnergy).toBe(0)
 let sun=0
 for(let i=0;i<120;i++){
  const frame={...ctx,time:i/60}
  sun=soft.step(frame).sunEnergy;strong.step(frame)
  expect(soft.render(render).sunEnergy).toBe(strong.render({...render,intensity:1.6}).sunEnergy)
 }
 expect(sun).toBeGreaterThan(.25)
 soft.reset();expect(soft.render(render).sunEnergy).toBe(0)
})
