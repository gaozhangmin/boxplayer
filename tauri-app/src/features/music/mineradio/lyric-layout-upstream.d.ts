import type * as THREE from 'three'
export interface LyricLayoutFrame {
 camera:THREE.PerspectiveCamera;worldScale:number;cover:THREE.Object3D|null;skull:THREE.Object3D|null
 bounds:{w:number;h:number}|null;preset:number;scale:number;x:number;y:number;z:number;tiltX:number;tiltY:number;lock:boolean
 displayMode:string;translationMode:string
 shelf:{mode:string;presence:string;open:boolean;visibility:number;hover:number;pinned?:boolean}
 edgeGuard?:boolean;snap?:number;width?:number;height?:number
}
export function createLyricLayout(three:typeof THREE,group:THREE.Group):{step(ctx:LyricLayoutFrame):{locked:boolean;skullMouth:boolean;fit:number}}
