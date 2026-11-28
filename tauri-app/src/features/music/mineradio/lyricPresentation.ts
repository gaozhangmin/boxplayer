import {lyricPresentationDefaults,createLyricDisplayRuntime,normalizeLyricTextureClarity,type LyricPresentationSettings,type PresentationLine} from './lyric-display-upstream'
export {lyricPresentationDefaults}
export type {LyricPresentationSettings}

/** Keep persisted v1 settings, filling new presentation fields from the original defaults. */
export function normalizeLyricPresentation(value:unknown):LyricPresentationSettings {
 const raw=(value&&typeof value==='object'?value:{}) as Partial<LyricPresentationSettings>
 const number=(key:keyof LyricPresentationSettings,min:number,max:number)=>{
  const n=raw[key]===undefined?NaN:Number(raw[key]);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):Number(lyricPresentationDefaults[key])
 }
 const mode=raw.lyricDisplayMode,translation=raw.lyricTranslationMode,motion=raw.lyricMotionStyle
 return {
  lyricDisplayMode:mode&&['single','dual','triple','cinema','custom'].includes(mode)?mode:lyricPresentationDefaults.lyricDisplayMode,
  lyricTranslationMode:translation&&['off','current','dual','multi'].includes(translation)?translation:lyricPresentationDefaults.lyricTranslationMode,
  lyricMotionStyle:motion&&['glass','smooth','float','quick','shine','glitch'].includes(motion)?motion:lyricPresentationDefaults.lyricMotionStyle,
  lyricCustomLineCount:Math.round(number('lyricCustomLineCount',1,10)),lyricContextOpacity:number('lyricContextOpacity',.25,1),lyricContextSpread:number('lyricContextSpread',.6,2.4),
  lyricTranslationGap:number('lyricTranslationGap',.28,2.2),lyricTranslationScale:number('lyricTranslationScale',.46,1.12),lyricTranslationOpacity:number('lyricTranslationOpacity',.2,1),
  lyricEdgeFade:number('lyricEdgeFade',0,1),lyricMotionSoftness:number('lyricMotionSoftness',.15,1.2),
  lyricGlitchIntensity:number('lyricGlitchIntensity',0,1.5),lyricGlitchSlice:number('lyricGlitchSlice',0,1.4),lyricGlitchChroma:number('lyricGlitchChroma',0,1.6),lyricGlitchRate:number('lyricGlitchRate',.45,2.2),lyricGlitchJitter:number('lyricGlitchJitter',0,1.8),
  lyricBackgroundAdapt:number('lyricBackgroundAdapt',0,1),
  lyricBackdropAdapt:typeof raw.lyricBackdropAdapt==='boolean'?raw.lyricBackdropAdapt:lyricPresentationDefaults.lyricBackdropAdapt,
  coverBackdropAdapt:typeof raw.coverBackdropAdapt==='boolean'?raw.coverBackdropAdapt:lyricPresentationDefaults.coverBackdropAdapt,
  lyricTextureClarity:normalizeLyricTextureClarity(raw.lyricTextureClarity),
  lyricContextHighQuality:typeof raw.lyricContextHighQuality==='boolean'?raw.lyricContextHighQuality:lyricPresentationDefaults.lyricContextHighQuality,
  lyricLiveViewportFit:typeof raw.lyricLiveViewportFit==='boolean'?raw.lyricLiveViewportFit:lyricPresentationDefaults.lyricLiveViewportFit,
  lyricVerticalFloat:typeof raw.lyricVerticalFloat==='boolean'?raw.lyricVerticalFloat:lyricPresentationDefaults.lyricVerticalFloat,
  lyricGlitchCameraBind:typeof raw.lyricGlitchCameraBind==='boolean'?raw.lyricGlitchCameraBind:lyricPresentationDefaults.lyricGlitchCameraBind
 }
}

/** Merge simultaneous bilingual LRC rows for display, keeping original data and timestamps intact. */
export function groupLyricDisplayLines(lines:PresentationLine[]):PresentationLine[] {
 const rows:PresentationLine[]=[]
 for(const line of lines){
  const previous=rows.at(-1)
  if(previous&&Math.abs(previous.time-line.time)<.001){
   const texts=new Set([previous.text,...(previous.translation||'').split('\n')])
   const extra=[line.text,...(line.translation||'').split('\n')].filter(t=>!!t&&!texts.has(t))
   if(extra.length)previous.translation=[previous.translation,...extra].filter(Boolean).join('\n')
  }else rows.push({...line})
 }
 return rows
}

export function lyricPresentationRows(settings:LyricPresentationSettings,lines:PresentationLine[],active:number,cachedRuntime?:ReturnType<typeof createLyricDisplayRuntime>,center=active) {
 const runtime=cachedRuntime || createLyricDisplayRuntime(settings,lines)
 if(active<0||active>=lines.length)return {entries:[],activeLine:0,runtime}
 const entries=runtime.offsets().map(offset=>runtime.context(center+offset,active)).filter((row):row is NonNullable<typeof row>=>!!row)
 const current=entries.findIndex(row=>row.lineIndex===active)
 return {...runtime.translate(entries,Math.max(0,current),24),runtime}
}
