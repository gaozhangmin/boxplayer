import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {createRealtimeBeatDetector,createBeatCamera} from '@/features/music/mineradio/cover-upstream'
import {OriginalRealtimeBeatEngine} from '@/features/music/mineradio/OriginalRealtimeBeatEngine'
const snapshot=(path:string)=>readFileSync(`src/features/music/mineradio/source-audit/${path.replaceAll('/','__')}.txt`,'utf8')
function reference(){
 const text=snapshot('public/js/modules/01-scene/02-beat-camera-runtime.js'),state=snapshot('public/js/modules/00-state/03-beat-dj-state.js')
 const source=ts.createSourceFile('beat.js',text,ts.ScriptTarget.Latest,true),defaults=ts.createSourceFile('state.js',state,ts.ScriptTarget.Latest,true)
 const fn=(name:string)=>source.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name)!.getText(source)
 const init=(name:string)=>defaults.statements.filter(ts.isVariableStatement).flatMap(s=>[...s.declarationList.declarations]).find(d=>d.name.getText(defaults)===name)!.initializer!.getText(defaults)
 return vm.runInNewContext(`const rtBeat=${init('rtBeat')},djMode=${init('djMode')};const beatCam={realtimeMinInterval:.460};const audio={currentTime:0,paused:false},audioCtx={sampleRate:48000},beatFrequencyData=new Uint8Array(1024),beatTimeDomainData=new Uint8Array(2048),beatBandRangeCache=Object.create(null),beatAnalyser={fftSize:2048,getByteFrequencyData(){},getByteTimeDomainData(){}};const clamp01=v=>Math.max(0,Math.min(1,v));function readSonicRealtimeCameraSample(){return null;} ${fn('beatBandRms')} ${fn('resetRealtimeBeatEngine')} ${fn('processRealtimeBeatEngine')} returnValue={step(time,bins,pcm,dj){audio.currentTime=time;djMode.active=dj;beatFrequencyData.set(bins);beatTimeDomainData.set(pcm);if(time===0)resetRealtimeBeatEngine();return processRealtimeBeatEngine(.05)}};returnValue`) as {step:(time:number,bins:Uint8Array,pcm:Uint8Array,dj:boolean)=>unknown}
}
it.each(['mr','dj'])('matches the audited original detector through actual frequency and byte-PCM inputs in %s mode',mode=>{
 const original=reference(),detector=createRealtimeBeatDetector();let hits=0
 for(let frame=0;frame<200;frame++){
  const bins=new Uint8Array(1024),pcm=new Uint8Array(2048)
  const kick=frame%10<2
  if(kick)bins.fill(220,1,9)
  pcm.fill(kick?160:128)
  const time=frame*.05,expected=original.step(time,bins,pcm,mode==='dj')
  const actual=detector.step({dt:.05,time,playing:true,sampleRate:48000,fftSize:2048,bins,rms:kick?.25:0,mode})
  expect(JSON.parse(JSON.stringify(actual.event))).toEqual(JSON.parse(JSON.stringify(expected)))
  if(actual.event?.hit)hits++
 }
 expect(hits).toBeGreaterThan(4)
})
it('runs each native sample once, keeps pause clear, and starts warmup again after seek',()=>{
 const engine=new OriginalRealtimeBeatEngine(),bins=new Uint8Array(1024);bins.fill(220,1,9)
 const input={sampleRate:48000,fftSize:2048,rms:.25,time:1,frameId:1}
 const first=engine.update(bins,16,true,input)
 expect(first.original).toBe(true);expect(first.justHit).toBe(false)
 expect(engine.update(bins,16,true,input).liveEvent).toBeNull()
 expect(engine.update(bins,16,true,{...input,time:30,frameId:2}).justHit).toBe(false)
 expect(engine.update(bins,16,false).justHit).toBe(false)
 expect(engine.update(bins,16,true,{sampleRate:48000,fftSize:2048}).original).toBeUndefined()
})
it('routes live hits through original camera envelopes even without a preanalysed map',()=>{
 const camera=createBeatCamera(),ctx={dt:.016,time:1,playing:true,enabled:true,shake:.5,mode:'mr',session:'live',map:null,energy:.5,low:.6}
 const idle=camera.step(ctx)
 const hit=camera.step({...ctx,time:1.02,liveBeat:{hit:true,time:1.02,strength:.9,confidence:.9,low:.8,body:.2,snap:.1,score:.9}})
 expect(idle.eventCount).toBe(0);expect(hit.eventCount).toBeGreaterThan(0)
 expect(camera.step({...ctx,time:1.05}).punch).toBeGreaterThan(0)
})
