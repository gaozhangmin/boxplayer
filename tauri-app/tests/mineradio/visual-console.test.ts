import {expect,it} from 'vitest'
import {mount} from '@vue/test-utils'
import Console from '@/features/music/mineradio/MineradioVisualConsole.vue'
import {DEFAULT_MUSIC_FX} from '@/features/media/electron/utils/radio/FxConfig'
it('selects custom mode when picking a visual colour and restores both colour and mode through undo or default',async()=>{
 const original={...DEFAULT_MUSIC_FX,visualTintColor:'#112233'}
 const w=mount(Console,{props:{modelValue:original,visible:true}})
 try{
  await w.findAll('[role=tab]').find(b=>b.text()==='界面')!.trigger('click')
  await w.get('[data-group="colors"] .fx-fold-head').trigger('click')
  await w.get('input[aria-label="视觉主色"]').setValue('#ff0000')
  const selected=w.emitted('update:modelValue')!.at(-1)![0] as typeof original
  expect(selected).toMatchObject({visualTintMode:'custom',visualTintColor:'#ff0000'})
  expect(original).toMatchObject({visualTintMode:'auto',visualTintColor:'#112233'})
  await w.setProps({modelValue:selected})
  await w.get('[title="撤销上一步设置"]').trigger('click')
  expect(w.emitted('update:modelValue')!.at(-1)![0]).toEqual(original)
  await w.setProps({modelValue:selected})
  await w.findAll('.lyric-color-row').find(row=>row.find('[aria-label="视觉主色"]').exists())!.get('button').trigger('click')
  expect(w.emitted('update:modelValue')!.at(-1)![0]).toMatchObject({visualTintMode:'auto',visualTintColor:DEFAULT_MUSIC_FX.visualTintColor})
 }finally{w.unmount()}
})
it('exposes the drag option and preserves the saved configuration until the owner accepts it',async()=>{
 const config={...DEFAULT_MUSIC_FX,dragOrbitEnabled:true}
 const w=mount(Console,{props:{modelValue:config,visible:true}})
 const group=w.get('[data-group="view-controls"]')
 expect(group.text()).toContain('360°')
 await group.get('input[type="checkbox"]').setValue(false)
 expect((w.emitted('update:modelValue')!.at(-1)![0] as typeof config).dragOrbitEnabled).toBe(false)
 expect(config.dragOrbitEnabled).toBe(true)
 w.unmount()
})
it('uses the six observed categories, finds host controls, updates and restores values without mutating the saved object',async()=>{
 const config={...DEFAULT_MUSIC_FX}
 const wrapper=mount(Console,{props:{modelValue:config,visible:true}})
 expect(wrapper.findAll('[role=tab]').map(t=>t.text())).toEqual(['常用','界面','歌词','动效','歌单架','系统'])
 await wrapper.get('[aria-label="搜索视觉控制台功能"]').setValue('粒子尺寸')
 expect(wrapper.findAll('.fx-fold')).toHaveLength(1)
 await wrapper.get('#fx-point').setValue('1.4')
 const next=wrapper.emitted('update:modelValue')![0][0] as typeof config
 expect(next.point).toBe(1.4);expect(config.point).toBe(DEFAULT_MUSIC_FX.point)
 await wrapper.setProps({modelValue:next})
 await wrapper.get('[title="撤销上一步设置"]').trigger('click')
 expect(wrapper.emitted('update:modelValue')!.at(-1)![0]).toEqual(config)
 expect(wrapper.text()).not.toMatch(/壁纸|Wallpaper|网易云|QQ音乐/)
 wrapper.unmount()
})
it('closes with Escape and does not leave invisible controls in the accessibility tree',async()=>{
 const wrapper=mount(Console,{props:{modelValue:{...DEFAULT_MUSIC_FX},visible:true}})
 await wrapper.get('aside').trigger('keydown',{key:'Escape'});expect(wrapper.emitted('close')).toHaveLength(1)
 await wrapper.setProps({visible:false});expect(wrapper.find('aside').exists()).toBe(false);wrapper.unmount()
})

it('persists the observed lyric display and translation controls in the shared config',async()=>{
 const w=mount(Console,{props:{modelValue:{...DEFAULT_MUSIC_FX},visible:true}})
 await w.findAll('[role=tab]')[2].trigger('click')
 await w.get('[data-group="display"] .fx-fold-head').trigger('click')
 await w.findAll('[data-group="display"] .console-choice button').find(b=>b.text()==='三行')!.trigger('click')
 const next=w.emitted('update:modelValue')!.at(-1)![0] as typeof DEFAULT_MUSIC_FX
 expect(next.lyricDisplayMode).toBe('triple');expect(next.lyricTranslationMode).toBe(DEFAULT_MUSIC_FX.lyricTranslationMode)
 await w.setProps({modelValue:next})
 expect(w.findAll('[data-group="display"] .console-choice button').find(b=>b.text()==='三行')!.attributes('aria-pressed')).toBe('true')
 await w.get('#fx-lyricTranslationScale').setValue('0.8')
 expect((w.emitted('update:modelValue')!.at(-1)![0] as typeof DEFAULT_MUSIC_FX).lyricTranslationScale).toBe(.8)
 w.unmount()
})
it('keeps archive content collapsed until its group is opened, and lays out four real slider cells',async()=>{
 const w=mount(Console,{props:{visible:true,modelValue:DEFAULT_MUSIC_FX}})
 const archive=w.get('[data-group="archives"]')
 expect(archive.get('.fx-fold-body').attributes('style')).toContain('display: none')
 expect(archive.get('.fx-fold-body').attributes('hidden')).toBeDefined()
 expect(archive.get('.fx-fold-body').attributes('inert')).toBeDefined()
 await archive.get('.fx-fold-head').trigger('click')
 expect(archive.get('.fx-fold-body').isVisible()).toBe(true)
 const tab=w.findAll('[role="tab"]').find(b=>b.text()==='动效')!
 await tab.trigger('click')
 const scene=w.get('[data-group="scene"]')
 await scene.get('.fx-fold-head').trigger('click')
 expect(scene.get('.fx-slider').element.children).toHaveLength(4)
 expect(scene.get('.fx-slider output').text()).toBe('0.85')
 w.unmount()
})


it('exposes all original builtin font choices and restores a font change through full-config undo',async()=>{
 const original={...DEFAULT_MUSIC_FX},w=mount(Console,{props:{visible:true,modelValue:original}})
 try{
  await w.findAll('[role=tab]').find(t=>t.text()==='歌词')!.trigger('click')
  await w.get('[data-group="typography"] .fx-fold-head').trigger('click')
  const buttons=w.findAll('[data-group="typography"] .fx-font-grid button')
  expect(buttons).toHaveLength(12)
  await buttons.find(b=>b.text()==='Gothic')!.trigger('click')
  const selected=w.emitted('update:modelValue')!.at(-1)![0] as typeof original
  expect(selected.lyricFont).toBe('gothic');expect(original.lyricFont).toBe('hei')
  await w.setProps({modelValue:selected})
  await w.get('[title="撤销上一步设置"]').trigger('click')
  expect(w.emitted('update:modelValue')!.at(-1)![0]).toEqual(original)
 }finally{w.unmount()}
})

it('uses the original 1x-4x clarity controls and preserves configuration through undo',async()=>{
 const original={...DEFAULT_MUSIC_FX,lyricTextureClarity:1}
 const w=mount(Console,{props:{modelValue:original,visible:true}})
 try{
  await w.findAll('[role=tab]').find(b=>b.text()==='歌词')!.trigger('click')
  await w.get('[data-group="typography"] .fx-fold-head').trigger('click')
  const options=w.findAll('[data-lyric-texture-clarity]')
  expect(options.map(b=>b.text())).toEqual(['1×标清','2×高清','3×超清','4×极致'])
  await w.get('[data-lyric-texture-clarity="4"]').trigger('click')
  const next=w.emitted('update:modelValue')!.at(-1)![0] as typeof original
  expect(next.lyricTextureClarity).toBe(4);expect(original.lyricTextureClarity).toBe(1)
  await w.setProps({modelValue:next});expect(w.get('[data-lyric-texture-clarity="4"]').attributes('aria-pressed')).toBe('true')
  await w.get('[title="撤销上一步设置"]').trigger('click');expect(w.emitted('update:modelValue')!.at(-1)![0]).toEqual(original)
  await w.get('input[aria-label="搜索视觉控制台功能"]').setValue('上下句高清纹理')
  expect(w.get('[data-group="performance"]').text()).toContain('上下句高清纹理')
 }finally{w.unmount()}
})

it('commits the original backdrop strength and independent switches through the existing undo flow',async()=>{
 const original={...DEFAULT_MUSIC_FX,lyricBackgroundAdapt:.72,lyricBackdropAdapt:true,coverBackdropAdapt:true},w=mount(Console,{props:{modelValue:original,visible:true}})
 try{
  await w.get('input[aria-label="搜索视觉控制台功能"]').setValue('亮底避光')
  await w.get('#fx-lyricBackgroundAdapt').setValue('.25')
  const selected=w.emitted('update:modelValue')!.at(-1)![0] as typeof original
  expect(selected).toMatchObject({lyricBackgroundAdapt:.25,lyricBackdropAdapt:true,coverBackdropAdapt:true})
  await w.setProps({modelValue:selected});await w.get('[title="撤销上一步设置"]').trigger('click')
  expect(w.emitted('update:modelValue')!.at(-1)![0]).toEqual(original)
  await w.setProps({modelValue:original});await w.get('input[aria-label="搜索视觉控制台功能"]').setValue('全局歌词避光')
  await w.get('[aria-label="全局歌词避光"]').setValue(false)
  const off=w.emitted('update:modelValue')!.at(-1)![0] as typeof original
  expect(off).toMatchObject({lyricBackdropAdapt:false,coverBackdropAdapt:true,lyricBackgroundAdapt:.72})
  await w.setProps({modelValue:off});await w.get('[aria-label="封面粒子避光"]').setValue(false)
  expect(w.emitted('update:modelValue')!.at(-1)![0]).toMatchObject({lyricBackdropAdapt:false,coverBackdropAdapt:false})
 }finally{w.unmount()}
})
