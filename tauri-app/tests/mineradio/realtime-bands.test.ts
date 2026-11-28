import {expect,it} from 'vitest'
import {RealtimeBeatEngine} from '@/features/media/electron/utils/radio/RealtimeBeatEngine'
it('keeps short native spectrum frames finite and maps their actual frequency spacing',()=>{
 const engine=new RealtimeBeatEngine(),bins=new Uint8Array(128);bins[5]=255
 const state=engine.update(bins,16,true,{sampleRate:48000,fftSize:256})
 expect(state.bass).toBe(0)
 expect(Object.values(state).filter(v=>typeof v==='number').every(Number.isFinite)).toBe(true)
})

it('detects high frequency energy after a short legacy frame instead of poisoning internal smoothing',()=>{
 const engine=new RealtimeBeatEngine()
 engine.update(new Uint8Array(128),16,true)
 const bins=new Uint8Array(1024);bins.fill(255,84,120)
 expect(engine.update(bins,16,true).snap).toBeGreaterThan(0)
})

it.each([44100,48000,96000])('maps genuine bass and high tones by Hz at %s Hz',sampleRate=>{
 const bass=new Uint8Array(1024),high=new Uint8Array(1024),format={sampleRate,fftSize:2048}
 bass[Math.round(90*2048/sampleRate)]=255;high[Math.round(5000*2048/sampleRate)]=255
 const lowState=new RealtimeBeatEngine().update(bass,16,true,format)
 const highState=new RealtimeBeatEngine().update(high,16,true,format)
 expect(lowState.bass).toBeGreaterThan(0);expect(lowState.snap).toBe(0)
 expect(highState.snap).toBeGreaterThan(0);expect(highState.bass).toBe(0)
})


it('does not repeat a beat hit while paused',()=>{
 const engine=new RealtimeBeatEngine(),bins=new Uint8Array(1024);bins.fill(255,1,8)
 expect(engine.update(bins,16,true,{sampleRate:48000,fftSize:2048}).justHit).toBe(true)
 expect(engine.update(bins,16,false).justHit).toBe(false)
})
