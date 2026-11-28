import type * as THREE from 'three'
export interface LyricGlowCamera {punch:number;radiusKick:number;thetaKick:number;phiKick:number;rollKick:number}
export interface LyricGlowFrame {time?:number;layoutCamera?:THREE.PerspectiveCamera;viewportWidth?:number;shelfOpen?:boolean;skullMouth?:boolean;shake?:number;sunEnergy?:number;preset?:number;camera?:Partial<LyricGlowCamera>;skullFlash?:number;state?:LyricGlowState}
export interface LyricGlowState {beatGlow:number;highBloom:number;glowFollowX:number;glowFollowY:number;glowFollowRoll:number}
export function createLyricGlowRuntime():{
 step(ctx:LyricGlowFrame&{time:number;strength:number;followBeat:boolean;pulse:number}):LyricGlowState
 apply(data:{textMat:THREE.ShaderMaterial;glowMat?:THREE.MeshBasicMaterial;sunMat?:THREE.MeshBasicMaterial;sparkMat?:THREE.ShaderMaterial;sun?:THREE.Object3D;glow?:THREE.Object3D;sparks?:THREE.Object3D;suppressStaticGlow?:boolean},ctx:{state?:LyricGlowState;time:number;seed:number;strength:number;followBeat:boolean;particles:boolean;shelfOpen:boolean;shelfDim:number;glowCap:number;glowLift?:number;style:string;bass:number;followMix?:number;jitterX?:number;jitterY?:number;colors:{glow:THREE.Color;sun:THREE.Color;hot:THREE.Color}}):void
}
