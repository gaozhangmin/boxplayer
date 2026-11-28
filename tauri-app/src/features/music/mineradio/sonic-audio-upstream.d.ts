import type {RealtimeBeatFrame} from './cover-upstream'
export interface SonicAudioSettings {
 sonicAudioMonitorEnabled:boolean
 sonicAudioAutoTrack:boolean
 sonicAudioSensitivity:number
 sonicAudioBandStart:number
 sonicAudioBandEnd:number
 sonicAudioThreshold:number
 sonicAudioPulseStrength:number
}
export type SonicAudioFrame=Record<string,number|boolean|string>
export interface SonicAudioSnapshot {frame:SonicAudioFrame;panelOpen:boolean;rawLength:number;baseBins:number;sampleRate:number;fftSize:number;autoBandStart:number;autoBandEnd:number;lastOnsetAt:number}
export interface SonicAudioCapture extends SonicAudioSnapshot {raw:Uint8Array}
export const sonicAudioDefaults:SonicAudioSettings
export function normalizeSonicAudioConfig(raw:Partial<SonicAudioSettings>):SonicAudioSettings
export function createSonicAudioMonitor():{
 reset():void
 step(ctx:{bins:Uint8Array|null;dt:number;time:number;playing:boolean;sampleRate:number;fftSize:number;fx:Partial<SonicAudioSettings>;beat?:number;now?:number}):SonicAudioFrame|null
 camera():NonNullable<RealtimeBeatFrame['sonicCamera']>|null
 snapshot():SonicAudioSnapshot
 capture():SonicAudioCapture
}
export function drawSonicAudioFrame(ctx:CanvasRenderingContext2D,canvas:Pick<HTMLCanvasElement,'width'|'height'>,snapshot:Pick<SonicAudioCapture,'frame'|'raw'>):void
