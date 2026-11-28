import { describe, expect, it, vi } from 'vitest'
import { wrapFlowingText, FlowingLyricsRenderer, DEFAULT_FLOWING_COLORS } from '../../src/features/media/electron/utils/radio/FlowingLyrics'

const measure = (text: string) => Array.from(text).length

describe('flowing lyric wrapping', () => {
  it('wraps Chinese lyrics without dropping or duplicating characters', () => {
    const text = '为爱飞行脱离地心引力的热情'
    const lines = wrapFlowingText(text, 5, measure)
    expect(lines.join('')).toBe(text)
    expect(lines.every(line => measure(line) <= 5)).toBe(true)
  })
  it('keeps ordinary English words together', () => {
    expect(wrapFlowingText('light falling softly', 7, measure)).toEqual(['light', 'falling', 'softly'])
  })
  it('preserves explicit verse breaks including blank lines', () => {
    expect(wrapFlowingText('first\n\nlast', 20, measure)).toEqual(['first', '', 'last'])
  })
  it('splits overlong words without splitting surrogate pairs', () => {
    const text = 'A🌟B🌟C🌟D'
    const lines = wrapFlowingText(text, 2, measure)
    expect(lines.join('')).toBe(text)
    expect(lines.every(line => measure(line) <= 2)).toBe(true)
  })
})

it('rerasterizes glyphs at the requested desktop size while fitting long lines inside the window',()=>{
 const fonts:number[]=[]
 const context={font:'',setTransform:vi.fn(),clearRect:vi.fn(),fillRect:vi.fn(),save:vi.fn(),restore:vi.fn(),drawImage:vi.fn(),createRadialGradient:vi.fn(()=>({addColorStop:vi.fn()})),measureText(text:string){return {width:Array.from(text).length*parseFloat(this.font.slice(4))*.6}},fillText(){fonts.push(parseFloat(this.font.slice(4)))},getImageData(_x:number,_y:number,width:number,height:number){return{data:new Uint8ClampedArray(width*height*4)}}}
 const spy=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as any)
 try{
 const renderer=new FlowingLyricsRenderer(document.createElement('canvas'));renderer.resize(720,180)
 renderer.update('sample',DEFAULT_FLOWING_COLORS,28);const small=fonts.at(-1)!
 renderer.update('sample',DEFAULT_FLOWING_COLORS,60);expect(fonts.at(-1)!).toBeGreaterThan(small*2)
 renderer.resize(320,100);renderer.update('很长的歌词'.repeat(20),DEFAULT_FLOWING_COLORS,96)
 expect(fonts.at(-1)!).toBeLessThan(26)
 renderer.draw(0,true,true);expect(context.clearRect).toHaveBeenCalled();expect(context.drawImage).toHaveBeenCalled();expect(context.fillRect).not.toHaveBeenCalled();expect(context.createRadialGradient).not.toHaveBeenCalled()
 renderer.draw(0,true,false);expect(context.fillRect).toHaveBeenCalledTimes(2);expect(context.createRadialGradient).toHaveBeenCalledOnce()
 }finally{spy.mockRestore()}
})
