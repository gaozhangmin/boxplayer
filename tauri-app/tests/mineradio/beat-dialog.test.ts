import {expect,it} from 'vitest'
import {mount} from '@vue/test-utils'
import Dialog from '@/features/music/mineradio/MineradioBeatDialog.vue'
it('selects MR or DJ without starting, confirms only on start, and restores focus on close',async()=>{
 const opener=document.createElement('button');document.body.append(opener);opener.focus()
 const w=mount(Dialog,{props:{title:'Owned local song'},attachTo:document.body})
 try{
  expect(w.get('[role="dialog"]').attributes('aria-modal')).toBe('true')
  expect(w.text()).toContain('Owned local song')
  const choices=w.findAll('.local-beat-tab')
  expect(choices[0].attributes('aria-pressed')).toBe('true')
  await choices[1].trigger('click');expect(choices[1].attributes('aria-pressed')).toBe('true')
  expect(w.emitted('start')).toBeUndefined()
  await w.get('.primary').trigger('click');expect(w.emitted('start')).toEqual([['dj']])
  await w.get('.beat-modal-mask').trigger('keydown',{key:'Escape'})
  expect(w.emitted('close')).toHaveLength(1)
 }finally{w.unmount();expect(document.activeElement).toBe(opener);opener.remove()}
})
it('keeps the dialog operable while analysis is running and cancels without starting another mode',async()=>{
 const w=mount(Dialog,{props:{title:'Owned',analyzing:true,activeMode:'dj',status:'Analyzing'}})
 try{
  expect(w.get('[role="dialog"]').attributes('aria-busy')).toBe('true')
  expect(w.findAll('.local-beat-tab').every(b=>b.attributes('disabled')!==undefined)).toBe(true)
  expect(w.get('.primary').attributes('disabled')).toBeDefined()
  await w.get('.btn-row button').trigger('click');expect(w.emitted('cancel')).toHaveLength(1)
  await w.get('.beat-modal-mask').trigger('keydown',{key:'Escape'})
  expect(w.emitted('cancel')).toHaveLength(2);expect(w.emitted('close')).toBeUndefined()
  expect(w.emitted('start')).toBeUndefined()
  await w.setProps({analyzing:false,failed:true,status:'Try again'})
  expect(w.get('.local-beat-status.failed').text()).toBe('Try again')
  expect(w.get('.primary').attributes('disabled')).toBeUndefined()
 }finally{w.unmount()}
})
