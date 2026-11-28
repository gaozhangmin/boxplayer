import {afterEach,expect,it,vi} from 'vitest'
import {mount} from '@vue/test-utils'
import Panel from '@/features/music/mineradio/SonicAudioPanel.vue'
import Console from '@/features/music/mineradio/MineradioVisualConsole.vue'
import {createSonicAudioMonitor,sonicAudioDefaults} from '@/features/music/mineradio/sonic-audio-upstream'
import {DEFAULT_MUSIC_FX} from '@/features/media/electron/utils/radio/FxConfig'
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
function fixture(){
 const monitor=createSonicAudioMonitor(),bins=new Uint8Array(1024);bins.fill(220,1,8)
 monitor.step({bins,dt:.05,time:1,playing:true,sampleRate:48000,fftSize:2048,fx:sonicAudioDefaults})
 const paint={clearRect:vi.fn(),fillRect:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn(),arc:vi.fn(),fill:vi.fn()}
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(paint as unknown as CanvasRenderingContext2D)
 let pending:FrameRequestCallback|undefined
 vi.stubGlobal('requestAnimationFrame',vi.fn((fn:FrameRequestCallback)=>{pending=fn;return 1}))
 const cancel=vi.fn(()=>{pending=undefined});vi.stubGlobal('cancelAnimationFrame',cancel)
 return{monitor,paint,cancel,draw:(time:number)=>{const callback=pending;pending=undefined;callback?.(time)},pending:()=>pending}
}
it('draws original bars, range and threshold only while the user opens a visible panel',async()=>{
 const f=fixture(),read=vi.fn(()=>f.monitor.capture()),w=mount(Panel,{props:{active:true,automatic:true,read}})
 try{
  expect(f.pending()).toBeUndefined();expect(read).not.toHaveBeenCalled()
  await w.get('button').trigger('click');f.draw(100);await w.vm.$nextTick()
  expect(read).toHaveBeenCalledOnce();expect(f.paint.fillRect.mock.calls.length).toBeGreaterThan(150)
  expect(f.paint.arc).toHaveBeenCalledOnce();expect(w.text()).toContain('AUTO');expect(w.text()).toContain('Hz')
  expect(w.get('.sonic-audio-meter span').attributes('style')).not.toContain('scaleX(0.000)')
  f.draw(120);expect(read).toHaveBeenCalledOnce()
  await w.setProps({active:false});expect(f.pending()).toBeUndefined()
  f.draw(200);expect(read).toHaveBeenCalledOnce()
  await w.setProps({active:true});f.draw(250);expect(read).toHaveBeenCalledTimes(2)
  await w.get('button').trigger('click');expect(f.pending()).toBeUndefined()
 }finally{w.unmount()}
})
it('keeps a failed read local, stops polling, and supports retry and close',async()=>{
 const f=fixture(),read=vi.fn(()=>{throw Error('fixture read failure')}),w=mount(Panel,{props:{active:true,automatic:false,read}})
 try{
  await w.get('button').trigger('click');f.draw(100);await w.vm.$nextTick()
  expect(w.get('[role=status]').text()).toBe('频谱暂不可用');expect(f.pending()).toBeUndefined()
  await w.get('[aria-label="重试频谱"]').trigger('click');f.draw(200);expect(read).toHaveBeenCalledTimes(2)
  await w.get('button').trigger('click');expect(w.get('button').attributes('aria-expanded')).toBe('false')
 }finally{w.unmount()}
})
it('uses existing console persistence and undo for the original kick settings',async()=>{
 const w=mount(Console,{props:{visible:true,modelValue:{...DEFAULT_MUSIC_FX}}})
 try{
  await w.findAll('[role=tab]').find(t=>t.text()==='动效')!.trigger('click')
  await w.get('[data-group="sonic-audio"] .fx-fold-head').trigger('click')
  expect(w.findAll('[data-group="sonic-audio"] input[type=range]')).toHaveLength(5)
  await w.get('#fx-sonicAudioSensitivity').setValue('35')
  const config=w.emitted('update:modelValue')!.at(-1)![0] as typeof DEFAULT_MUSIC_FX
  expect(config.sonicAudioSensitivity).toBe(35)
  await w.setProps({modelValue:config});await w.get('[title="撤销上一步设置"]').trigger('click')
  expect(w.emitted('update:modelValue')!.at(-1)![0]).toEqual(DEFAULT_MUSIC_FX)
 }finally{w.unmount()}
})
