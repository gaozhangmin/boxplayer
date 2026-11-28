import type * as T from 'three'
export const skullAssetPath:string
export const coverVertexShader:string,coverFragmentShader:string,coverBloomVertexShader:string,coverBloomFragmentShader:string
export function createCoverGeometry(three:typeof T,grid:number):T.BufferGeometry
export function createCoverDotTexture(three:typeof T,document:Document):T.CanvasTexture
export function createCoverUniforms(three:typeof T,textures:{coverTex:T.Texture;prevCoverTex:T.Texture;coverEdgeTex:T.Texture;rippleTex:T.Texture;dotTexture:T.Texture},pixelRatio:number):Record<string,T.IUniform>
export function createSkullLayer(three:typeof T,scene:T.Scene,points:Float32Array,uniforms:Record<string,T.IUniform>,dotTexture:T.Texture,fx:Record<string,unknown>,palette?:Record<string,unknown>):{
 points:T.Points<T.BufferGeometry,T.ShaderMaterial>|null
 readonly beatFlash:number
 update(dt:number,ctx:{fx:Record<string,unknown>;beat:number;bass:number;mid:number;rotationX:number;rotationY:number;shelfMix:number}):void
}

export function createCoverTransition(three:typeof T):{texture:T.DataTexture;step(time:number,dt:number,config:{scatter:number;point:number},from:number,to:number,bass:number):{scatter:number;point:number;burst:number;rippleCount:number};addCameraPulse(punch:number):void;updateCameraLens(camera:T.PerspectiveCamera,fx:{cinemaShake:number},beatCam:{punch:number;radiusKick:number;rollKick:number},djMode:{active:boolean}):void;dispose():void}

export function defaultOrbitStateForPreset(p:number):{theta:number;phi:number;radius:number}

export type ShelfFocusType='shelf-side'|'shelf-stage'|'shelf-detail'|'queue'|null
export function createShelfFocus(three:typeof T):{readonly active:boolean;reset():void;step(dt:number,baseline:T.Vector3,target:T.Vector3,worldScale:number,config:{preset:number;shelfCameraMode:string;shelfCameraEnterSpeed:number;shelfCameraExitSpeed:number},type:ShelfFocusType,portrait:boolean,motion?:Pick<BeatCameraMotion,'theta'|'phi'|'radius'|'punch'>|null):{position:T.Vector3;lookAt:T.Vector3;punch:number}}

export type BeatCameraMotion={punch:number;thetaKick:number;phiKick:number;radiusKick:number;rollKick:number;theta:number;phi:number;radius:number;eventCount:number;sectionEnergy:number;sectionChange:number;profileScale:number;profileFrames:number}
export interface BeatCameraContext {dt:number;time:number;playing:boolean;enabled:boolean;shake:number;mode:string;session:string;map:object|null;energy:number;low:number;dragging?:boolean;focused?:boolean;liveBeat?:RealtimeBeatEvent|null;audioSample?:import('./audio-visual-upstream').CameraAudioSample;song?:{name:string;artist:string}}
export interface ScheduledBeatResult {pulse:number;onset:boolean}
export interface ScheduledBeatInput {dt:number;time:number;realtime:{lastHitAt:number;tempoGap:number;tempoConfidence:number};liveBeat:RealtimeBeatEvent|null}
export function createBeatCamera():{step(ctx:BeatCameraContext):BeatCameraMotion;sample(ctx:BeatCameraContext&ScheduledBeatInput):ScheduledBeatResult}

export interface RealtimeBeatEvent {hit:boolean;time?:number;strength?:number;confidence?:number;low:number;body:number;vocal?:number;snap:number;mass?:number;sharpness?:number;tempoAssist?:boolean;tempoGap?:number;tempoConfidence?:number;combo?:string;score:number;lowDominance?:number;dj?:boolean}
export interface RealtimeBeatFrame {dt:number;time:number;playing:boolean;sampleRate:number;fftSize:number;bins:Uint8Array;rms:number;mode?:string;sonicCamera?:{lowPresence:number;lowAttack:number;score:number;lowDominance:number;lowFluxDominance:number;strength:number}|null}
export function createRealtimeBeatDetector():{reset():void;step(frame:RealtimeBeatFrame):{event:RealtimeBeatEvent|null;pulse:number;score:number;count:number;lastHitAt:number;tempoGap:number;tempoConfidence:number}}
