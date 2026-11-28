import type {ScheduledBeatResult,RealtimeBeatEvent} from './cover-upstream'
import type {SonicAudioFrame,SonicAudioSettings} from './sonic-audio-upstream'
export interface CinemaAudioProfile {energy:number;low:number;vocal:number;melody:number;lowOnset:number;energyOnset:number}
export interface CameraAudioSample {id:number;profile:CinemaAudioProfile;energy:number;low:number;tempoConfidence:number}
export interface VisualAudioFrame {bass:number;mid:number;treble:number;energy:number;pulse:number;sunEnergy:number;vinylSpin:number}
export interface AudioVisualMap {cameraBeats?:readonly unknown[];pulseBeats?:readonly unknown[];beats?:readonly unknown[];kicks?:readonly unknown[];tempoSource?:string;duration?:number;partialUntilSec?:number}
export interface VisualAudioContext {preset:number;intensity:number;speed:number;dt:number;mode?:string;sectionEnergy?:number;sectionChange?:number}
export interface AudioVisualSample {energy:number;bass:number;mid:number;treble:number;pulse:number;onset:boolean;sunEnergy:number;liveEvent:RealtimeBeatEvent|null;profile:CinemaAudioProfile;dynamicsEnergy:number;dynamicsLow:number;normalized:{low:number;melody:number;treble:number;energy:number;vocal:number;lowOnset:number;energyOnset:number}}
export function createAudioVisualEnvelope():{
 reset():void
 step(ctx:{bins:Uint8Array;rms:number;sampleRate:number;fftSize:number;time:number;dt:number;mode?:string;map?:AudioVisualMap|null;mapPulse?:number;scheduledBeat?:(liveBeat:RealtimeBeatEvent|null)=>ScheduledBeatResult;fx?:Partial<SonicAudioSettings>;realtimeBeat:RealtimeBeatEvent|null;monitor?:(pulse:number)=>SonicAudioFrame|null}):AudioVisualSample
 render(ctx:VisualAudioContext):VisualAudioFrame
}
