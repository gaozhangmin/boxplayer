import {expect,it} from 'vitest'
import {createBeatCamera} from '@/features/music/mineradio/cover-upstream'
const beat={time:1,strength:.95,confidence:.95,impact:.9,low:.8,body:.15,snap:.05,primary:true}
const context={dt:1/60,time:0,playing:true,enabled:true,shake:.5,mode:'mr',session:'a',map:{cameraBeats:[beat,{...beat,time:3}]},energy:.5,low:.7}
it('runs original mapped camera envelopes and clears stale events after seek, pause and session change',()=>{
 const camera=createBeatCamera()
 camera.step(context)
 for(let t=.1;t<.95;t+=.1)camera.step({...context,time:t})
 expect(camera.step({...context,time:.95}).eventCount).toBe(1)
 const hit=camera.step({...context,time:1.02})
 expect(hit.punch).toBeGreaterThan(0);expect(hit.radiusKick).toBeGreaterThan(0)
 const held=camera.step({...context,time:1.02,dt:.1,playing:false})
 expect(held.punch).toBeGreaterThan(0);expect(held.punch).toBeLessThan(hit.punch);expect(held.eventCount).toBe(0)
 expect(camera.step({...context,time:2.5}).eventCount).toBe(0)
 expect(camera.step({...context,time:2.95}).eventCount).toBe(1)
 const paused=camera.step({...context,time:2.95,playing:false})
 expect(paused.eventCount).toBe(0)
 const changed=camera.step({...context,time:0,session:'b',map:null})
 expect(changed.eventCount).toBe(0);expect(changed.punch).toBe(0)
})
it('uses DJ map scheduling and ignores disabled/weak nonprimary MR events',()=>{
 const dj=createBeatCamera(),ctx={...context,mode:'dj'}
 dj.step(ctx)
 for(let t=.1;t<1.02;t+=.02)dj.step({...ctx,time:t})
 expect(dj.step({...ctx,time:1.02}).punch).toBeGreaterThan(0)
 const disabled=createBeatCamera()
 disabled.step({...context,enabled:false})
 for(let t=.1;t<1.1;t+=.02)expect(disabled.step({...context,enabled:false,time:t}).eventCount).toBe(0)
 const weak=createBeatCamera(),map={cameraBeats:[{...beat,primary:false,strength:.2,impact:.1}]}
 weak.step({...context,map})
 for(let t=.1;t<1.1;t+=.02)expect(weak.step({...context,map,time:t}).eventCount).toBe(0)
})

it.each(['downbeat','push','drop','rebound','accent'])('keeps %s envelopes finite in MR and DJ modes',combo=>{
 for(const mode of ['mr','dj']){
  const camera=createBeatCamera(),map={cameraBeats:[{...beat,combo}]},ctx={...context,map,mode}
  camera.step(ctx)
  for(let t=.1;t<1;t+=.02)camera.step({...ctx,time:t})
  const frame=camera.step({...ctx,time:1.02})
  expect(frame.punch).toBeGreaterThan(0)
  expect(Object.values(frame).every(Number.isFinite)).toBe(true)
  expect(frame.eventCount).toBeLessThanOrEqual(mode==='dj'?12:8)
 }
})
