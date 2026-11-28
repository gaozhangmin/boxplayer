import type * as T from 'three'
export interface SonicContext {
 fx:Record<string,unknown>
 scene:T.Scene
 time?:number
 audio?:Record<string,number|boolean|string>
 visualRotation?:{x:number;y:number}
 visualRotationActive?:boolean
}
export function createSonicTopography(three:typeof T,palette?:object):{
 INDEX:number
 cameraBaseline:{theta:number;phi:number;radius:number}
 isActive(fx:Record<string,unknown>):boolean
 update(dt:number,context:SonicContext):void
 clear():void
 pointerRipple(x:number,z:number,strength?:number):void
 onPresetChange(previous:number,next:number,context:SonicContext):void
}
