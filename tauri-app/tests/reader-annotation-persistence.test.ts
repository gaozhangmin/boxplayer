import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { IBookNote } from '@/features/media/electron/types/bookNote'
import type { IBookBookmark } from '@/features/media/electron/types/bookBookmark'
vi.hoisted(()=>{vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn(),removeItem:vi.fn()})})
vi.mock('@/platform/native',async orig=>({...await orig<object>(),nativeCall:vi.fn()}))
import { AnnotationSelectionChanged, captureAnnotations } from '@/features/media/electron/utils/bookAnnotationRemoval'
import { nativeCall } from '@/platform/native'
import useBooks from '@/features/media/electron/store/booklibrary'
const note=(book_id:string,id='note'):IBookNote=>({id,book_id,user_id:'qa',drive_id:'qa',file_id:book_id,kind:'note',text:'synthetic passage',note:'synthetic draft',chapter:'one',chapter_index:0,position:{percentage:0},range:'[]',color:1,tags:[],created_at:1,updated_at:1})
const mark=(book_id:string,id='mark'):IBookBookmark=>({id,book_id,user_id:'qa',drive_id:'qa',file_id:book_id,label:'synthetic mark',chapter:'one',position:{},percentage:0,created_at:1,updated_at:1})
let data={notes:[note('A')],bookmarks:[mark('A')],books:[],sources:[],music:[]}
let rejectSave=false, rejectRead=false, loseReply=false, writes=0,rev=1,afterRead:(()=>void)|undefined
const clone=<T>(x:T):T=>JSON.parse(JSON.stringify(x))
function store(){const s=useBooks();s.notesByBookId={A:clone(data.notes.filter(r=>r.book_id==='A')),B:clone(data.notes.filter(r=>r.book_id==='B'))};s.bookmarksByBookId={A:clone(data.bookmarks.filter(r=>r.book_id==='A')),B:clone(data.bookmarks.filter(r=>r.book_id==='B'))};return s}
beforeEach(()=>{setActivePinia(createPinia());data={notes:[note('A'),note('B')],bookmarks:[mark('A'),mark('B')],books:[],sources:[],music:[]};rejectSave=false;rejectRead=false;loseReply=false;writes=0;rev=1;afterRead=undefined;vi.mocked(nativeCall).mockImplementation(async(c,args)=>{if(c==='media_library_load'){if(rejectRead)throw Error('synthetic read refusal');const next={revision:rev,data:clone(data)};afterRead?.();afterRead=undefined;return next}if(c==='media_library_save'){writes++;if(rejectSave)throw Error('synthetic storage denial');if(args?.expectedRevision!==rev)throw {code:'MEDIA_STORE_CONFLICT'};data=clone(args.data as typeof data);rev++;if(loseReply)throw Error('synthetic lost receipt');return rev}return null})})
it.each(['note','bookmark'] as const)('rejects a failed %s write while retaining the same visible and stored annotation',async kind=>{
 const s=store();rejectSave=true
 const result=kind==='note'?s.deleteBookNotesByIds('A',['note']):s.deleteBookBookmarksByIds('A',['mark'])
 await expect(result).rejects.toBeDefined()
 expect(s.notesByBookId.A).toHaveLength(1);expect(s.bookmarksByBookId.A).toHaveLength(1)
 expect(data.notes).toHaveLength(2);expect(data.bookmarks).toHaveLength(2);expect(writes).toBe(1)
})
it('never removes an annotation of a different book even when its ID matches',async()=>{
 const s=store();expect(await s.deleteBookNotesByIds('A',['note'])).toBe(1);expect(data.notes.map(n=>n.book_id)).toEqual(['B']);expect(s.notesByBookId.B).toHaveLength(1)
})
function scope(s: ReturnType<typeof store>, all=true) {
  return captureAnnotations('A', {notes:s.notesByBookId.A, bookmarks:s.bookmarksByBookId.A}, all)
}
it('commits a mixed current-book selection once; preserves other books and all non-annotations', async()=>{
  const s=store(), plan=scope(s)
  expect(await s.removeAnnotationSnapshot(plan)).toBe(2)
  expect(writes).toBe(1);expect(data.notes).toEqual([note('B')]);expect(data.bookmarks).toEqual([mark('B')])
  expect(s.notesByBookId.A).toEqual([]);expect(s.bookmarksByBookId.A).toEqual([])
})
it.each(['add','edit','remove','replace'] as const)('re-checks whole scope after a revision conflict: %s aborts without mutating either group', async(change)=>{
  const s=store(), plan=scope(s)
  afterRead=()=>{
    rev++
    if(change==='add')data.bookmarks.push(mark('A','new'))
    if(change==='edit')data.notes[0].note='edited elsewhere'
    if(change==='remove')data.bookmarks=data.bookmarks.filter(b=>b.book_id!=='A')
    if(change==='replace')data.bookmarks[0]=mark('A','replacement')
  }
  await expect(s.removeAnnotationSnapshot(plan)).rejects.toBeInstanceOf(AnnotationSelectionChanged)
  expect(writes).toBe(1) // only the original conflict; no mutation at either revision
  expect(data.notes.find(n=>n.book_id==='A')).toBeDefined();expect(s.notesByBookId.A).toHaveLength(1)
  expect(data.notes.find(n=>n.book_id==='B')).toBeDefined()
})
it('blocks a stale screen before dispatch, and treats missing/duplicate IDs as a scope change without writes',async()=>{
  const s=store();await expect(s.removeAnnotationSnapshot(scope(s),()=>false)).rejects.toThrow()
  await expect(s.deleteBookBookmarksByIds('A',['missing'])).rejects.toBeInstanceOf(AnnotationSelectionChanged)
  await expect(s.deleteBookNotesByIds('A',['note','note'])).rejects.toBeInstanceOf(AnnotationSelectionChanged)
  expect(writes).toBe(0);expect(data.bookmarks).toHaveLength(2)
})
it('does not evict newer same-ID cache rows or an additional local entry on receipt', async()=>{
  const s=store(), plan=scope(s,false)
  afterRead=()=>{s.notesByBookId.A=[{...note('A'),note:'new draft from another view'},note('A','new')]}
  await s.removeAnnotationSnapshot(plan)
  expect(s.notesByBookId.A.map(n=>n.note)).toEqual(['new draft from another view','synthetic draft'])
})
it('resolves a lost success reply using a read only, even after a failed first reload',async()=>{
  const s=store(), plan=scope(s);loseReply=true
  await expect(s.removeAnnotationSnapshot(plan)).rejects.toThrow()
  expect(writes).toBe(1);expect(s.bookmarksByBookId.A).toHaveLength(1);expect(data.bookmarks).toEqual([mark('B')])
  rejectRead=true;await expect(s.refreshBookAnnotations('A')).rejects.toThrow();expect(s.bookmarksByBookId.A).toHaveLength(1)
  rejectRead=false;expect(await s.refreshBookAnnotations('A')).toEqual({notes:[],bookmarks:[]});expect(writes).toBe(1)
  expect(s.notesByBookId.B).toEqual([note('B')])
})
