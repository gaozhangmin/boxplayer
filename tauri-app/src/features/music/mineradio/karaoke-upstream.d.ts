export interface LyricWord {text:string;t:number;d:number;c0:number;c1:number}
export interface NativeLyricLine {t:number;text:string;duration?:number;words?:LyricWord[];charCount?:number;source?:string}
export function parseYrcText(text:string):NativeLyricLine[]
export function lyricLineHasNativeKaraoke(line:NativeLyricLine|undefined):boolean
export function createLyricKaraokeRuntime(host:{fontKey():string;weight():number;letterSpacing():number;createCanvas():HTMLCanvasElement;measure(ctx:CanvasRenderingContext2D,text:string,size:number,weight:number):number}):{progress(line:NativeLyricLine|undefined,next:NativeLyricLine|undefined,now:number,duration?:number):number;clear():void}
