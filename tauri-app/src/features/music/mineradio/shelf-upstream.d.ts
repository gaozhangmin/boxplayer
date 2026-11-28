export interface ShelfPresentationSettings {
shelfDetailOffsetX:number
shelfDetailOffsetY:number
shelfDetailOffsetZ:number
shelfDetailScale:number
shelfDetailAngleX:number
shelfDetailAngleY:number
shelfDetailRowGap:number
shelfDetailOpenDuration:number
shelfDetailCloseDuration:number
shelfDetailRowDuration:number
shelfDetailIntroStrength:number
shelfDetailParallax:number
shelfSummonOpenDuration:number
shelfSummonCloseDuration:number
shelfSummonSlide:number
shelfSummonStagger:number
shelfSummonScale:number
shelfSummonParallax:number
shelfCameraEnterSpeed:number
shelfCameraExitSpeed:number
}
export const shelfPresentationDefaults:ShelfPresentationSettings
export const shelfPresentationBounds:Record<keyof ShelfPresentationSettings,[number,number]>
export function createShelfSettings(fx:Partial<ShelfPresentationSettings>):{detail:{x:number;y:number;z:number;scale:number;rx:number;ry:number;rowGap:number;openDuration:number;closeDuration:number;rowDuration:number;intro:number;parallax:number};summon:{openDuration:number;closeDuration:number;slide:number;stagger:number;scale:number;parallax:number;cameraEnterSpeed:number;cameraExitSpeed:number};ease:(seconds:number,dt:number)=>number}
