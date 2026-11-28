import {expect,test} from 'bun:test'
import {reuseCloud123IgnoredChild} from '../cloud123Ignore'
import type {IUploadingUI} from '../ports'
const task=(dir=true)=>({check_name_mode:'ignore',parent_file_id:'42',File:{name:'QA',isDir:dir,size:44,uploaded_file_id:''},Info:{uploadState:'waiting'}} as IUploadingUI)
const row=(id:number,name='QA',type=1,size=0)=>({fileId:id,parentFileId:42,filename:name,type,size,trashed:0})
const page=(rows:any[],last=-1)=>({code:0,data:{fileList:rows,lastFileId:last}})
test('reuses live exact folder and skips exact size file',async()=>{
 const folder=task();expect(await reuseCloud123IgnoredChild(folder,async()=>page([row(7)]))).toBe(true);expect(folder.File.uploaded_file_id).toBe('7')
 const file=task(false);expect(await reuseCloud123IgnoredChild(file,async()=>page([row(8,'QA',0,44)]))).toBe(true)
 expect(await reuseCloud123IgnoredChild(task(),async()=>page([]))).toBe(false)
})
test('reads all pages and rejects ambiguous, foreign, incomplete or incompatible entries',async()=>{
 let calls=0;const f=task();expect(await reuseCloud123IgnoredChild(f,async()=>++calls===1?page([row(1,'other')],1):page([row(7)]))).toBe(true);expect(calls).toBe(2)
 for(const raw of [page([row(1),row(2)]),page([{...row(1),parentFileId:41}]),page([],2),page([{...row(1),trashed:undefined}]),page([row(1,'QA',0,44)])])await expect(reuseCloud123IgnoredChild(task(),async()=>raw)).rejects.toThrow()
 await expect(reuseCloud123IgnoredChild(task(false),async()=>page([row(1,'QA',0,45)]))).rejects.toThrow()
})
test('rejects repeated cursors and ignores trashed matches',async()=>{
 await expect(reuseCloud123IgnoredChild(task(),async()=>page([row(1,'other')],1))).rejects.toThrow()
 expect(await reuseCloud123IgnoredChild(task(),async()=>page([{...row(1),trashed:1}]))).toBe(false)
 const f=task();f.check_name_mode='refuse';expect(await reuseCloud123IgnoredChild(f,async()=>{throw Error('unexpected')})).toBe(false)
})
test('reports fixed diagnostic categories without leaking response contents',async()=>{
 await expect(reuseCloud123IgnoredChild(task(),async()=>page([{...row(1),parentFileId:undefined}]))).rejects.toThrow('C123_PARENT')
 await expect(reuseCloud123IgnoredChild(task(),async()=>page([{...row(1),trashed:undefined}]))).rejects.toThrow('C123_TRASH')
 await expect(reuseCloud123IgnoredChild(task(),async()=>({code:0,data:{fileList:[],lastFileId:null}}))).rejects.toThrow('C123_PAGE')
})
test('accepts canonical numeric string identifiers but rejects malformed and duplicate identities',async()=>{
 const f=task();expect(await reuseCloud123IgnoredChild(f,async()=>page([{...row(7),fileId:'7',parentFileId:'42'}]))).toBe(true);expect(f.File.uploaded_file_id).toBe('7')
 for(const id of ['007','1e3','9007199254740992','-1',''])await expect(reuseCloud123IgnoredChild(task(),async()=>page([{...row(7),fileId:id}]))).rejects.toThrow('C123_FILE_ID_INVALID')
 await expect(reuseCloud123IgnoredChild(task(),async()=>page([row(7,'other'),{...row(7),fileId:'7'}]))).rejects.toThrow('C123_FILE_ID_DUPLICATE')
})
