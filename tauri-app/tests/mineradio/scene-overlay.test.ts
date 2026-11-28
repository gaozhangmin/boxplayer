import {expect,it} from 'vitest'
import {Group,PerspectiveCamera,Vector2,Vector3,Raycaster,Mesh,PlaneGeometry,MeshBasicMaterial,DoubleSide} from 'three'
import {SceneOrbit} from '@/features/music/mineradio/SceneOrbit'
import {stabilizeSceneOverlay} from '@/features/music/mineradio/SceneOverlay'

it.each([45,58,72])('keeps shelf screen position and picking fixed during visual orbit and zoom while scene text changes perspective at %s degrees',fov=>{
 const layout=new PerspectiveCamera(58,1.5,.1,90),visual=layout.clone(),baseline=new Vector3(0,0,17.2),target=new Vector3()
 layout.position.copy(baseline);layout.lookAt(target);layout.updateMatrixWorld(true)
 const shelf=new Group();shelf.position.set(4,-2,0)
 const card=new Mesh(new PlaneGeometry(2,1),new MeshBasicMaterial({side:DoubleSide}));shelf.add(card)
 shelf.updateMatrixWorld(true)
 const expected=card.getWorldPosition(new Vector3()).project(layout)
 const titlePoint=new Vector3(0,2.1,.35),titleFront=titlePoint.clone().project(layout)
 const orbit=new SceneOrbit()
 orbit.begin(1,0,0);orbit.move(1,230,145,800,600);orbit.end(1);orbit.zoom(-300)
 orbit.apply(visual,baseline,target,1,true)
 visual.fov=fov;visual.updateProjectionMatrix()
 stabilizeSceneOverlay(shelf,visual,layout);shelf.updateMatrixWorld(true)
 const actual=card.getWorldPosition(new Vector3()).project(visual)
 expect(actual.distanceTo(expected)).toBeLessThan(1e-6)
 expect(titlePoint.clone().project(visual).distanceTo(titleFront)).toBeGreaterThan(.1)
 const ray=new Raycaster();ray.setFromCamera(new Vector2(expected.x,expected.y),visual)
 expect(ray.intersectObject(shelf,true)[0]?.object).toBe(card)
 // Recompose the untransformed layout each frame: no accumulated orbit on the shelf.
 stabilizeSceneOverlay(shelf,visual,layout);shelf.updateMatrixWorld(true)
 expect(card.getWorldPosition(new Vector3()).project(visual).distanceTo(expected)).toBeLessThan(1e-6)
})
