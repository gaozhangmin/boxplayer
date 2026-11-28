import type * as THREE from 'three'
import type {LyricMotionProfile} from './lyric-display-upstream'
import type {LyricGlowCamera} from './lyric-glow-upstream'
export interface LyricMotionData {textMat:THREE.ShaderMaterial;textMesh?:THREE.Object3D;readability?:THREE.Object3D;context?:THREE.Object3D;lineWorldStep?:number;sparks?:THREE.Points;sparkMat?:THREE.ShaderMaterial;basePositions?:Float32Array}
export interface LyricMotionFrame {dt:number;time:number;motion:LyricMotionProfile;current?:boolean;preview?:boolean;verticalFloat?:boolean;skullMouth?:boolean;singleLine?:boolean;beatGlow?:number;camera?:Partial<LyricGlowCamera>;pulse:number;bass:number;shake?:number}
export interface LyricMotionResult {a:number;seed:number;textJitterX:number;textJitterY:number;glitchPulse:number;shownProgress:number}
export function createLyricMotionRuntime(random?:()=>number):{
 sparks(three:typeof THREE,group:THREE.Group,ctx:{textWorldW:number;worldH:number;dot:THREE.Texture;color:THREE.Color;pixel:{value:number};enabled:boolean}):{sparks:THREE.Points;sparkMat:THREE.ShaderMaterial;basePositions:Float32Array}
 prepare(mesh:THREE.Object3D,ctx:{lineStep:number;singleLine:boolean;motion:LyricMotionProfile}):void
 step(mesh:THREE.Object3D,data:LyricMotionData,frame:LyricMotionFrame):LyricMotionResult
 particles(data:LyricMotionData,frame:{dt:number;time:number;seed:number;bass:number;mid:number;beatGlow:number;particles:boolean}):void
}
