import {expect,it} from 'vitest'
import {flushPromises} from '@vue/test-utils'
import {NativeSpectrumReader,type NativeSpectrumFrame} from '@/features/music/mineradio/NativeSpectrum'
it('rejects old-session responses, expires stalled frames and stops while paused',async()=>{
 let time=0;let finish!:(frame:NativeSpectrumFrame|null)=>void;let count=0
 const reader=new NativeSpectrumReader(()=>{count++;return new Promise(resolve=>{finish=resolve})},()=>time)
 const frame=(sessionId:string)=>({sessionId,sampleRate:44100,bins:Array(128).fill(50)})
 expect(reader.read('a',true)).toBeNull();reader.read('a',true);expect(count).toBe(1)
 reader.read('b',true);finish(frame('a'));await flushPromises();expect(reader.read('b',true)).toBeNull()
 finish(frame('b'));await flushPromises();expect(reader.read('b',true)?.bins[0]).toBe(50)
 time=250;expect(reader.read('b',true)).toBeNull();const pending=finish
 expect(reader.read('b',false)).toBeNull();pending(frame('b'));await flushPromises()
 expect(reader.read('b',true)).toBeNull()
})
it('keeps genuine silence and rejects malformed or wrong-session data',async()=>{
 let time=0;let result:any={sessionId:'a',sampleRate:48000,bins:Array(128).fill(0)}
 const reader=new NativeSpectrumReader(async()=>result,()=>time)
 reader.read('a',true);await flushPromises();expect(reader.read('a',true)?.bins.every(n=>n===0)).toBe(true)
 for(const invalid of [{...result,sessionId:'b'},{...result,sampleRate:0},{...result,bins:[0]},{...result,bins:Array(128).fill(256)}]){
  result=invalid;time+=50;reader.read('a',true);await flushPromises();expect(reader.read('a',true)).toBeNull()
 }
})

it('accepts bounded high resolution native bins and retains their actual FFT spacing',async()=>{
 const reader=new NativeSpectrumReader(async()=>({sessionId:'hi',sampleRate:48000,bins:Array(1024).fill(0)}))
 reader.read('hi',true);await flushPromises()
 const frame=reader.read('hi',true)!
 expect(frame.bins).toHaveLength(1024)
 expect(frame.fftSize).toBe(2048)
 expect(frame.sampleRate/frame.fftSize).toBeCloseTo(23.4375)
})
