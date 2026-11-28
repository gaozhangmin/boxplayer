import {afterEach,expect,it,vi} from 'vitest'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {createLyricKaraokeRuntime,parseYrcText} from '@/features/music/mineradio/karaoke-upstream'
import {parseLrc} from '@/features/media/electron/utils/musicMetadata'
import {StageLyricRows} from '@/features/music/mineradio/StageLyricRows'
import {groupLyricDisplayLines,lyricPresentationDefaults} from '@/features/music/mineradio/lyricPresentation'

const raw='[10000,4000](10000,500,0)W(11500,1000,0)iii(13000,300,0)界'
afterEach(()=>vi.restoreAllMocks())
function original(){
 const a=readFileSync('src/features/music/mineradio/source-audit/public__js__modules__06-lyrics__00-lyrics-fetch-parse.js.txt','utf8')
 const b=readFileSync('src/features/music/mineradio/source-audit/public__js__modules__02-visual__14-stage-lyrics-rendering.js.txt','utf8')
 const names=['finalizeLyricLineDurations','parseYrcText','lyricLineHasNativeKaraoke','lyricKaraokeMeasureContext','lyricKaraokeMetricsKey','lyricKaraokeWordRanges','getLyricLineProgress']
 const functions=[a,b].flatMap(text=>{const ast=ts.createSourceFile('reference.js',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);return ast.statements.filter(ts.isFunctionDeclaration).filter(n=>names.includes(n.name!.text)).map(n=>n.getText(ast))})
 const measure=(_ctx:unknown,text:string)=>Array.from(text).reduce((sum,c)=>sum+(c==='W'?30:c==='i'?3:12),0)
 const source=vm.runInNewContext(`(function(){var lyricKaraokeMeasureCanvas=null,fx={lyricFont:'sans',lyricLetterSpacing:0},audio={duration:90};const normalizeLyricFontKey=v=>v,lyricFontWeightValue=()=>700,clampRange=(v,a,b)=>Math.max(a,Math.min(b,v)),lyricMeasureTextAtSize=measure;${functions.join('\n')}return {parse:parseYrcText,progress:getLyricLineProgress}})()`,{measure,document:{createElement:()=>({getContext:()=>({})})}})
 return {source,measure}
}
it('matches original YRC parsing and measured progress including pauses, boundaries, relative words and seeking backwards',()=>{
 const {source,measure}=original(),ctx={} as CanvasRenderingContext2D
 const runtime=createLyricKaraokeRuntime({fontKey:()=> 'sans',weight:()=>700,letterSpacing:()=>0,createCanvas:()=>Object.assign(document.createElement('canvas'),{getContext:()=>ctx}),measure})
 const cases=[raw,'[10000,4000](0,0,0) A (2000,200,0)B','[0,0](0,80,0)界','[9000,800]plain']
 for(const text of cases){
  const expected=source.parse(text),actual=parseYrcText(text)
  expect(actual).toEqual(JSON.parse(JSON.stringify(expected)))
  for(const now of [0,9,10,10.25,10.5,11,11.5,12,12.5,13,13.3,20,10.1])expect(runtime.progress(actual[0],undefined,now,90)).toBeCloseTo(source.progress(expected[0],undefined,now),12)
 }
 const line=parseYrcText(raw)[0]
 expect(runtime.progress(line,undefined,11)).toBeCloseTo(30/51)
 runtime.clear()
})
it('preserves supplied native words through metadata offset and bilingual grouping without altering raw lyrics',()=>{
 const input='[offset:-100]\n'+raw+'\n[00:10]translation'
 const lines=parseLrc(input),grouped=groupLyricDisplayLines(lines)
 expect(grouped).toHaveLength(1);expect(grouped[0].translation).toBe('translation')
 expect(grouped[0].time).toBeCloseTo(9.9)
 expect(grouped[0].words!.map(w=>w.t)).toEqual([9.9,11.4,12.9])
 expect(grouped[0].words!.map(w=>[w.c0,w.c1])).toEqual([[0,1],[1,4],[4,5]])
 expect(input).toContain('(11500,1000,0)iii')
})
it('keeps original next-row duration inference across the complete native timeline and retains words beside duplicate LRC rows',()=>{
 const raw='[14000,0](14000,400,0)next\n[10000,0](10000,500,0)first'
 const reference=parseYrcText(raw),actual=parseLrc(raw)
 expect(actual.map(line=>line.duration)).toEqual(reference.map(line=>line.duration))
 expect(actual[0].duration).toBe(4)
 for(const input of ['[00:10]first\n'+raw,raw+'\n[00:10]first']){
  const lines=groupLyricDisplayLines(parseLrc(input))
  expect(lines).toHaveLength(2);expect(lines[0].text).toBe('first')
  expect(lines[0].words).toEqual(reference[0].words)
  expect(lines[0].duration).toBe(4)
 }
})
it('feeds native timing into the actual row material without sentence easing and resets it on ordinary lyrics',()=>{
 const {measure}=original(),gradient={addColorStop(){}}
 const ctx=new Proxy({measureText:(text:string)=>({width:measure(null,text)}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient},{get:(t,k)=>k in t?t[k as keyof typeof t]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
 let time=1000;vi.spyOn(performance,'now').mockImplementation(()=>time)
 const stage=new StageLyricRows(),lines=parseLrc(raw)
 stage.setRenderer({capabilities:{isWebGL2:true,maxTextureSize:4096,getMaxAnisotropy:()=>8},initTexture:texture=>texture.onUpdate?.(texture)})
 stage.presentation={...lyricPresentationDefaults,lyricDisplayMode:'single',lyricTranslationMode:'off'}
 const step=(seconds:number)=>{time+=20;stage.sync(lines,0,seconds);stage.update(.02,{pulse:0,cam:{radiusKick:0}} as any)}
 try{
  for(let i=0;i<35;i++)step(10)
  const row=(stage as any).rows.get('0:primary').layer,paragraph=stage.group.getObjectByName('lyric-paragraph')!
  step(11);expect(paragraph.userData.nativeKaraokeProgress).toBe(true)
  expect(row.mat.uniforms.uProgress.value).toBeCloseTo(30/51)
  step(12);expect(row.mat.uniforms.uProgress.value).toBeCloseTo(34.5/51)
  step(10.25);expect(row.mat.uniforms.uProgress.value).toBeCloseTo(15/51)
  const map=row.mat.uniforms.uMap.value
  stage.config.fontRevision=1;step(10.25);expect(row.mat.uniforms.uMap.value).not.toBe(map)
  expect(row.mat.uniforms.uProgress.value).toBeCloseTo(15/51)
  stage.sync([{time:0,text:'ordinary'}],0,2);stage.update(.02,{pulse:0,cam:{radiusKick:0}} as any)
  expect(paragraph.userData.nativeKaraokeProgress).toBe(false)
 }finally{stage.dispose()}
})
