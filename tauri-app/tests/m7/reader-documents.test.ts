import {expect,it,vi} from 'vitest'
import {observeReaderDocuments,observeReaderSelection,captureReaderSelection} from '@/features/media/readerDocuments'
it('observes main-document reader selections without reacting to text outside the reader',()=>{
 vi.useFakeTimers()
 const container=document.createElement('div'),text=document.createTextNode('Reader text'),outside=document.createElement('p')
 container.append(text);outside.textContent='Outside';document.body.append(container,outside)
 const changed=vi.fn(),stop=observeReaderSelection(container,changed),selection=document.getSelection()!
 try {
  const range=document.createRange();range.selectNodeContents(outside);selection.removeAllRanges();selection.addRange(range)
  vi.advanceTimersByTime(150);expect(changed).not.toHaveBeenCalled()
  range.selectNodeContents(container);selection.removeAllRanges();selection.addRange(range)
  vi.advanceTimersByTime(150);expect(changed).toHaveBeenCalledTimes(1)
 } finally {stop();selection.removeAllRanges();container.remove();outside.remove();vi.useRealTimers()}
})
it('detects iframe selections when WebKit sends no selectionchange and stops on cleanup',()=>{
 vi.useFakeTimers()
 const container=document.createElement('div'),frame=document.createElement('iframe');container.append(frame);document.body.append(container)
 let text=''
 vi.spyOn(frame.contentWindow!,'getSelection').mockImplementation(()=>({rangeCount:text?1:0,toString:()=>text,getRangeAt:()=>({getBoundingClientRect:()=>({x:1,y:2,width:3,height:4})})}) as any)
 const changed=vi.fn(),stop=observeReaderSelection(container,changed)
 try {
  vi.advanceTimersByTime(150);expect(changed).not.toHaveBeenCalled()
  text='Selected text';vi.advanceTimersByTime(150);expect(changed).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(450);expect(changed).toHaveBeenCalledTimes(1)
  text='';vi.advanceTimersByTime(150);expect(changed).toHaveBeenCalledTimes(2)
  stop();text='Selected again';vi.advanceTimersByTime(300);expect(changed).toHaveBeenCalledTimes(2)
 } finally {stop();container.remove();vi.useRealTimers()}
})
it('keeps selection events attached across iframe load, document replacement and chapter replacement, then cleans up exact documents',async()=>{
 const container=document.createElement('div'),frame=document.createElement('iframe');container.append(frame);document.body.append(container)
 const selected=vi.fn(),bind=vi.fn((doc:Document)=>{doc.addEventListener('selectionchange',selected);return()=>doc.removeEventListener('selectionchange',selected)})
 const stop=observeReaderDocuments(container,bind)
 try{
 const first=frame.contentDocument!;first.dispatchEvent(new Event('selectionchange'));expect(selected).toHaveBeenCalledTimes(1)
 const replacement=document.implementation.createHTMLDocument('chapter')
 Object.defineProperty(frame,'contentDocument',{configurable:true,get:()=>replacement});frame.dispatchEvent(new Event('load'))
 first.dispatchEvent(new Event('selectionchange'));expect(selected).toHaveBeenCalledTimes(1)
 replacement.dispatchEvent(new Event('selectionchange'));expect(selected).toHaveBeenCalledTimes(2)
 frame.dispatchEvent(new Event('load'));replacement.dispatchEvent(new Event('selectionchange'));expect(selected).toHaveBeenCalledTimes(3)
 const next=document.createElement('iframe');frame.replaceWith(next);await new Promise(resolve=>setTimeout(resolve,0))
 replacement.dispatchEvent(new Event('selectionchange'));expect(selected).toHaveBeenCalledTimes(3)
 next.contentDocument!.dispatchEvent(new Event('selectionchange'));expect(selected).toHaveBeenCalledTimes(4)
 stop();next.contentDocument!.dispatchEvent(new Event('selectionchange'));expect(selected).toHaveBeenCalledTimes(4)
 }finally{stop();container.remove()}
})

it('restores a note selection after textarea focus but refuses a removed chapter',()=>{
 const container=document.createElement('div'),p=document.createElement('p');p.textContent='Chapter text';container.append(p);document.body.append(container)
 const selection=document.getSelection()!,range=document.createRange();range.selectNodeContents(p);selection.removeAllRanges();selection.addRange(range)
 try{const saved=captureReaderSelection(container)!;selection.removeAllRanges();expect(saved.restore()).toBe(true);expect(selection.toString()).toBe('Chapter text');p.remove();expect(saved.restore()).toBe(false)}
 finally{selection.removeAllRanges();container.remove()}
})
