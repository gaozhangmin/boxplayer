import {afterEach,expect,it,vi} from 'vitest'
import {mount} from '@vue/test-utils'
import Stage from '@/features/media/electron/layout/music/MusicImmersiveStage.vue'
import {normalizeMusicFxConfig,DEFAULT_MUSIC_FX} from '@/features/media/electron/utils/radio/FxConfig'
afterEach(()=>vi.restoreAllMocks())
it('keeps legacy preferences and the last geometric scene when clean playback is saved',()=>{
 expect(normalizeMusicFxConfig({intensity:1.2})).toMatchObject({playerInterface:'particleStage',intensity:1.2})
 const clean=normalizeMusicFxConfig({...DEFAULT_MUSIC_FX,playerInterface:'fresh',visualPreset:9,intensity:1.2})
 expect(normalizeMusicFxConfig(JSON.parse(JSON.stringify(clean)))).toMatchObject({playerInterface:'fresh',visualPreset:9,intensity:1.2})
})
it('renders a native cover in clean playback without allocating a graphics context',()=>{
 const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement,type:any,...args:any[]){
  if(String(type).includes('webgl'))throw new Error('clean playback must not initialize GPU')
  return type==='2d'?{createRadialGradient:()=>({addColorStop(){}}),fillRect(){},clearRect(){},measureText:()=>({width:100})}:null
 } as any)
 const wrapper=mount(Stage,{props:{coverUrl:'https://example.test/cover.png',title:'Clean cover',artist:'Artist',playing:false,showLyrics:false,hasLyrics:false,metaLoad:false,lyricLines:[],activeLine:-1,currentTime:0,lyricDebugText:'',lyricDebugTitle:'',visualFx:{...DEFAULT_MUSIC_FX,playerInterface:'fresh'}}})
 expect(wrapper.get('.music-clean-cover').attributes('src')).toBe('https://example.test/cover.png')
 expect(wrapper.get('.music-stage-title').text()).toBe('Clean cover')
 expect(wrapper.get('canvas').attributes('style')).toContain('display: none')
 expect(context.mock.calls.some(([type])=>String(type).includes('webgl'))).toBe(false)
 wrapper.unmount()
})
