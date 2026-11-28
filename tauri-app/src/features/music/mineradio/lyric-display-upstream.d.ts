export type LyricDisplayMode='single'|'dual'|'triple'|'cinema'|'custom'
export type LyricTranslationMode='off'|'current'|'dual'|'multi'
export type LyricMotionStyle='glass'|'smooth'|'float'|'quick'|'shine'|'glitch'
export interface LyricPresentationSettings {
 lyricDisplayMode:LyricDisplayMode
 lyricTranslationMode:LyricTranslationMode
 lyricMotionStyle:LyricMotionStyle
 lyricCustomLineCount:number
 lyricContextOpacity:number
 lyricContextSpread:number
 lyricTranslationGap:number
 lyricTranslationScale:number
 lyricTranslationOpacity:number
 lyricEdgeFade:number
 lyricMotionSoftness:number
 lyricGlitchIntensity:number
 lyricGlitchSlice:number
 lyricGlitchChroma:number
 lyricGlitchRate:number
 lyricGlitchJitter:number
 lyricGlitchCameraBind:boolean
 lyricVerticalFloat:boolean
 lyricBackdropAdapt:boolean
 coverBackdropAdapt:boolean
 lyricBackgroundAdapt:number
 lyricTextureClarity:number
 lyricContextHighQuality:boolean
 lyricLiveViewportFit:boolean
}
export interface LyricMotionProfile {
 style:LyricMotionStyle;enter:number;exit:number;slide:number;progressEase:number;contextDrift:number;edgeBoost:number;sweep:number;shimmer:number;glitch:number;glitchSlice:number;glitchChroma:number;glitchRate:number;glitchJitter:number;glitchCameraBind:boolean;glowLift:number;floatAmp:number
}
export interface PresentationLine {time:number;text:string;translation?:string;duration?:number;words?:import('./karaoke-upstream').LyricWord[];charCount?:number}
export interface PresentationEntry {
 text:string;role:'current'|'prev'|'next'|'context'|'translation';alpha:number;scale:number;translation?:string;lineIndex?:number;virtualIndex:number;parentIndex?:number;parentRole?:string;translationLine?:boolean;weight?:number
}
export const lyricPresentationDefaults:LyricPresentationSettings
export function createLyricDisplayRuntime(fx:LyricPresentationSettings,lines?:PresentationLine[],nativeKaraoke?:boolean):{
 offsets():number[];lineCount():number;motion():LyricMotionProfile;context(index:number,current:number):PresentationEntry|null;translate(entries:PresentationEntry[],active:number,maxRows?:number):{entries:PresentationEntry[];activeLine:number};virtual(index:number):number;edgeFade():number;spread():number
 rowFunctions():{
 normalizeLyricDisplayMode(value?:string):LyricDisplayMode;normalizeLyricTranslationMode(value?:string):LyricTranslationMode
 lyricTranslationLayoutActive():boolean;lyricTranslationVisualGapValue():number;lyricTranslationOpacityValue():number;lyricPrimarySlotStepValue():number
 lyricPrimaryVirtualIndex(index:number):number;lyricTranslationVirtualIndex(index:number):number;lyricDisplayOffsetsForMode(mode:string):number[]
 lyricContextSpreadValue():number;lyricTranslationGapValue():number;lyricTranslationScaleValue():number
 }
}

export interface LyricMaskLayout {
 canvasWidth:number;canvasHeight:number;fontSize:number;lineHeight:number;fitScaleX:number;
 entries:{text:string;scale?:number;weight?:number;translationLine?:boolean}[];lines:string[];textWidth:number;activeTextWidth:number;textHeight:number;lineY0:number;textMin:number;textMax:number
}
export function createLyricMaskLayout(host:{
 createContext():CanvasRenderingContext2D;
 createCanvas():HTMLCanvasElement;
 fontKey?:BuiltinLyricFont;
 fontCss(size:number,weight?:number):string;
 letterSpacing:number;
 weight:number;lineHeightFactor:number;contextSpread:number;maxTextureSize?:number
}):{seed(lines:string[],entries:LyricMaskLayout['entries'],size:number):number;stone(ctx:CanvasRenderingContext2D,w:number,h:number,size:number,seed:number):void;measure(payload:{entries:{text:string;alpha?:number;scale?:number;weight?:number}[];activeLine:number;activeLayer?:boolean},override?:{fontSize?:number;lineHeight?:number}) : LyricMaskLayout;draw(ctx:CanvasRenderingContext2D,text:string,x:number,y:number,size:number):void;stroke(ctx:CanvasRenderingContext2D,text:string,x:number,y:number,size:number):void;measureText(ctx:CanvasRenderingContext2D,text:string,size:number,weight?:number):number;texture(ctx:CanvasRenderingContext2D,layout:LyricMaskLayout):void}

export type BuiltinLyricFont='sans'|'hei'|'song'|'bold-song'|'stone-song'|'kai-song'|'serif-en'|'gothic'|'editorial'|'humanist'|'round'|'mono'|'display'
export const builtinLyricFontOptions:{value:BuiltinLyricFont;label:string}[]
export function normalizeBuiltinLyricFont(value:unknown,fallback?:BuiltinLyricFont):BuiltinLyricFont
export function createBuiltinLyricFontRuntime(font:BuiltinLyricFont,weight?:number):{stack():string;weight():number}

export function normalizeLyricTextureClarity(value:unknown):number

export const lyricTextureQualityOptions:{value:number;title:string;label:string;detail:string}[]
