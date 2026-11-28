import {afterEach,expect,it,vi} from 'vitest'
import {flushPromises,mount} from '@vue/test-utils'
import Console from '@/features/music/mineradio/MineradioVisualConsole.vue'
import {DEFAULT_MUSIC_FX} from '@/features/media/electron/utils/radio/FxConfig'
const api=vi.hoisted(()=>({upload:vi.fn(),remove:vi.fn(),restore:vi.fn(),refresh:vi.fn()}))
vi.mock('@/features/music/mineradio/useCustomLyricFonts',async()=>{
 const {ref}=await import('vue')
 return{useCustomLyricFonts:()=>({...api,state:ref({fonts:[],removed:null}),busy:ref(false),error:ref('')})}
})
afterEach(()=>vi.clearAllMocks())
async function open(){
 const w=mount(Console,{props:{visible:true,modelValue:{...DEFAULT_MUSIC_FX}}})
 await w.findAll('[role=tab]').find(t=>t.text()==='歌词')!.trigger('click')
 await w.get('[data-group="typography"] .fx-fold-head').trigger('click')
 return w
}
it('opens the actual file picker and commits an uploaded font through the existing undo history',async()=>{
 const w=await open()
 try{
  const input=w.get('input[type=file]'),click=vi.spyOn(input.element as HTMLInputElement,'click').mockImplementation(()=>{})
  await w.findAll('button').find(b=>b.text()==='上传字体')!.trigger('click')
  expect(click).toHaveBeenCalledOnce()
  const file=new File(['font'],'custom.ttf')
  Object.defineProperty(input.element,'files',{configurable:true,value:[file]})
  api.upload.mockResolvedValueOnce('custom:test')
  await input.trigger('change');await flushPromises()
  expect(api.upload).toHaveBeenCalledWith(file)
  const next=w.emitted('update:modelValue')!.at(-1)![0] as typeof DEFAULT_MUSIC_FX
  expect(next.lyricFont).toBe('custom:test')
  await w.setProps({modelValue:next})
  await w.get('[title="撤销上一步设置"]').trigger('click')
  expect(w.emitted('update:modelValue')!.at(-1)![0]).toEqual(DEFAULT_MUSIC_FX)
 }finally{w.unmount()}
})
it('does not replace a newer font selection when an upload finishes late',async()=>{
 const w=await open()
 try{
  let finish!:(value:string)=>void
  api.upload.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
  const input=w.get('input[type=file]')
  Object.defineProperty(input.element,'files',{value:[new File(['font'],'custom.ttf')]})
  await input.trigger('change')
  await w.setProps({modelValue:{...DEFAULT_MUSIC_FX,lyricFont:'gothic'}})
  finish('custom:test');await flushPromises()
  expect(w.emitted('update:modelValue')).toBeUndefined()
 }finally{w.unmount()}
})
