import {expect,it} from 'vitest'
import * as THREE from 'three'
import {syncVisualTint} from '@/features/music/mineradio/visualTint'
import {createCoverUniforms} from '@/features/music/mineradio/cover-upstream'
import {normalizeMusicFxConfig} from '@/features/media/electron/utils/radio/FxConfig'

it('applies custom colour to the real original shader uniforms and restores automatic cover colouring',()=>{
 const texture=new THREE.Texture()
 const uniforms=createCoverUniforms(THREE,{coverTex:texture,prevCoverTex:texture,coverEdgeTex:texture,rippleTex:texture,dotTexture:texture},1)
 syncVisualTint(uniforms,{visualTintMode:'custom',visualTintColor:'#ff0000'})
 expect(uniforms.uTintStrength.value).toBe(.42)
 expect(uniforms.uTintColor.value.getHexString()).toBe('ff0000')
 syncVisualTint(uniforms,{visualTintMode:'auto',visualTintColor:'#ff0000'})
 expect(uniforms.uTintStrength.value).toBe(0)
 texture.dispose()
})
it('preserves saved colours without silently enabling custom mode for old records',()=>{
 expect(normalizeMusicFxConfig({visualTintColor:'#123456'})).toMatchObject({visualTintMode:'auto',visualTintColor:'#123456'})
 expect(normalizeMusicFxConfig({visualTintMode:'custom',visualTintColor:'#123456'})).toMatchObject({visualTintMode:'custom',visualTintColor:'#123456'})
 expect(normalizeMusicFxConfig({visualTintMode:'other',visualTintColor:'bad'})).toMatchObject({visualTintMode:'auto',visualTintColor:'#9db8cf'})
})
