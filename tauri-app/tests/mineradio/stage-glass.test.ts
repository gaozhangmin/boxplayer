import {expect,it} from 'vitest'
import {refractStagePixels} from '@/features/music/mineradio/stageGlass'

it('splits actual bright spectrum edges into RGB halos and preserves an empty stage as black',()=>{
 const width=160,height=40,source=new Uint8ClampedArray(width*height*4),plain=new Uint8ClampedArray(source.length),chroma=new Uint8ClampedArray(source.length)
 for(let y=0;y<height;y++)for(let x=72;x<88;x++){const i=(y*width+x)*4;source.set([255,255,255,255],i)}
 refractStagePixels(source,plain,width,height,0)
 refractStagePixels(source,chroma,width,height,2)
 expect(Array.from(plain).filter((_,i)=>i%4!==3).some(Boolean)).toBe(true)
 expect(Array.from({length:width*height},(_,i)=>i*4).some(i=>chroma[i]!==chroma[i+1]||chroma[i+1]!==chroma[i+2])).toBe(true)
 for(let i=0;i<plain.length;i+=4)expect(plain[i]).toBe(plain[i+1])
 source.fill(0);refractStagePixels(source,chroma,width,height,2)
 expect(Array.from(chroma).filter((_,i)=>i%4!==3).every(n=>n===0)).toBe(true)
})

it('does not turn fully transparent colored pixels into a made-up glow',()=>{
 const source=new Uint8ClampedArray(16*8*4).fill(255),out=new Uint8ClampedArray(source.length)
 for(let i=3;i<source.length;i+=4)source[i]=0
 refractStagePixels(source,out,16,8,NaN)
 expect(Array.from(out).filter((_,i)=>i%4!==3).every(n=>n===0)).toBe(true)
})
