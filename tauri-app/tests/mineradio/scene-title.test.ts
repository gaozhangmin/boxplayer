import {afterEach,expect,it,vi} from 'vitest'
import * as THREE from 'three'
import {SceneTrackTitle} from '@/features/music/mineradio/SceneOverlay'
import {StageLyrics} from '@/features/media/electron/utils/radio/StageLyrics'
import {lyricPresentationDefaults} from '@/features/music/mineradio/lyricPresentation'
afterEach(()=>vi.restoreAllMocks())
it('uses the same lyric geometry and typography for fallback titles and responds to settings changes',()=>{
 const gradient={addColorStop(){}}
 const ctx=new Proxy({measureText:(s:string)=>({width:s.length*12}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
 const reference=new StageLyrics(),title=new SceneTrackTitle()
 try{
  const config={...reference.config,fontSize:55,fontWeight:'700',letterSpacing:.08,primaryColor:'#ff0000'}
  reference.config=config;reference.show('Song - Artist',0)
  title.sync(' Song ',' Artist ',true,config)
  const titleMesh=title.group.getObjectsByProperty('type','Mesh').find((m:any)=>m.material instanceof THREE.ShaderMaterial) as THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>
  const referenceMesh=reference.textMeshes()[0] as THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>
  expect(titleMesh.geometry.parameters).toEqual(referenceMesh.geometry.parameters)
  expect(titleMesh.geometry.parameters.width).toBe(6.1)
  expect(titleMesh.material.uniforms.uBaseColor.value.equals(referenceMesh.material.uniforms.uBaseColor.value)).toBe(true)
  const disposed=vi.spyOn(titleMesh.geometry,'dispose')
  title.sync('Song','Artist',true,config);expect(disposed).not.toHaveBeenCalled()
  title.sync('Song','Artist',true,{...config,fontSize:65});expect(disposed).toHaveBeenCalledOnce()
  title.sync('Song','Artist',false,config);expect(title.group.visible).toBe(false)
 }finally{reference.dispose();title.dispose()}
})

it('renders fallback titles as one original non-timeline row and releases pending quality work when hidden',()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
 let time=1000
 vi.spyOn(performance,'now').mockImplementation(()=>time)
 const gradient={addColorStop(){}}
 const ctx=new Proxy({measureText:(s:string)=>({width:s.length*12}),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient},{get:(target,key)=>key in target?target[key as keyof typeof target]:()=>{}})
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
 const title=new SceneTrackTitle(),upload=vi.fn((texture:THREE.Texture)=>texture.onUpdate?.(texture))
 title.setRenderer({capabilities:{isWebGL2:true,maxTextureSize:4096,getMaxAnisotropy:()=>8},initTexture:upload})
 const settings={...lyricPresentationDefaults,lyricDisplayMode:'cinema' as const,lyricTextureClarity:4}
 try{
  title.sync('Song','Artist',true,undefined,settings)
  const view=(title as any).view
  expect(view.track.usesTrack).toBe(false);expect(view.track.trackPersistent).toBe(false)
  expect(view.rowCount).toBe(1)
  const points=title.group.getObjectsByProperty('type','Points') as THREE.Points[]
  expect(points).toHaveLength(1);expect(points[0].geometry.getAttribute('position').count).toBe(132)
  expect(title.group.getObjectByName('lyric-row-effects')!.children).toHaveLength(2)
  const row=view.rows.get('0:primary').layer,base=row.baseLineTexture
  for(let i=0;i<100;i++){time+=20;title.update(.02,{pulse:0,cam:{radiusKick:0}} as any);vi.advanceTimersByTime(20)}
  expect(upload).toHaveBeenCalled();expect(row.qualityTier).toBe(4)
  expect(row.mat.uniforms.uMap.value).not.toBe(base)
  const disposed=vi.spyOn(row.mat.uniforms.uMap.value,'dispose')
  title.invalidateUploads();expect(row.mesh.visible).toBe(false)
  title.sync('Song','Artist',false,undefined,settings)
  expect(disposed).toHaveBeenCalledOnce();expect(view.qualityStats().pending).toBe(0)
  expect(view.qualityStats().bytes).toBe(0);expect(view.rowCount).toBe(0)
  vi.advanceTimersByTime(2000);expect(view.rowCount).toBe(0)
  title.sync('Song','Artist',true,undefined,settings);expect(view.rowCount).toBe(1)
 }finally{title.dispose();vi.useRealTimers()}
})
