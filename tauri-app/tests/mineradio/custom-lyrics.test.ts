import {afterEach,expect,it,vi} from 'vitest'
import {mount} from '@vue/test-utils'
import Editor from '@/features/media/electron/components/radio/CustomLyricModal.vue'
import {readCustomLyrics,saveCustomLyrics,removeCustomLyrics} from '@/features/music/mineradio/customLyrics'
import {getMineradioValue,setMineradioValue,setMineradioValues} from '@/features/media/electron/utils/radio/MineradioStorage'
vi.mock('@/features/media/electron/utils/radio/MineradioStorage',()=>({getMineradioValue:vi.fn(async()=>null),setMineradioValue:vi.fn(async()=>{}),setMineradioValues:vi.fn(async()=>{})}))
afterEach(()=>{vi.resetAllMocks();vi.unstubAllGlobals()})
it('preserves legacy lyrics on failed writes and commits a tombstone before treating deletion as saved',async()=>{
 const legacy='[00:05.00] Original'
 vi.stubGlobal('localStorage',{getItem:vi.fn(()=>legacy)})
 vi.mocked(getMineradioValue).mockResolvedValue(null)
 expect(await readCustomLyrics('owned')).toBe(legacy)
 vi.mocked(setMineradioValues).mockRejectedValueOnce(new Error('disk full'))
 await expect(saveCustomLyrics('owned','replacement')).rejects.toThrow('disk full')
 expect(await readCustomLyrics('owned')).toBe(legacy)
 vi.mocked(setMineradioValues).mockResolvedValue(undefined)
 await removeCustomLyrics('owned')
 const entry=vi.mocked(setMineradioValues).mock.calls.at(-1)![0].find(([key])=>key==='owned')![1]
 expect(entry).toMatchObject({deleted:true,text:''})
 vi.mocked(getMineradioValue).mockResolvedValue(entry)
 expect(await readCustomLyrics('owned')).toBe('')
 vi.mocked(getMineradioValue).mockRejectedValueOnce(new Error('read failed'))
 await expect(readCustomLyrics('owned')).rejects.toThrow('read failed')
})
it('prefills saved text, keeps edited text on save failure, and waits for the owner to close',async()=>{
 const w=mount(Editor,{props:{visible:true,trackKey:'A',trackTitle:'A',initialText:'[00:01.00] Saved'}})
 try{
  expect((w.get('textarea').element as HTMLTextAreaElement).value).toContain('Saved')
  await w.get('textarea').setValue('[00:02.00] Draft')
  await w.get('.lyric-save').trigger('click')
  expect(w.emitted('save')).toEqual([['[00:02.00] Draft']]);expect(w.emitted('close')).toBeUndefined()
  await w.setProps({busy:true});expect(w.get('.lyric-save').attributes('disabled')).toBeDefined()
  await w.get('.lyric-mask').trigger('keydown',{key:'Escape'});expect(w.emitted('close')).toBeUndefined()
  await w.setProps({busy:false,error:'Not saved'})
  expect((w.get('textarea').element as HTMLTextAreaElement).value).toContain('Draft')
  expect(w.get('.lyric-error').text()).toBe('Not saved')
  await w.setProps({trackKey:'B',initialText:'Other song'})
  expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('Other song')
  await w.setProps({readFailed:true})
  expect(w.get('.lyric-save').attributes('disabled')).toBeDefined()
 }finally{w.unmount()}
})
