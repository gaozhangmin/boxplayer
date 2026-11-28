import {expect,it,vi} from 'vitest'
import {createLyricMaskLayout} from '@/features/music/mineradio/lyric-display-upstream'
function fixture(spacing=0){
 const ctx={font:'900 128px sans-serif',textAlign:'center',measureText(text:string){const size=Number(this.font.match(/([\d.]+)px/)?.[1]||128);return {width:(text==='AV'?.8:Array.from(text).length*.6)*size}},fillText:vi.fn(),strokeText:vi.fn()}
 const runtime=createLyricMaskLayout({createCanvas:()=>document.createElement('canvas'),createContext:()=>ctx as any,fontCss:(size,weight=900)=>`${weight} ${size}px sans-serif`,letterSpacing:spacing,weight:900,lineHeightFactor:1,contextSpread:1,maxTextureSize:4096})
 return {ctx,runtime}
}
it('retains original kerning and centers the mask baseline on its fixed canvas',()=>{
 const {runtime}=fixture(),layout=runtime.measure({entries:[{text:'AV'}],activeLine:0})
 expect(layout.canvasWidth).toBe(2048);expect(layout.canvasHeight).toBe(384)
 expect(layout.fontSize).toBe(128);expect(layout.activeTextWidth).toBeCloseTo(128*.8)
 expect(layout.lineY0).toBeCloseTo(192+128*.36)
})
it('fits a long lyric within the original bounded texture without losing progress bounds',()=>{
 const {runtime}=fixture(),layout=runtime.measure({entries:[{text:'长'.repeat(3000)}],activeLine:0})
 expect(layout.canvasWidth).toBeLessThanOrEqual(4096)
 expect(layout.fontSize).toBeLessThan(128);expect(layout.fitScaleX).toBeLessThan(1)
 expect(layout.textMin).toBeGreaterThan(0);expect(layout.textMax).toBeLessThan(1)
 expect(layout.textMax-layout.textMin).toBeCloseTo(layout.activeTextWidth/layout.canvasWidth)
})
it('measures spacing by code points and draws surrogate pairs intact',()=>{
 const {runtime,ctx}=fixture(.1),text='A😀B',layout=runtime.measure({entries:[{text}],activeLine:0})
 expect(layout.activeTextWidth).toBeCloseTo(3*128*.6+2*128*.1)
 runtime.draw(ctx as any,text,1024,layout.lineY0,128)
 expect(ctx.fillText.mock.calls.map(call=>call[0])).toEqual(['A','😀','B'])
 expect(ctx.textAlign).toBe('center')
})
it('uses the original multi-row canvas and active-row bounds',()=>{
 const {runtime}=fixture(),layout=runtime.measure({entries:Array.from({length:10},(_,i)=>({text:`Row ${i}`})),activeLine:5})
 expect(layout.canvasHeight).toBe(1344)
 expect(layout.lineY0+5*layout.lineHeight).toBeGreaterThan(0)
 expect(layout.lineY0+9*layout.lineHeight).toBeLessThan(layout.canvasHeight)
})
