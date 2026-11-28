import type * as THREE from 'three'
export interface LyricRiverDimensions {textWorldW:number;textWorldH:number;worldW:number;worldH:number}
export interface LyricRiverFrame {
 enabled:boolean;preset:number;glowEnabled:boolean;strength:number;particles:boolean
 current:LyricRiverDimensions|null;light:{beatGlow:number;highBloom:number}
 palette:{primary:string;secondary:string;highlight:string}
 time:number;pixel:number;bass:number;pulse:number
}
export function createLyricStarRiver(three:typeof THREE,group:THREE.Group,dot:THREE.Texture,color:(css:string,fallback:string,minimum:number)=>THREE.Color,random?:()=>number):{
 readonly points:THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>|null
 update(dt:number,ctx:LyricRiverFrame):void
 dispose():void
}
