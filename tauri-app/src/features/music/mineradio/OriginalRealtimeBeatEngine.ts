import {createRealtimeBeatDetector,type RealtimeBeatFrame,type ScheduledBeatInput,type ScheduledBeatResult} from './cover-upstream'
import {RealtimeBeatEngine,type SpectrumFormat,type RealtimeBeatState} from '@/features/media/electron/utils/radio/RealtimeBeatEngine'
import {createSonicAudioMonitor,type SonicAudioFrame,type SonicAudioSettings} from './sonic-audio-upstream'
import {createAudioVisualEnvelope,type AudioVisualMap,type VisualAudioContext} from './audio-visual-upstream'
export interface LiveSpectrumFormat extends SpectrumFormat {rms?:number|null;time?:number;frameId?:number;mode?:string;sonicCamera?:RealtimeBeatFrame['sonicCamera'];sonicFx?:Partial<SonicAudioSettings>;beatMap?:AudioVisualMap|null;scheduleBeat?:(input:ScheduledBeatInput)=>ScheduledBeatResult}
/** Original detector when genuine RMS is available; old bridges retain the existing fallback. */
export class OriginalRealtimeBeatEngine {
 private detector=createRealtimeBeatDetector()
 private envelope=createAudioVisualEnvelope()
 private sampleId=0
 private visualReady=false
 private energy_=0
 get energy(){return this.state?.original?this.energy_:null}
 private sonic=createSonicAudioMonitor()
 private sonicFrame_:SonicAudioFrame|null=null
 private lastMonitorAt=-Infinity
 private lastAudioTime:number|undefined
 get sonicFrame(){return performance.now()-this.lastMonitorAt<=200?this.sonicFrame_:null}
 captureSonicAudio(){return this.sonicFrame?this.sonic.capture():null}
 visual(context:VisualAudioContext){return this.visualReady?this.envelope.render(this.state?.original?context:{...context,sectionEnergy:0,sectionChange:0}):null}
 private fallback=new RealtimeBeatEngine()
 private state:RealtimeBeatState|null=null
 private lastFrame:number|undefined
 private sampleElapsed=0
 update(bins:Uint8Array,dtMs:number,playing:boolean,format?:LiveSpectrumFormat):RealtimeBeatState{
  if(!playing||dtMs<=0||!format||typeof format.rms!=='number'||!Number.isFinite(format.rms)||format.rms<0||format.rms>1||!Number.isFinite(format.time)){
   if(this.state)this.reset()
   return this.fallback.update(bins,dtMs,playing,format)
  }
  this.sampleElapsed+=dtMs/1000
  const sonicEnabled=format.sonicFx?.sonicAudioMonitorEnabled!==false
  if(!sonicEnabled){this.sonic.reset();this.sonicFrame_=null}
  if(this.lastAudioTime!==undefined&&(Math.abs(format.time!-this.lastAudioTime)>.55||format.time!<this.lastAudioTime-.05)){this.detector.reset();this.envelope.reset();this.sonic.reset();this.sonicFrame_=null}
  if(this.state&&format.frameId!==undefined&&format.frameId===this.lastFrame){
   this.state={...this.state,justHit:false,liveEvent:null,pulse:this.state.pulse*Math.pow(.18,dtMs/1000),msSinceLastHit:this.state.msSinceLastHit+dtMs}
   return this.state
  }
  const sample=this.detector.step({dt:this.sampleElapsed,time:format.time!,playing,sampleRate:format.sampleRate,fftSize:format.fftSize,bins,rms:format.rms,mode:format.mode,sonicCamera:format.sonicCamera===undefined?this.sonic.camera():format.sonicCamera})
  // Original main-loop order: the detector sees the previous monitor frame, then
  // the same fresh FFT updates the terrain/trigger frame for the next visual tick.
  const visual=this.envelope.step({bins,rms:format.rms,sampleRate:format.sampleRate,fftSize:format.fftSize,time:format.time!,dt:this.sampleElapsed,mode:format.mode,map:format.beatMap,scheduledBeat:format.scheduleBeat?liveBeat=>format.scheduleBeat!({dt:this.sampleElapsed,time:format.time!,realtime:sample,liveBeat}):undefined,fx:format.sonicFx||{},realtimeBeat:sample.event,monitor:pulse=>{
   this.sonicFrame_=sonicEnabled?this.sonic.step({bins,dt:this.sampleElapsed,time:format.time!,playing,sampleRate:format.sampleRate,fftSize:format.fftSize,fx:format.sonicFx||{},beat:pulse,now:performance.now()}):null
   this.lastMonitorAt=performance.now();return this.sonicFrame_
  }})
  this.energy_=visual.energy
  this.visualReady=true
  this.lastAudioTime=format.time
  this.sampleElapsed=0;this.lastFrame=format.frameId
  return this.state={original:true,liveEvent:visual.liveEvent,audioSample:{id:++this.sampleId,profile:visual.profile,energy:visual.dynamicsEnergy,low:visual.dynamicsLow,tempoConfidence:sample.tempoConfidence},pulse:visual.pulse,rawOnset:sample.score,bass:visual.bass,body:visual.mid,snap:visual.treble,hitCount:sample.count,msSinceLastHit:Math.max(0,(format.time!-sample.lastHitAt)*1000),justHit:visual.onset,hitStrength:visual.liveEvent?.strength||0,cam:{thetaKick:0,phiKick:0,radiusKick:0,rollKick:0}}
 }
 reset(){this.detector.reset();this.envelope.reset();this.energy_=0;this.sonic.reset();this.sonicFrame_=null;this.lastMonitorAt=-Infinity;this.lastAudioTime=undefined;this.fallback.reset();this.state=null;this.lastFrame=undefined;this.sampleElapsed=0}
}
