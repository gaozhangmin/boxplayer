import {expect,it} from 'vitest'
import {Vector3} from 'three'
import {PresetCamera} from '@/features/music/mineradio/PresetCamera'
import {defaultOrbitStateForPreset} from '@/features/music/mineradio/cover-upstream'

it.each([[1,0,.03,6.2],[2,0,.15,7],[3,0,.05,8],[4,0,.04,6.5],[6,.18,.10,7.4],[7,0,.18,8.4],[9,-.08,.12,7.4],[10,0,.02,7.15],[11,.10,.11,7],[12,-.12,.18,7.35]])('uses the original %s preset camera coordinates', (p,theta,phi,radius)=>{
 expect(defaultOrbitStateForPreset(p)).toEqual({theta,phi,radius})
 const camera=new PresetCamera(),scale=p===7?1:2.05
 expect(camera.update(p,scale)).toBe(true)
 expect(camera.position.length()).toBeCloseTo(radius*scale)
 const expected=new Vector3(radius*Math.cos(phi)*Math.sin(theta),radius*Math.sin(phi),radius*Math.cos(phi)*Math.cos(theta)).multiplyScalar(scale)
 expect(camera.position.distanceTo(expected)).toBeLessThan(1e-10)
 expect(camera.update(p,scale)).toBe(false)
})
it('preserves the current baseline on preset 5 and reinitializes after disposal',()=>{
 const camera=new PresetCamera()
 camera.update(7,1);const previous=camera.position.clone()
 expect(camera.update(5,2.05)).toBe(false)
 expect(camera.position.distanceTo(previous.multiplyScalar(2.05))).toBeLessThan(1e-10)
 camera.reset();expect(camera.update(5,2.05)).toBe(true)
 expect(camera.position.length()).toBeCloseTo(6.6*2.05)
})

it('keeps original coordinates when an asynchronous runtime changes host world scale',()=>{
 const camera=new PresetCamera()
 camera.update(7,2.05)
 expect(camera.update(7,1)).toBe(false)
 expect(camera.position.length()).toBeCloseTo(8.4)
})
