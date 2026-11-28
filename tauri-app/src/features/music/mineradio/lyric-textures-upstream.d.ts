import type * as THREE from 'three'
export type LyricEffectMaterial=THREE.ShaderMaterial|THREE.MeshBasicMaterial
export interface LyricEffectMask {
 texture?:THREE.Texture;textHeight?:number;logicalWidth?:number;logicalHeight?:number;logicalLineY0?:number;logicalTextHeight?:number;stoneSeed?:number
 width:number;height:number;fontSize:number;lineHeight:number;lineY0:number;textWidth:number;activeTextWidth:number
 lines:string[];entries:{text:string;scale?:number;weight?:number;alpha?:number;lineOffset?:number;translationLine?:boolean}[];activeLine:number;fitScaleX:number;rasterScale?:number
 logicalFontSize?:number;logicalTextWidth?:number;logicalActiveTextWidth?:number;logicalLineHeight?:number;contextLayer?:boolean
}
export interface LyricTextureRenderer {initTexture?(texture:THREE.Texture):void;getContext?():{isContextLost?():boolean};domElement?:{width:number};capabilities:{maxTextureSize?:number;isWebGL2?:boolean;getMaxAnisotropy?():number}}
export interface LyricTextureHost {
 seed(lines:string[],entries:LyricEffectMask['entries'],size:number):number
 stone(ctx:CanvasRenderingContext2D,w:number,h:number,size:number,seed:number):void
 createCanvas():HTMLCanvasElement;renderer?:LyricTextureRenderer|null;profile?:{lowSpec?:boolean;balancedSpec?:boolean}|null;viewportWidth?:number;pixelRatio?:number
 fontCss(size:number,weight?:number):string;weight:number;lineHeightFactor:number;edgeFade?:number;glowColor:THREE.Color
 fill(ctx:CanvasRenderingContext2D,text:string,x:number,y:number,size:number):void
 stroke(ctx:CanvasRenderingContext2D,text:string,x:number,y:number,size:number):void
 measure(ctx:CanvasRenderingContext2D,text:string,size:number,weight?:number):number
}
export interface LyricTextureBuild {canvas:HTMLCanvasElement;ctx:CanvasRenderingContext2D;phase:number;lastPhase:string;done:boolean;texture:THREE.CanvasTexture|null;W:number;H:number}
export function createLyricTextureRuntime(three:typeof THREE,host:LyricTextureHost):{
 compact(mask:LyricEffectMask):LyricEffectMask
 target(mask:Partial<LyricEffectMask>,tier:number):LyricQualityTarget|null
 quality(mask:LyricEffectMask,tier:number):LyricQualityTexture|null
 budget(tier:number):number
 maxRows():number
 sampling(texture:THREE.Texture):THREE.Texture
 raster(mask:LyricEffectMask):{scale:number;fontSize:number;textWidth:number;lineHeight:number;widthBudget:number;sourceScale:number}
 material(opts:{map:THREE.Texture|null;opacity?:number;color?:THREE.Color|number;blending?:THREE.Blending}):THREE.ShaderMaterial
 rowGlow(row:{text:string;lineMask:LyricEffectMask;lineWorldH:number;isTranslation?:boolean},palette:unknown,worldW:number,texture?:THREE.Texture):{glow:THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>;glowMat:THREE.ShaderMaterial}
 beginReadability(mask:LyricEffectMask):LyricTextureBuild
 stepReadability(build:LyricTextureBuild):boolean
 finishReadability(build:LyricTextureBuild):THREE.CanvasTexture
 readability(mask:LyricEffectMask):THREE.CanvasTexture
 beginGlow(text:string,fontSize:number,textWidth:number,lines:string[],lineHeight:number,fitScaleX:number,entries:LyricEffectMask['entries'],activeLine:number,sourceMask?:LyricEffectMask|null,rasterScale?:number):LyricTextureBuild
 stepGlow(build:LyricTextureBuild):boolean
 finishGlow(build:LyricTextureBuild):THREE.CanvasTexture
 glow(text:string,fontSize:number,textWidth:number,lines:string[],lineHeight:number,fitScaleX:number,entries:LyricEffectMask['entries'],activeLine:number,sourceMask?:LyricEffectMask|null,rasterScale?:number):THREE.CanvasTexture
}

export interface LyricQualityTarget {tier:number;scale:number;width:number;height:number;bytes:number;logicalWidth:number;logicalHeight:number}
export interface LyricQualityTexture {texture:THREE.CanvasTexture;tier:number;width:number;height:number;bytes:number;key:string}
