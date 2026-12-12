import { expect, it, vi } from 'vitest'
import { useReaderAnnotationRemoval } from '@/features/media/electron/utils/useReaderAnnotationRemoval'
import { AnnotationSelectionChanged, captureAnnotations } from '@/features/media/electron/utils/bookAnnotationRemoval'
import type { IBookNote } from '@/features/media/electron/types/bookNote'
const note=(id:string,book_id='A')=>({id,book_id,note:'memo',text:'passage',chapter_index:0} as IBookNote)
function deferred<T>(){let resolve!:(v:T)=>void,reject!:(v:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function setup(){
 const notes=[note('one'),note('two')];let currentBook='A'
 const plan=captureAnnotations('A',{notes,bookmarks:[]},true)
 const bridge={remove:vi.fn(async()=>notes.length),read:vi.fn(async()=>({notes,bookmarks:[]})),eraseMark:vi.fn(async(_n:IBookNote)=>{}),committed:vi.fn(),completed:vi.fn()}
 const ui=useReaderAnnotationRemoval(bridge)
 const open=()=>{const id=currentBook;ui.request(plan,'Book '+id,()=>currentBook===id)}
 return {bridge,ui,open,notes,switchBook:(id:string)=>{currentBook=id;ui.reset()}}
}
it('opening and cancelling confirmation does not write or change the rendition',()=>{
 const {bridge,ui,open}=setup();open();expect(ui.pending.value?.title).toBe('Book A');ui.cancel()
 expect(ui.pending.value).toBeUndefined();expect(bridge.remove).not.toHaveBeenCalled();expect(bridge.eraseMark).not.toHaveBeenCalled()
})
it.each([new Error('synthetic failure'),new AnnotationSelectionChanged()])('keeps marks and draft on failure; reload is read-only, then a fresh confirmation is required',async err=>{
 const {bridge,ui,open}=setup();bridge.remove.mockRejectedValueOnce(err);open();await ui.confirm()
 expect(ui.failure.value?.kind).toBe(err instanceof AnnotationSelectionChanged?'changed':'storage')
 expect(bridge.eraseMark).not.toHaveBeenCalled();expect(bridge.committed).not.toHaveBeenCalled();expect(bridge.completed).not.toHaveBeenCalled()
 open();expect(ui.pending.value).toBeUndefined()
 bridge.read.mockRejectedValueOnce(Error('temporary'));await ui.recover();expect(ui.failure.value?.kind).toBe('storage')
 await ui.recover();expect(ui.failure.value).toBeUndefined();expect(bridge.remove).toHaveBeenCalledTimes(1)
 expect(bridge.committed).not.toHaveBeenCalled();expect(bridge.eraseMark).not.toHaveBeenCalled();expect(bridge.completed).not.toHaveBeenCalled()
 open();await ui.confirm();expect(bridge.remove).toHaveBeenCalledTimes(2);expect(bridge.committed).toHaveBeenCalledOnce()
})
it('a lost response reload removes only marks now absent; it does not repeat or announce a deletion',async()=>{
 const {bridge,ui,open,notes}=setup();bridge.remove.mockRejectedValueOnce(Error('lost response'));open();await ui.confirm()
 bridge.read.mockResolvedValueOnce({notes:[notes[1]],bookmarks:[]});await ui.recover()
 expect(bridge.eraseMark.mock.calls.map(([row])=>row.id)).toEqual(['one']);expect(bridge.remove).toHaveBeenCalledTimes(1);expect(bridge.completed).not.toHaveBeenCalled()
})
it('post-commit renderer failure retries only the mark not refreshed, never the committed write',async()=>{
 const {bridge,ui,open}=setup();bridge.eraseMark.mockRejectedValueOnce(Error('paint'));open();await ui.confirm()
 expect(ui.failure.value?.kind).toBe('paint');expect(bridge.committed).toHaveBeenCalledOnce()
 expect(bridge.completed).not.toHaveBeenCalled();await ui.recover()
 expect(bridge.eraseMark.mock.calls.map(([n])=>n.id)).toEqual(['one','two','one']);expect(bridge.remove).toHaveBeenCalledTimes(1);expect(bridge.read).not.toHaveBeenCalled()
})
it.each(['commit','reject'] as const)('old book %s completing after a switch cannot touch the new book or its pending dialog',async outcome=>{
 const {bridge,ui,open,switchBook}=setup(),pending=deferred<number>();bridge.remove.mockReturnValueOnce(pending.promise)
 open();const done=ui.confirm();void ui.confirm();expect(bridge.remove).toHaveBeenCalledTimes(1)
 switchBook('B');const b=captureAnnotations('B',{notes:[note('one','B')],bookmarks:[]});ui.request(b,'Book B',()=>true)
 outcome==='commit'?pending.resolve(2):pending.reject(Error('synthetic'));await done
 expect(ui.pending.value?.title).toBe('Book B');expect(ui.failure.value).toBeUndefined();expect(bridge.committed).not.toHaveBeenCalled()
 expect(bridge.completed).not.toHaveBeenCalled();expect(bridge.eraseMark).not.toHaveBeenCalled()
})
it('a stale read or paint retry does not display an error or change the subsequent book',async()=>{
 const {bridge,ui,open,switchBook}=setup();bridge.remove.mockRejectedValueOnce(Error('lost'));open();await ui.confirm()
 const late=deferred<{notes:IBookNote[],bookmarks:never[]}>();bridge.read.mockReturnValueOnce(late.promise);const done=ui.recover()
 switchBook('B');late.resolve({notes:[],bookmarks:[]});await done
 expect(ui.failure.value).toBeUndefined();expect(bridge.eraseMark).not.toHaveBeenCalled();expect(ui.busy.value).toBe(false)
})
