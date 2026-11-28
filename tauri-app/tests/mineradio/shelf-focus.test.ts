import {expect,it} from 'vitest'
import * as THREE from 'three'
import {createShelfFocus} from '@/features/music/mineradio/cover-upstream'
const base=new THREE.Vector3(0,0,6.6),target=new THREE.Vector3(),config={preset:0,shelfCameraMode:'dynamic',shelfCameraEnterSpeed:.24,shelfCameraExitSpeed:.24}
it('delays shelf focus, uses original target and smoothly returns while static mode stays at baseline',()=>{
 const focus=createShelfFocus(THREE)
 expect(focus.step(.2,base,target,1,config,'shelf-side',false).punch).toBe(0)
 expect(focus.step(.061,base,target,1,config,'shelf-side',false).punch).toBe(.82)
 let frame=focus.step(.016,base,target,1,config,'shelf-side',false)
 for(let i=0;i<400;i++)frame=focus.step(.016,base,target,1,config,'shelf-side',false)
 expect(frame.lookAt.distanceTo(new THREE.Vector3(2.32,-.10,.72))).toBeLessThan(.01)
 expect(frame.position.distanceTo(frame.lookAt)).toBeCloseTo(4.2,2)
 const focusedTarget=frame.lookAt.length()
 frame=focus.step(.01,base,target,1,{...config,shelfCameraMode:'static'},'shelf-side',false)
 expect(frame.lookAt.length()).toBeLessThan(focusedTarget)
 for(let i=0;i<600;i++)frame=focus.step(.016,base,target,1,config,null,false)
 expect(frame.position.distanceTo(base)).toBeLessThan(.02)
 const staticFocus=createShelfFocus(THREE)
 for(let i=0;i<60;i++)frame=staticFocus.step(.016,base,target,1,{...config,shelfCameraMode:'static'},'shelf-side',false)
 expect(frame.position.distanceTo(base)).toBeLessThan(1e-10)
})
it('retains portrait target, safe preset and host coordinate scale',()=>{
 const focus=createShelfFocus(THREE)
 let frame=focus.step(.27,base.clone().multiplyScalar(2.05),target,2.05,{...config,preset:5},'shelf-detail',true)
 expect(frame.punch).toBe(.30)
 for(let i=0;i<500;i++)frame=focus.step(.016,base.clone().multiplyScalar(2.05),target,2.05,{...config,preset:5},'shelf-detail',true)
 expect(frame.lookAt.distanceTo(new THREE.Vector3(.72,-.36,.84).multiplyScalar(2.05))).toBeLessThan(.01)
 expect(frame.position.distanceTo(frame.lookAt)).toBeCloseTo(5.88*2.05,2)
})

it('focuses queue immediately even with static shelves, then holds for the original 170ms exit delay',()=>{
 const focus=createShelfFocus(THREE),cfg={...config,shelfCameraMode:'static'}
 let frame=focus.step(.001,base,target,1,cfg,'queue',false)
 expect(frame.lookAt.x).toBeLessThan(0)
 for(let i=0;i<250;i++)frame=focus.step(.016,base,target,1,cfg,'queue',false)
 expect(frame.lookAt.x).toBeCloseTo(-1.2)
 expect(frame.position.distanceTo(frame.lookAt)).toBeCloseTo(5.8)
 const x=frame.lookAt.x
 frame=focus.step(.12,base,target,1,cfg,null,false)
 expect(frame.lookAt.x).toBeCloseTo(x)
 frame=focus.step(.051,base,target,1,cfg,null,false)
 expect(frame.lookAt.x).toBeGreaterThan(x)
})
