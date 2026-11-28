import type * as THREE from 'three'
import type {LyricTrackData,LyricTrackRow} from './lyric-rows-upstream'
import type {LyricEffectMask,LyricQualityTarget,LyricQualityTexture} from './lyric-textures-upstream'
export interface LyricQualityFields {
 baseLineTexture?:THREE.Texture;buildQuality?:(tier:number)=>LyricQualityTexture|null
 qualityTexture?:THREE.Texture|null;qualityPendingTexture?:THREE.Texture|null;qualityTier?:number;qualityPendingTier?:number
 qualityRasterKey?:string;qualityPendingKey?:string;qualityBytes?:number;qualityPendingBytes?:number;qualityQueuedKey?:string
 qualityGeneration?:number;qualityWanted?:boolean;qualityHotUntil?:number;qualityFallbackUntil?:number;qualityLastUsedAt?:number
 qualitySelectionFrame?:number;qualityProjectedPoolBytes?:number;qualityProjectedTier?:number
}
export interface LyricQualityCandidate {row:LyricTrackRow;priority:number;hotMs:number}
export interface LyricQualityStats {tier:number;bytes:number;budget:number;rows:number;pending:number;targetW:number;lastBuildMs:number}
export interface LyricQualityHost {
 now():number;tier():number;budget(tier:number):number;maxRows():number
 target(mask:Partial<LyricEffectMask>,tier:number):LyricQualityTarget|null
 build(row:LyricTrackRow,tier:number):LyricQualityTexture|null
 upload(texture:THREE.Texture):boolean;consume():boolean;preview():boolean;inputPending?():boolean
 setTimeout(callback:()=>void,delay:number):number;clearTimeout(id:number):void
 requestIdleCallback?:((callback:(deadline:{didTimeout:boolean;timeRemaining():number})=>void,options:{timeout:number})=>number)
 cancelIdleCallback?:(id:number)=>void
}
export interface LyricQualityRuntime {
 tier():number;deferred():boolean
 begin(defer?:boolean):void
 register(data:LyricTrackData,candidates:LyricQualityCandidate[],tier:number,rootPriority?:number,deferred?:boolean):void
 registerCommit(data:LyricTrackData,row:LyricTrackRow,priority:number):void
 finalize():void;release(row:LyricTrackRow,restoreBase?:boolean):void;commit(row:LyricTrackRow):boolean
 currentMap(row:LyricTrackRow):THREE.Texture|null
 invalid(reason:string,options?:{release?:boolean}):void;disposeOwner(data:LyricTrackData):void
 keepFallback(row:LyricTrackRow,until:number):void
 stats():LyricQualityStats;clear():void
}
export function createLyricQualityRuntime(host:LyricQualityHost):LyricQualityRuntime
