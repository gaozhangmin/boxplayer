import {mount,flushPromises} from '@vue/test-utils'
import {createPinia} from 'pinia'
import {afterEach,expect,it,vi} from 'vitest'
const state=vi.hoisted(()=>{
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn(),removeItem:vi.fn()})
 return {store:{books:[],notesByBookId:{},bookmarksByBookId:{},loadNotesByBookId:vi.fn(async()=>[]),loadBookmarksByBookId:vi.fn(async()=>[]),appendBookNote:vi.fn(async()=>{}),updateBookMetadata:vi.fn(async()=>{})},createHighlight:vi.fn(async(_book:any,memo:string)=>document.getSelection()?.toString()==='Reader fixture'?({id:'note-one',book_id:'fixture',notes:memo,text:'Reader fixture'}):null)}
})
vi.mock('@/features/media/electron/store/booklibrary',()=>({default:()=>state.store}))
vi.mock('@/features/media/electron/utils/message',()=>({default:{success:vi.fn(),warning:vi.fn(),error:vi.fn()}}))
vi.mock('@/features/media/electron/utils/bookReader',()=>({applyDoublePageCss:vi.fn(),createBookReader:vi.fn(async(options:any)=>{
 const p=document.createElement('p');p.textContent='Reader fixture';options.container.append(p)
 return {getChapters:()=>[{label:'Chapter',href:'chapter'}],goToChapter:async()=>{},renderHighlights:async()=>{},getPosition:()=>({percentage:0,chapterDocIndex:'0'}),getProgressText:()=>'',getBookCover:async()=>null,createHighlight:state.createHighlight,destroy:vi.fn(),applyStyles:vi.fn(),updateColors:vi.fn(),rendition:{on:vi.fn(),off:vi.fn(),getProgress:async()=>({})}}
})}))
import Reader from '@/features/media/electron/layout/BookReaderModal.vue'
afterEach(()=>{vi.useRealTimers();document.getSelection()?.removeAllRanges()})
it('opens the real selection menu, keeps its note editor after selection loss, and saves through the reader/store',async()=>{
 vi.useFakeTimers();Object.defineProperty(document.documentElement,'requestFullscreen',{configurable:true,value:async()=>{}})
 const view=mount(Reader,{attachTo:document.body,props:{visible:true,sourceUrlOverride:'data:application/epub+zip;base64,AA==',book:{id:'fixture',file_name:'fixture.epub',ext:'epub',title:'Fixture'} as any},global:{plugins:[createPinia()],stubs:{Teleport:false}}})
 try{
  await flushPromises()
  const p=document.querySelector('#page-area p')!;expect(p).not.toBeNull()
  const selection=document.getSelection()!,range=document.createRange();range.selectNodeContents(p)
  vi.spyOn(range,'getBoundingClientRect').mockReturnValue({left:100,top:150,width:120,height:20} as DOMRect)
  selection.removeAllRanges();selection.addRange(range)
  await vi.advanceTimersByTimeAsync(200);await flushPromises()
  const popup=document.querySelector('.selection-popup')!;expect(popup).not.toBeNull()
  const note=Array.from(popup.querySelectorAll('button')).find(button=>button.title==='笔记')!;expect(note).toBeTruthy();note.click();await flushPromises()
  const input=popup.querySelector('textarea')!;expect(input).not.toBeNull()
  const down=new MouseEvent('mousedown',{bubbles:true,cancelable:true});input.dispatchEvent(down);expect(down.defaultPrevented).toBe(false)
  selection.removeAllRanges();await vi.advanceTimersByTimeAsync(200);await flushPromises();expect(document.querySelector('.selection-note-editor')).not.toBeNull()
  input.value='M7 note fixture';input.dispatchEvent(new Event('input',{bubbles:true}));await flushPromises()
  const save=Array.from(popup.querySelectorAll('button')).find(button=>button.textContent?.trim()==='保存')!;save.click();await flushPromises()
  expect(state.createHighlight).toHaveBeenCalledWith(expect.objectContaining({id:'fixture'}),'M7 note fixture',0)
  expect(state.store.appendBookNote).toHaveBeenCalledWith(expect.objectContaining({id:'note-one',notes:'M7 note fixture'}))
  expect(document.querySelector('.selection-popup')).toBeNull()
 }finally{view.unmount()}
})
