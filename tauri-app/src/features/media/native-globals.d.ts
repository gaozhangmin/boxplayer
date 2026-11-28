export {}
declare global {
 interface Window {
  WebGetPathForFile?:(file:File)=>string
  WebToWindow?:(data:any,callback?:(value:string)=>void)=>void
  WebOpenWindow?:(data:any)=>void
  WebOpenLyric?:()=>void;WebCloseLyric?:()=>void;WebSendLyric?:(data:any)=>void
  WebConfigureGlobalHotkeys?:(bindings:any)=>Promise<any>;WebOnGlobalHotkey?:(callback:(data:any)=>void)=>()=>void
  WebMusicAudioCapability?:()=>Promise<{available:boolean}>;WebMusicAudioLoad:(data:any)=>Promise<any>;WebMusicAudioControl:(data:any)=>Promise<any>;WebMusicAudioStatus?:()=>Promise<any>
  WebMusicAudioSpectrum?:()=>Promise<import('@/features/music/mineradio/NativeSpectrum').NativeSpectrumFrame|null>
  WebMpvEmbeddedLoad?:(data:any)=>Promise<any>;WebMpvEmbeddedControl?:(data:any)=>Promise<any>;WebMpvEmbeddedStatus?:()=>Promise<any>
  WebReadMusicLocal?: (input: { url: string; offset?: number; length?: number; version?: string }) => Promise<{ size: number; version: string; base64?: string }>
    WebReadMusicHead?:(input:{url:string;headers?:Record<string,string>})=>Promise<{base64?:string;error?:boolean;status?:number;retryAfter?:string}>
  Electron?:{ipcRenderer:{on:(name:string,callback:(event:any,data:any)=>void)=>void;send:(name:string,data:any)=>void;removeAllListeners:(name:string)=>void}}
  Prism:{highlightAllUnder:(element:HTMLElement)=>void}
 }
}
