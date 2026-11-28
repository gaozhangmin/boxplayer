import {expect,it} from 'vitest'
import {PerspectiveCamera} from 'three'
import {FreeCamera} from '@/features/media/electron/utils/radio/FreeCamera'
it('ignores typing, repeats and hidden-stage shortcuts, clears movement on blur and fully resets',()=>{
 const free=new FreeCamera(),camera=new PerspectiveCamera()
 const key=(code:string,target:EventTarget=document,repeat=false)=>target.dispatchEvent(new KeyboardEvent('keydown',{code,bubbles:true,repeat}))
 const input=document.createElement('input');document.body.append(input)
 free.attach()
 try{
  key('KeyR',input);expect(free.enabled).toBe(false)
  key('KeyR',document,true);expect(free.enabled).toBe(false)
  free.setInputActive(false);key('KeyR');expect(free.enabled).toBe(false)
  free.setInputActive(true);key('KeyR');expect(free.enabled).toBe(true)
  document.dispatchEvent(new MouseEvent('mousemove',{clientX:500,clientY:300}));free.update(.1,camera)
  expect(camera.quaternion.y).toBeCloseTo(0)
  key('KeyW');free.update(1,camera);expect(camera.position.z).toBeLessThan(18)
  window.dispatchEvent(new Event('blur'));free.reset();free.update(1,camera)
  expect(camera.position.toArray()).toEqual([0,0,18])
  expect(camera.quaternion.y).toBeCloseTo(0)
 }finally{free.dispose();input.remove()}
})
it('freezes held movement while a dialog is open and does not drift when it closes',()=>{
 const free=new FreeCamera(),camera=new PerspectiveCamera(),dialog=document.createElement('div')
 dialog.setAttribute('role','dialog');free.attach()
 try{
  document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyR',bubbles:true}))
  document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyW',bubbles:true}))
  free.update(.1,camera);const position=camera.position.clone()
  document.body.append(dialog);free.update(.1,camera)
  expect(camera.position.distanceTo(position)).toBe(0)
  dialog.remove();free.update(.1,camera)
  expect(camera.position.distanceTo(position)).toBe(0)
 }finally{dialog.remove();free.dispose()}
})
