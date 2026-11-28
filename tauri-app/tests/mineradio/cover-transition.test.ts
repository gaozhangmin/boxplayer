import {expect,it} from 'vitest'
import * as THREE from 'three'
import {createCoverTransition} from '@/features/music/mineradio/cover-upstream'

it('runs the original preset pulse, uploads idle-triggered ripples and restores custom values',()=>{
 const runtime=createCoverTransition(THREE),fx={scatter:.17,point:1.37}
 expect(runtime.step(2,.016,fx,0,0,0)).toEqual({...fx,burst:0,rippleCount:0})
 const before=runtime.texture.version
 const start=runtime.step(2,.016,fx,0,2,0)
 expect(start.burst).toBeGreaterThan(0)
 expect(start.rippleCount).toBe(3)
 expect(runtime.texture.version).toBeGreaterThan(before)
 const peak=runtime.step(2.12,.016,fx,2,2,0)
 expect(peak.point).toBeCloseTo(fx.point*1.048)
 expect(peak.scatter).toBeCloseTo(fx.scatter+.16)
 const end=runtime.step(2.25,.016,fx,2,2,0)
 expect(end.point).toBe(fx.point)
 expect(end.scatter).toBe(fx.scatter)
 for(let i=0;i<130;i++)runtime.step(2.26+i*.016,.016,fx,2,2,0)
 expect(runtime.step(5,.016,fx,2,2,0).rippleCount).toBe(0)
 runtime.dispose()
})

it('keeps new visual transitions subtle and responds to bass onsets with cooldown',()=>{
 const runtime=createCoverTransition(THREE),fx={scatter:0,point:2}
 runtime.step(1,.016,fx,0,4,0)
 const peak=runtime.step(1.12,.016,fx,4,4,0)
 expect(peak.scatter).toBeCloseTo(.026)
 const fresh=createCoverTransition(THREE)
 const hit=fresh.step(1,.016,fx,0,0,.8)
 expect(hit.rippleCount).toBeGreaterThanOrEqual(2)
 expect(hit.rippleCount).toBeLessThanOrEqual(3)
 expect(fresh.step(1.01,.016,fx,0,0,.8).rippleCount).toBe(hit.rippleCount)
 fresh.dispose();runtime.dispose()
})

it('applies original preset camera punch, asymmetric FOV recovery and roll to a real projection',()=>{
 const runtime=createCoverTransition(THREE),camera=new THREE.PerspectiveCamera(45,1.5,.1,90),fx={scatter:0,point:1}
 const beat={punch:0,radiusKick:0,rollKick:0}
 runtime.step(1,.016,fx,0,2,0)
 runtime.updateCameraLens(camera,{cinemaShake:1},beat,{active:false})
 const afterPunch=45-.12*.55*2.35*.24
 expect(camera.fov).toBeCloseTo(afterPunch)
 expect(camera.projectionMatrix.elements[5]).toBeCloseTo(1/Math.tan(THREE.MathUtils.degToRad(afterPunch)/2))
 runtime.updateCameraLens(camera,{cinemaShake:1},beat,{active:false})
 expect(camera.fov).toBeCloseTo(afterPunch+((45-.12*.86*.55*2.35)-afterPunch)*.24)
 camera.fov=44
 runtime.updateCameraLens(camera,{cinemaShake:0},{...beat,rollKick:.3},{active:false})
 expect(camera.fov).toBeCloseTo(44.12)
 expect(camera.rotation.z).toBe(0)
 runtime.updateCameraLens(camera,{cinemaShake:1},{...beat,rollKick:.3},{active:true})
 expect(camera.rotation.z).toBeCloseTo(.3)
 runtime.dispose()
})
