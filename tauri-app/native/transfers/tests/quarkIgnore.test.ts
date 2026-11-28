import {expect,test} from 'bun:test'
import {reuseQuarkIgnoredChild} from '../quarkIgnore'
import type {IUploadingUI} from '../ports'
const parent='a'.repeat(32),id='b'.repeat(32)
const task=(directory=true)=>({check_name_mode:'ignore',parent_file_id:parent,File:{name:'QA',isDir:directory,size:58,uploaded_file_id:''},Info:{uploadState:'waiting'}} as IUploadingUI)
const response=(rows:any[],total=rows.length)=>({code:0,data:{list:rows},metadata:{_total:total}})
test('existing same-name directory is reused without a create or upload',async()=>{
 const file=task();const paths:string[]=[]
 expect(await reuseQuarkIgnoredChild(file,async path=>{paths.push(path);return response([{fid:id,file_name:'QA',pdir_fid:parent,dir:true}])})).toBe(true)
 expect(file.File.uploaded_file_id).toBe(id);expect(file.Info.uploadState).toBe('success');expect(paths).toHaveLength(1);expect(paths[0]).toStartWith('/file/sort?')
})
test('existing file with exact size is skipped; missing delta continues upload',async()=>{
 const file=task(false)
 expect(await reuseQuarkIgnoredChild(file,async()=>response([{fid:id,file_name:'QA',pdir_fid:parent,dir:false,size:58}]))).toBe(true)
 expect(await reuseQuarkIgnoredChild(task(false),async()=>response([]))).toBe(false)
})
test('failed/incomplete/wrong-parent or ambiguous listings never count as reusable',async()=>{
 for(const raw of [{code:500},response([],1),response([{fid:id,file_name:'QA',pdir_fid:'c'.repeat(32),dir:true}]),response([{fid:id,file_name:'QA',pdir_fid:parent,dir:true},{fid:'c'.repeat(32),file_name:'QA',pdir_fid:parent,dir:true}])]){
  await expect(reuseQuarkIgnoredChild(task(),async()=>raw)).rejects.toThrow()
 }
})
test('different size/type and non-ignore policy do not silently reuse',async()=>{
 await expect(reuseQuarkIgnoredChild(task(false),async()=>response([{fid:id,file_name:'QA',pdir_fid:parent,dir:false,size:59}]))).rejects.toThrow('类型或大小')
 const file=task();file.check_name_mode='refuse';expect(await reuseQuarkIgnoredChild(file,async()=>{throw Error('must not request')})).toBe(false)
 const zero=task(false);zero.File.size=0
 await expect(reuseQuarkIgnoredChild(zero,async()=>response([{fid:id,file_name:'QA',pdir_fid:parent,dir:false,size:null}]))).rejects.toThrow('类型或大小')
})
