import {afterEach,expect,it,vi} from 'vitest'
import * as THREE from 'three'
import {mount} from '@vue/test-utils'
import {ShelfManager,fitShelfSideAnchor} from '@/features/media/electron/utils/radio/ShelfManager'
import {DEFAULT_MUSIC_FX,normalizeMusicFxConfig} from '@/features/media/electron/utils/radio/FxConfig'
import {archiveCodec,musicFxToSnapshot,snapshotToMusicFx} from '@/features/music/mineradio/visualArchives'
import Console from '@/features/music/mineradio/MineradioVisualConsole.vue'
afterEach(()=>vi.restoreAllMocks())
it('keeps a reference-camera card inside embedded viewports without moving a card that already fits',()=>{
 for(const aspect of [1,1.3,2]){
  const camera=new THREE.PerspectiveCamera(45,aspect,.1,100)
  camera.position.set(0,8.4*Math.sin(.18),8.4*Math.cos(.18));camera.lookAt(0,0,0)
  const x=fitShelfSideAnchor(camera,3.18,0,1.08,1.25)
  expect(new THREE.Vector3(x+1.25,0,1.08).project(camera).x).toBeLessThanOrEqual(.940001)
  if(aspect===2)expect(x).toBe(3.18)
 }
})
function stage(){
 const gradient={addColorStop(){}}
 const ctx=new Proxy({measureText:(s:string)=>({width:s.length*12}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
 const shelf=new ShelfManager(),camera=new THREE.PerspectiveCamera(45,1.6,.1,100)
 camera.position.z=17.2;camera.updateMatrixWorld()
 shelf.setCards([{id:'local',title:'本地',subtitle:'',coverUrl:'',trackCount:3,data:{tracks:[{name:'a'},{name:'b'},{name:'c'}]}}])
 shelf.update(1/60,camera);shelf.openContent(0)
 return {shelf,camera,content:(shelf as unknown as {contentGroup:THREE.Group}).contentGroup}
}
it('fills legacy config, clamps malformed settings and preserves advanced shelf values through MR2',async()=>{
 expect(normalizeMusicFxConfig({shelfDetailScale:99,shelfDetailOpenDuration:NaN})).toMatchObject({shelfDetailScale:1.35,shelfDetailOpenDuration:.6,shelfCameraEnterSpeed:.24})
 const fx=normalizeMusicFxConfig({...DEFAULT_MUSIC_FX,shelfDetailOffsetX:2,shelfDetailAngleY:20,shelfSummonOpenDuration:1.8})
 const restored=snapshotToMusicFx((await archiveCodec.decode(await archiveCodec.encode({snapshot:musicFxToSnapshot(fx)}))).snapshot)
 expect(restored).toMatchObject({shelfDetailOffsetX:2,shelfDetailAngleY:20,shelfSummonOpenDuration:1.8})
})
it('moves and scales an open detail without rebuilding it, and uses configured close duration',()=>{
 const {shelf,camera,content}=stage()
 for(let i=0;i<45;i++)shelf.update(1/60,camera)
 const child=content.children[0],x=content.position.x,scale=content.scale.x
 shelf.setConfig({presentation:{...DEFAULT_MUSIC_FX,shelfDetailOffsetX:2,shelfDetailScale:.8,shelfDetailCloseDuration:.8}})
 shelf.update(1/60,camera)
 expect(content.children[0]).toBe(child)
 expect(content.position.x-x).toBeCloseTo(2,1)
 expect(content.scale.x/scale).toBeCloseTo(.8/1.35)
 shelf.closeContent()
 for(let i=0;i<10;i++)shelf.update(1/60,camera)
 expect(shelf.hasVisibleContent()).toBe(true)
 for(let i=0;i<50;i++)shelf.update(1/60,camera)
 expect(shelf.hasVisibleContent()).toBe(false)
 shelf.dispose()
})
it('exposes the three observed groups and lets users restore a changed detail setting',async()=>{
 const w=mount(Console,{props:{visible:true,modelValue:{...DEFAULT_MUSIC_FX,shelfDetailOffsetX:2}}})
 await w.findAll('[role=tab]')[4].trigger('click')
 for(const id of ['shelf-detail-position','shelf-detail-animation','shelf-summon'])expect(w.find(`[data-group="${id}"]`).exists()).toBe(true)
 await w.get('[data-group="shelf-detail-position"] .fx-fold-head').trigger('click')
 await w.get('[aria-label="恢复详情左右默认值"]').trigger('click')
 expect(w.emitted('update:modelValue')!.at(-1)![0]).toMatchObject({shelfDetailOffsetX:0})
 w.unmount()
})
