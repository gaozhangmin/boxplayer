import type * as THREE from 'three'
import type {LyricQualityFields,LyricQualityRuntime} from './lyric-quality-upstream'
import type {LyricEffectMaterial} from './lyric-textures-upstream'
import type {LyricGlowState} from './lyric-glow-upstream'
import type {createLyricDisplayRuntime,LyricPresentationSettings,PresentationLine} from './lyric-display-upstream'
export interface LyricTrackRow extends LyricQualityFields {
 readability?:THREE.Mesh;readabilityMat?:LyricEffectMaterial;readabilityReady?:boolean;glow?:THREE.Mesh;glowMat?:LyricEffectMaterial;glowReady?:boolean
 mesh:THREE.Object3D;viewportMesh?:THREE.Object3D;mat:THREE.ShaderMaterial;ready:boolean
 virtualIndex:number;lineIndex:number;parentIndex?:number;parentRole?:string;isPrimary:boolean;isTranslation:boolean
 targetAlpha:number;fontScale:number;rasterScale?:number;baseY?:number;baseZ?:number;baseScale?:number
 lineMask:{width:number;textWidth:number;activeTextWidth:number};lineWorldW:number
 renderLineUploaded?:boolean;renderReadabilityUploaded?:boolean;renderGlowUploaded?:boolean
 isActive?:boolean;renderWindowActive?:boolean;viewportFitScale?:number
}
export interface LyricTrackData {
 rowLayers:LyricTrackRow[];displayMode:string;usesTrack:boolean;trackPersistent:boolean;trackScrollPrimed:boolean
 trackScrollOffset:number;lineWorldStep:number;translationLineStepWorld:number;trackVisibleRadius:number
 renderInitialTextReady:boolean;trackTargetLineIndex:number;trackTargetVirtualIndex:number;trackTargetCommittedAt?:number
 globalOpacity?:number;textMat?:THREE.ShaderMaterial;activeRowMesh?:THREE.Object3D;trackPreviewCorridorActive?:boolean;trackPresentationLineIndex?:number
}
export function lyricRowLogicalWorldWidth(mask:{logicalWidth?:number;width?:number},baseWidth:number):number
export function createLyricRowTrack(three:typeof THREE,fx:LyricPresentationSettings,lines:PresentationLine[],display:ReturnType<typeof createLyricDisplayRuntime>,quality?:LyricQualityRuntime,backdropState?:{light?:THREE.Color;dark?:THREE.Color;mix?:THREE.Color}):{
 consumeUpload():boolean
 uploadStats():{frame:number;remaining:number;consumed:number;maxConsumed:number}
 lineGlow(ctx:{light:LyricGlowState;dim:number;cap:number;followBeat:boolean;strength:number;lift:number;pulse:number}):number
 opacity(data:LyricTrackData,open:boolean,skull:boolean,age:number):{opacity:number;readability:number;contextIntro:number}
 nearest(virtual:number,fallback:number):number
 fontScale(entry:{translationLine?:boolean;scale?:number;parentRole?:string}):number
 metrics(baseStep:number):{line:number;translation:number}
 prime(row:LyricTrackRow,center:number,line:number,translation:number,usesTrack:boolean):void
 step(data:LyricTrackData,opts:{rowGlow?:number;rowGlowBeat?:number;opacity:number;readability?:number;contextIntro?:number;shownProgress:number;contextDrift:number;style:string;time:number;seed:number;renderBase:number;previewMotionLock?:boolean;motionBlend?:number;jitterX?:number;jitterY?:number;glitchPulse?:number;deltaTime:number;ease:number;targetLineIndex:number;targetVirtualIndex:number},frame:{upload?:(mesh:THREE.Object3D)=>boolean;now:number;viewportWidth:number;camera:THREE.PerspectiveCamera|null}):{offset:number;presentationLine:number}
}

export function lyricBackdropCoverStrength(fx:{lyricBackgroundAdapt?:number;coverBackdropAdapt?:boolean}):number
