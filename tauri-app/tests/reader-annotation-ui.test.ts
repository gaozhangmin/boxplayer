// The actual Vue reader, Pinia store, Arco controls and confirmation modal. Only EPUB paint and native persistence are synthetic.
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Arco from '@arco-design/web-vue'
import type { IBookItem } from '@/features/media/electron/types/book'
import type { IBookNote } from '@/features/media/electron/types/bookNote'
import type { IBookBookmark } from '@/features/media/electron/types/bookBookmark'

const bridge = vi.hoisted(() => {
  vi.stubGlobal('localStorage', {getItem:()=>null, setItem:vi.fn(), removeItem:vi.fn()})
  return {erase:vi.fn(), notify:vi.fn(), invoke:vi.fn(), opened:vi.fn()}
})
vi.mock('@/platform/native',async load=>({...await load<object>(),nativeCall:bridge.invoke}))
vi.mock('@/features/media/electron/utils/message',()=>({default:{success:bridge.notify,warning:vi.fn(),error:vi.fn(),info:vi.fn()}}))
vi.mock('@/features/media/electron/utils/bookReader',()=>({
  applyDoublePageCss:vi.fn(),createBookReader:async (options:{container:HTMLElement})=>{
    const page=document.createElement('p');page.textContent='Synthetic page';options.container.append(page);bridge.opened()
    return {getChapters:()=>[{label:'Chapter',href:'c'}],goToChapter:async()=>{},getPosition:()=>({percentage:0,chapterDocIndex:'0'}),
      getProgressText:()=>'',getBookCover:async()=>null,removeHighlight:bridge.erase,renderHighlights:async()=>{},destroy:vi.fn(),
      applyStyles:vi.fn(),updateColors:vi.fn(),rendition:{on:vi.fn(),off:vi.fn(),getProgress:async()=>({})}}
  }
}))
import Reader from '@/features/media/electron/layout/BookReaderModal.vue'
const book=(id:string)=>({id,file_id:id,drive_id:'fixture',user_id:'fixture',file_name:id+'.epub',ext:'epub',title:'Fixture '+id} as IBookItem)
const note=(book_id:string,memo:boolean):IBookNote=>({id:memo?'shared':'tint',book_id,user_id:'fixture',drive_id:'fixture',file_id:book_id,kind:memo?'note':'highlight',text:(memo?'Passage ':'Highlight ')+book_id,note:memo?'Original memo':'',chapter:'one',chapter_index:0,position:{percentage:0},range:'[]',color:1,tags:[],created_at:1,updated_at:1})
const mark=(book_id:string,id='pin'):IBookBookmark=>({id,book_id,user_id:'fixture',drive_id:'fixture',file_id:book_id,label:'Bookmark '+book_id,chapter:'one',position:{},percentage:0,created_at:1,updated_at:1})
const seed=()=>({books:[] as IBookItem[],notes:['A','B'].flatMap(id=>[note(id,true),note(id,false)]),bookmarks:['A','B'].map(id=>mark(id)),music:[],sources:[]})
let data=seed(),rev=1,rejectNext=false,writes=0,hold:undefined|(()=>Promise<void>)
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value))
beforeEach(()=>{
  data=seed();rev=1;rejectNext=false;writes=0;hold=undefined;bridge.erase.mockReset()
  Object.defineProperty(document.documentElement,'requestFullscreen',{configurable:true,value:async()=>{}})
  bridge.invoke.mockImplementation(async (cmd:string,args:Record<string,unknown>={})=>{
    if(cmd==='media_library_load')return {revision:rev,data:clone(data)}
    if(cmd==='media_library_save'){
      writes++;if(hold)await hold()
      if(rejectNext){rejectNext=false;throw Error('synthetic refused write')}
      if(args.expectedRevision!==rev)throw {code:'MEDIA_STORE_CONFLICT'}
      data=clone(args.data as typeof data);return ++rev
    }
    return null
  })
})
let unmount:(()=>void)|undefined
afterEach(()=>{unmount?.();unmount=undefined;document.body.replaceChildren()})
const element=<T extends HTMLElement=HTMLElement>(selector:string)=>{const n=document.querySelector<T>(selector);if(!n)throw Error('Missing '+selector);return n}
const click=async(s:string)=>{element(s).click();await flushPromises()}
const tab=async(n:number)=>click('.nav-tabs button:nth-child('+n+')')
async function start(){
  const vm=mount(Reader,{attachTo:document.body,props:{visible:true,sourceUrlOverride:'data:application/epub+zip;base64,AA==',book:book('A')},global:{plugins:[createPinia(),Arco],stubs:{Teleport:false}}})
  unmount=()=>vm.unmount()
  await flushPromises();expect(bridge.opened).toHaveBeenCalled()
  await click('.trigger-left');await tab(3)
  expect(element('.nav-list-item').textContent).toContain('Passage A')
  return vm
}
it('keeps a typed note draft, row and rendered mark on storage refusal; recovery reload does not delete, fresh consent removes only book A',async()=>{
  await start()
  await click('.nav-list-item .nav-item-actions button:nth-child(2)')
  const draft=element<HTMLTextAreaElement>('.nav-note-editor textarea,textarea.nav-note-editor')
  draft.value='Unsaved local draft';draft.dispatchEvent(new Event('input',{bubbles:true}));await flushPromises()
  rejectNext=true;await click('[data-remove-note]')
  expect(element('[role=dialog]').textContent).toContain('Fixture A');expect(writes).toBe(0)
  await click('[data-confirm-annotations]')
  expect(element('[role=alert]').textContent).toContain('未能确认');expect(writes).toBe(1)
  expect(element<HTMLTextAreaElement>('.nav-note-editor textarea,textarea.nav-note-editor').value).toBe('Unsaved local draft')
  expect(bridge.erase).not.toHaveBeenCalled();expect(bridge.notify).not.toHaveBeenCalled()
  expect(data.notes.map(r=>r.book_id+':'+r.id)).toContain('A:shared')
  await click('[data-recover-annotations]');expect(writes).toBe(1);expect(document.querySelector('[role=alert]')).toBeNull()
  expect(draft.value).toBe('Unsaved local draft')
  await click('[data-remove-note]');await click('[data-confirm-annotations]')
  expect(writes).toBe(2);expect(data.notes.map(r=>r.book_id+':'+r.id)).toEqual(['A:tint','B:shared','B:tint'])
  expect(bridge.erase).toHaveBeenCalledWith(expect.objectContaining({id:'shared',book_id:'A'}))
  expect(document.querySelector('.nav-note-editor')).toBeNull()
})
it('a bookmark refusal keeps the row with a read-only recovery; Escape from confirmation leaves the reader, focus and all records intact',async()=>{
  const vm=await start();await tab(2);const trigger=element<HTMLButtonElement>('[data-remove-bookmark]')
  trigger.focus();await click('[data-remove-bookmark]')
  expect(element('[role=dialog]').textContent).toContain('1 枚书签')
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await flushPromises()
  expect(document.querySelector('[role=dialog]')).toBeNull();expect(document.activeElement).toBe(trigger)
  expect(vm.emitted('update:visible')).toBeUndefined();expect(writes).toBe(0)
  rejectNext=true;await click('[data-remove-bookmark]');await click('[data-confirm-annotations]')
  expect(element('[role=alert]').textContent).toContain('未能确认');expect(element('.nav-list-item').textContent).toContain('Bookmark A')
  await click('[data-recover-annotations]');expect(writes).toBe(1);expect(data.bookmarks).toEqual([mark('A'),mark('B')])
})
it('names the book and counts in clear-all; a newly arrived mark aborts without writing, then renewed confirmation commits the new scope exactly once',async()=>{
  await start();await click('[data-remove-all]')
  const prompt=element('[role=dialog]');expect(prompt.textContent).toContain('Fixture A')
  expect(prompt.textContent).toContain('1 条笔记、1 处高亮、1 枚书签');expect(writes).toBe(0)
  data.bookmarks.push(mark('A','late'));rev++
  await click('[data-confirm-annotations]');expect(writes).toBe(0);expect(element('[role=alert]').textContent).toContain('批注已变化')
  expect(data.notes).toHaveLength(4);expect(data.bookmarks).toHaveLength(3)
  await click('[data-recover-annotations]');expect(writes).toBe(0);await click('[data-remove-all]')
  expect(element('[role=dialog]').textContent).toContain('1 条笔记、1 处高亮、2 枚书签')
  await click('[data-confirm-annotations]');expect(writes).toBe(1)
  expect(data.notes).toEqual([note('B',true),note('B',false)]);expect(data.bookmarks).toEqual([mark('B')])
  expect(document.querySelector('[data-remove-all]')).toBeNull();expect(bridge.erase).toHaveBeenCalledTimes(2)
})
it('retries a post-commit rendering failure without a second write, and a late failure after switching books does not hide the new row',async()=>{
  const vm=await start();bridge.erase.mockRejectedValueOnce(Error('paint'))
  await click('[data-remove-note]');await click('[data-confirm-annotations]')
  expect(element('[role=alert]').textContent).toContain('高亮未完全刷新');expect(writes).toBe(1)
  await click('[data-recover-annotations]');expect(writes).toBe(1);expect(bridge.erase).toHaveBeenCalledTimes(2)
  await tab(2);let release!:()=>void;hold=()=>new Promise<void>(r=>{release=r});rejectNext=true
  await click('[data-remove-bookmark]');await click('[data-confirm-annotations]')
  expect(writes).toBe(2);expect(element('[role=dialog]').getAttribute('aria-busy')).toBe('true')
  await vm.setProps({book:book('B')});await flushPromises();release();await flushPromises()
  await click('.trigger-left');await tab(2)
  expect(element('.nav-list-item').textContent).toContain('Bookmark B')
  expect(document.querySelector('[role=dialog], [role=alert]')).toBeNull();expect(data.bookmarks).toEqual([mark('A'),mark('B')])
})
