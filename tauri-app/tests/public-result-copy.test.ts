import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import Group from '@/features/media/electron/layout/PanHubResultGroup.vue'
import { setLocale } from '@/features/media/electron/i18n'
import type { PanHubSearchLink } from '@/features/media/electron/utils/panHubSearch'

vi.mock('@/features/media/electron/utils/modal', () => ({modalDaoRuShareLink:vi.fn()}))
vi.mock('@/features/media/electron/utils/message', () => ({default:{info:vi.fn()}}))
import { modalDaoRuShareLink } from '@/features/media/electron/utils/modal'
const a='https://fixture.invalid/A', b='https://fixture.invalid/B'
const item=(url:string,note:string):PanHubSearchLink=>({url,note,password:'',datetime:''})
const rows={others:[item(a,'Alpha'),item(b,'Beta')],quark:[item(a,'Also A')]}
const info={others:{name:'Other',color:'#456'},quark:{name:'Quark',color:'#789'}}
const stubs={GlobalSearchResultWindow:{props:['count'],template:'<div><slot :start="0" :end="count"/></div>'}}
const render=()=>mount(Group,{props:{merged:rows,platformInfo:info,filterPlatform:'all',sortType:'default'},attachTo:document.body,global:{stubs}})
const origin=Object.getOwnPropertyDescriptor(navigator,'clipboard')
let jobs:{s:string;ok:()=>void;no:(e:Error)=>void}[]=[]
const write=vi.fn((s:string)=>new Promise<void>((ok,no)=>jobs.push({s,ok,no})))
let view:ReturnType<typeof render>
const card=(name:string)=>view.findAll('.ph-card').find(el=>el.get('.ph-card-title').text()===name)!
const button=(name:string)=>card(name).get<HTMLButtonElement>('.ph-action-btn:not(.ph-save-btn)')
const start=async(name:string)=>{const btn=button(name);btn.element.focus();await btn.trigger('click')}
beforeEach(()=>{setLocale('zh-CN');jobs=[];write.mockClear();Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:write}});view=render()})
afterEach(()=>{view.unmount();origin?Object.defineProperty(navigator,'clipboard',origin):Reflect.deleteProperty(navigator,'clipboard');vi.clearAllMocks()})
it('one request stays pending until fulfillment; repeat activation does not write twice or confirm another group',async()=>{
  await start('Alpha');expect(button('Alpha').attributes('aria-busy')).toBe('true');expect(view.find('.copied').exists()).toBe(false)
  await start('Alpha');expect(write).toHaveBeenCalledTimes(1);expect(write).toHaveBeenCalledWith(a)
  jobs[0]!.ok();await flushPromises()
  expect(button('Alpha').classes()).toContain('copied');expect(button('Also A').classes()).not.toContain('copied')
  expect(card('Alpha').get('[role=status]').text()).toContain('已复制');expect(view.emitted('copy')).toBeUndefined()
})
it('current denial exposes only its exact selected field and Esc returns to that button',async()=>{
  await start('Beta');jobs[0]!.no(Error('test private error'));await flushPromises()
  const field=card('Beta').get<HTMLTextAreaElement>('.ph-copy-field')
  expect(field.element.value).toBe(b);expect(field.element.readOnly).toBe(true);expect(field.attributes('aria-label')).toContain('Beta')
  expect(document.activeElement).toBe(field.element);expect(field.element.selectionStart).toBe(0);expect(field.element.selectionEnd).toBe(b.length)
  expect(view.findAll('.ph-copy-field')).toHaveLength(1);expect(view.text()).not.toContain('test private error');expect(view.find('.copied').exists()).toBe(false)
  await field.trigger('keydown',{key:'Escape'});await flushPromises();expect(view.find('.ph-copy-field').exists()).toBe(false);expect(document.activeElement).toBe(button('Beta').element)
})
it.each(['fail','succeed'])('does not let late result A (%s) overwrite newer result B',async old=>{
  await start('Alpha');await start('Beta');jobs[1]!.no(Error('denied'));await flushPromises()
  const selected=document.activeElement
  old==='fail'?jobs[0]!.no(Error('late')):jobs[0]!.ok();await flushPromises()
  expect(document.activeElement).toBe(selected);expect(card('Beta').get<HTMLTextAreaElement>('.ph-copy-field').element.value).toBe(b)
  expect(view.find('.copied').exists()).toBe(false);expect(write).toHaveBeenCalledTimes(2)
})
it('clears a removed target or hidden platform and does not refocus a new result at the same URL',async()=>{
  await start('Alpha');await view.setProps({filterPlatform:'quark'});jobs[0]!.no(Error('late'));await flushPromises()
  expect(view.find('.ph-copy-field').exists()).toBe(false);expect(card('Also A')).toBeTruthy()
  await start('Also A');await view.setProps({merged:{others:[item(a,'Other only')],quark:[]}});jobs[1]!.ok();await flushPromises()
  expect(view.find('.copied').exists()).toBe(false);expect(view.find('.ph-copy-field').exists()).toBe(false)
})
it('does not steal focus from another control after permission rejection; retry still writes only the same URL',async()=>{
  await start('Alpha');button('Beta').element.focus();jobs[0]!.no(Error('denied'));await flushPromises()
  expect(document.activeElement).toBe(button('Beta').element);expect(card('Alpha').find('.ph-copy-field').exists()).toBe(true)
  await start('Alpha');jobs[1]!.ok();await flushPromises();expect(write.mock.calls.map(x=>x[0])).toEqual([a,a]);expect(view.find('.ph-copy-field').exists()).toBe(false)
})
it('also supports a missing clipboard API, without altering link, import, or magnet behavior',async()=>{
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined})
  await start('Alpha');await flushPromises();expect(card('Alpha').get<HTMLTextAreaElement>('.ph-copy-field').element.value).toBe(a)
  expect(card('Alpha').get('a').attributes('href')).toBe(a);expect(modalDaoRuShareLink).not.toHaveBeenCalled();expect(view.emitted('magnet')).toBeUndefined()
})
