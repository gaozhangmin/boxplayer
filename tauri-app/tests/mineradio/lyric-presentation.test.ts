import {expect,it} from 'vitest'
import {createLyricDisplayRuntime,lyricPresentationDefaults} from '@/features/music/mineradio/lyric-display-upstream'
import {groupLyricDisplayLines,lyricPresentationRows,normalizeLyricPresentation} from '@/features/music/mineradio/lyricPresentation'
import {DEFAULT_MUSIC_FX,normalizeMusicFxConfig,parseMusicFxConfigJson} from '@/features/media/electron/utils/radio/FxConfig'
const lines=Array.from({length:12},(_,i)=>({time:i*4,text:`Original ${i}`,translation:`译文 ${i}`}))
it('retains original display windows and bounds custom line counts',()=>{
 for(const [mode,offsets] of [['single',[0]],['dual',[0,1]],['triple',[-1,0,1]],['cinema',[-2,-1,0,1,2]]] as const){
  expect(createLyricDisplayRuntime({...lyricPresentationDefaults,lyricDisplayMode:mode}).offsets()).toEqual(offsets)
 }
 expect(createLyricDisplayRuntime({...lyricPresentationDefaults,lyricDisplayMode:'custom',lyricCustomLineCount:99}).lineCount()).toBe(10)
 expect(createLyricDisplayRuntime({...lyricPresentationDefaults,lyricDisplayMode:'custom',lyricCustomLineCount:0}).offsets()).toEqual([0])
})
it('renders translations at the original virtual slots, respecting current/dual/multi/off',()=>{
 for(const [mode,count] of [['off',0],['current',1],['dual',2],['multi',5]] as const){
  const result=lyricPresentationRows({...lyricPresentationDefaults,lyricTranslationMode:mode},lines,5)
  expect(result.entries.filter(row=>row.translationLine)).toHaveLength(count)
  expect(result.entries[result.activeLine].text).toBe('Original 5')
  const originals=result.entries.filter(row=>!row.translationLine)
  for(const row of result.entries.filter(row=>row.translationLine)){
   const parent=originals.find(p=>p.lineIndex===row.lineIndex)!,next=originals.find(p=>p.lineIndex===row.lineIndex!+1)
   expect(row.virtualIndex).toBeGreaterThan(parent.virtualIndex)
   if(next)expect(row.virtualIndex).toBeLessThan(next.virtualIndex)
  }
 }
})
it('keeps text rows unique for bilingual LRC without mutating cached metadata',()=>{
 const input=[{time:0,text:'Hello'},{time:0,text:'你好'},{time:0,text:'Hello'},{time:5,text:'Next'}]
 expect(groupLyricDisplayLines(input)).toEqual([{time:0,text:'Hello',translation:'你好'},{time:5,text:'Next'}])
 expect(input[0]).not.toHaveProperty('translation')
})
it('uses the original profile parameters and applies glitch settings only in glitch mode',()=>{
 const smooth=createLyricDisplayRuntime({...lyricPresentationDefaults,lyricMotionStyle:'smooth'}).motion()
 const shine=createLyricDisplayRuntime({...lyricPresentationDefaults,lyricMotionStyle:'shine'}).motion()
 const glitch=createLyricDisplayRuntime({...lyricPresentationDefaults,lyricMotionStyle:'glitch',lyricGlitchIntensity:1.4,lyricGlitchChroma:.7}).motion()
 expect(smooth.enter).toBeCloseTo(.72*.72)
 expect(smooth.sweep).toBe(.18);expect(shine.sweep).toBe(1.22)
 expect(smooth.glitch).toBe(0);expect(glitch.glitch).toBe(1.4);expect(glitch.glitchChroma).toBe(.7)
})
it('fills old v1 archives without losing existing settings and round trips the new fields',()=>{
 const old=normalizeMusicFxConfig({version:1,intensity:1.3,lyricPrimaryColor:'#123456'})
 expect(old.intensity).toBe(1.3);expect(old.lyricPrimaryColor).toBe('#123456');expect(old.lyricDisplayMode).toBe('cinema')
 const next={...DEFAULT_MUSIC_FX,lyricDisplayMode:'custom',lyricCustomLineCount:7,lyricMotionStyle:'glitch'}
 expect(parseMusicFxConfigJson(JSON.stringify(next))).toEqual(next)
 const bad=normalizeLyricPresentation({lyricDisplayMode:'bogus',lyricTranslationScale:Infinity,lyricCustomLineCount:30})
 expect(bad.lyricDisplayMode).toBe('cinema');expect(bad.lyricTranslationScale).toBe(.65);expect(bad.lyricCustomLineCount).toBe(10)
})
it('previews a window without incorrectly marking its primary rows as the playing line',()=>{
 const result=lyricPresentationRows({...lyricPresentationDefaults,lyricTranslationMode:'off'},lines,2,undefined,9)
 expect(result.entries.map(r=>r.lineIndex)).toEqual([7,8,9,10,11])
 expect(result.entries.some(r=>r.role==='current')).toBe(false)
})

it('preserves the original vertical-float default and explicit false through config JSON',()=>{
 expect(normalizeMusicFxConfig({version:1}).lyricVerticalFloat).toBe(true)
 const config={...DEFAULT_MUSIC_FX,lyricVerticalFloat:false}
 expect(parseMusicFxConfigJson(JSON.stringify(config))?.lyricVerticalFloat).toBe(false)
 expect(normalizeLyricPresentation({lyricVerticalFloat:false}).lyricVerticalFloat).toBe(false)
})
