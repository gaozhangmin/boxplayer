import {expect,it,vi} from 'vitest'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {createSonicAudioMonitor,normalizeSonicAudioConfig,sonicAudioDefaults} from '@/features/music/mineradio/sonic-audio-upstream'
import {OriginalRealtimeBeatEngine} from '@/features/music/mineradio/OriginalRealtimeBeatEngine'
import {DEFAULT_MUSIC_FX,normalizeMusicFxConfig} from '@/features/media/electron/utils/radio/FxConfig'
import {archiveCodec,musicFxToSnapshot,snapshotToMusicFx} from '@/features/music/mineradio/visualArchives'
const snapshot=(path:string)=>readFileSync(`src/features/music/mineradio/source-audit/${path.replaceAll('/','__')}.txt`,'utf8')
const plain=(value:unknown)=>JSON.parse(JSON.stringify(value))
function reference(){
 const text=snapshot('public/js/modules/03-beat/06-sonic-audio-monitor.js'),ast=ts.createSourceFile('monitor.js',text,ts.ScriptTarget.Latest,true)
 const boundary=ast.statements.findIndex(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='drawSonicAudioMonitorPanel')
 const body=ast.statements.slice(0,boundary).map(n=>n.getText(ast)).join('\n')
 const cameraText=snapshot('public/js/modules/01-scene/02-beat-camera-runtime.js'),cameraAst=ts.createSourceFile('camera.js',cameraText,ts.ScriptTarget.Latest,true)
 const camera=cameraAst.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text==='readSonicRealtimeCameraSample')!.getText(cameraAst)
 return vm.runInNewContext(`let now=0;const performance={now:()=>now},clamp01=v=>Math.max(0,Math.min(1,v)),clampRange=(v,a,b)=>Math.max(a,Math.min(b,v));${body}\n${camera}\n({step(ctx){now=ctx.now;return stepSonicAudioMonitor(ctx.bins,ctx.dt,{fx:ctx.fx,playing:ctx.playing,beat:ctx.beat,sampleRate:ctx.sampleRate,fftSize:ctx.fftSize,currentTime:ctx.time})},camera:readSonicRealtimeCameraSample,snapshot:getSonicAudioMonitorSnapshot})`) as ReturnType<typeof createSonicAudioMonitor>
}
it.each([true,false])('matches original bands, kick, trigger and camera signals with auto=%s',auto=>{
 const source=reference(),monitor=createSonicAudioMonitor();let onsets=0
 for(let frame=0;frame<160;frame++){
  const bins=new Uint8Array(1024),kick=frame%10<2
  bins.fill(kick?230:10,1,8);bins.fill(frame%7<2?120:25,20,100)
  const ctx={bins,dt:.05,time:frame*.05,now:frame*50,playing:true,sampleRate:48000,fftSize:2048,fx:{...sonicAudioDefaults,sonicAudioAutoTrack:auto},beat:0}
  const actual=monitor.step(ctx),expected=source.step(ctx)
  expect(plain(actual)).toEqual(plain(expected))
  expect(plain(monitor.camera())).toEqual(plain(source.camera()))
  expect(plain(monitor.snapshot())).toEqual(plain(source.snapshot()))
  if(Number(actual?.kickOnset)>0)onsets++
 }
 expect(onsets).toBeGreaterThan(3)
})
it('retains exact source settings and bounded manual bands through host normalization and MR2',async()=>{
 expect(normalizeSonicAudioConfig({sonicAudioBandStart:999,sonicAudioBandEnd:2,sonicAudioSensitivity:-1})).toMatchObject({sonicAudioBandStart:510,sonicAudioBandEnd:511,sonicAudioSensitivity:0})
 expect(normalizeMusicFxConfig({})).toMatchObject(sonicAudioDefaults)
 const config=normalizeMusicFxConfig({...DEFAULT_MUSIC_FX,sonicAudioAutoTrack:false,sonicAudioBandStart:32,sonicAudioBandEnd:65,sonicAudioSensitivity:43,sonicAudioThreshold:21,sonicAudioPulseStrength:77})
 const snapshot=musicFxToSnapshot(config),code=await archiveCodec.encode({name:'音域',snapshot})
 expect(snapshotToMusicFx((await archiveCodec.decode(code)).snapshot)).toEqual(config)
})
it('does not step a repeated native frame and clears old kick signals on pause, disable and seek',()=>{
 const engine=new OriginalRealtimeBeatEngine(),bins=new Uint8Array(1024);bins.fill(255,1,8)
 const format={sampleRate:48000,fftSize:2048,rms:.2,time:1,frameId:1,sonicFx:sonicAudioDefaults}
 engine.update(bins,50,true,format)
 const frame=plain(engine.sonicFrame)
 expect(frame.sonicHzDetailed).toBe(true);expect(frame.kickEnvelope).toBeGreaterThan(0)
 engine.update(bins,16,true,format);expect(plain(engine.sonicFrame)).toEqual(frame)
 engine.update(new Uint8Array(1024),50,true,{...format,time:30,frameId:2})
 expect(engine.sonicFrame?.kickEnvelope).toBe(0)
 engine.update(bins,50,true,{...format,time:30.05,frameId:3,sonicFx:{...sonicAudioDefaults,sonicAudioMonitorEnabled:false}})
 expect(engine.sonicFrame).toBeNull()
 engine.update(bins,50,false);expect(engine.sonicFrame).toBeNull()
})
it('uses the real sample format for both short legacy and current native frequency bins',()=>{
 for(const length of [128,1024]){
  const monitor=createSonicAudioMonitor(),bins=new Uint8Array(length)
  bins[Math.round(80*length*2/48000)]=255
  const frame=monitor.step({bins,dt:.05,time:0,playing:true,sampleRate:48000,fftSize:length*2,fx:sonicAudioDefaults})!
  expect(Object.values(frame).filter(v=>typeof v==='number').every(Number.isFinite)).toBe(true)
  expect(monitor.snapshot()).toMatchObject({rawLength:length,sampleRate:48000,fftSize:length*2})
 }
})
it('expires monitor captures when rendering or decoding stops delivering fresh samples',()=>{
 const clock=vi.spyOn(performance,'now').mockReturnValue(1000)
 try{
  const engine=new OriginalRealtimeBeatEngine(),bins=new Uint8Array(1024);bins.fill(220,1,8)
  engine.update(bins,50,true,{rms:.2,time:1,sampleRate:48000,fftSize:2048})
  const capture=engine.captureSonicAudio()!
  expect(capture.raw[2]).toBe(220);capture.raw[2]=0
  expect(engine.captureSonicAudio()!.raw[2]).toBe(220)
  clock.mockReturnValue(1201);expect(engine.captureSonicAudio()).toBeNull();expect(engine.sonicFrame).toBeNull()
 }finally{clock.mockRestore()}
})
