import {beforeEach,describe,expect,it,vi} from 'vitest'
import {copyCloud123Batch} from '@/features/files/drive/cloud123BatchCopy'
import type {IAliGetFileModel} from '@/features/files/drive/electron/aliapi/alimodels'

const h=vi.hoisted(()=>({pane:{sourceId:'',context:1,file:vi.fn(),list:vi.fn()},copy:vi.fn(),detail:vi.fn(),account:undefined as any}))
vi.mock('@/features/files/drive/ports',()=>({getDrivePane:()=>h.pane}))
vi.mock('@/features/files/drive/providerTransport',()=>({mutationAccount:()=>h.account}))
vi.mock('@/features/files/drive/electron/providers/cloud123FileCmd',()=>({apiCloud123CopyBatch:h.copy,apiCloud123FileDetail:h.detail}))
vi.mock('@/features/files/drive/cloud123BatchScope',()=>({withCloud123BatchScope:async(_s:unknown,_ids:unknown,_p:unknown,check:()=>void,run:()=>Promise<string[]>)=>{check();return {sent:true,rejected:false,value:await run()}}}))

let serial=0
beforeEach(()=>{vi.clearAllMocks();h.account={id:`batch-${++serial}`,providerId:'123',name:'fixture'};h.pane.sourceId=h.account.id;h.pane.context=1})
const makeFiles=()=>['a','b'].map((name,i)=>({file_id:String(i+1),drive_id:h.account.id,parent_file_id:'5',name,isDir:false,size:51}) as IAliGetFileModel)

describe('123 asynchronous batch copy confirmation',()=>{
 it('rechecks a delayed listing without submitting the copy twice',async()=>{
  const files=makeFiles();h.pane.file.mockImplementation(id=>files.find(f=>f.file_id===id))
  const copies=files.map((f,i)=>({...f,file_id:String(i+11),parent_file_id:'0'}))
  h.pane.list.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(copies)
  h.copy.mockResolvedValue(['1','2']);h.detail.mockImplementation(async(_u,id)=>{const row=copies.find(f=>f.file_id===id)!;return {fileId:Number(id),parentFileId:0,filename:row.name,type:0,trashed:0}})
  expect(await copyCloud123Batch(h.account,files,'0',()=>true)).toEqual({success:['1','2'],failures:[]})
  expect(h.copy).toHaveBeenCalledTimes(1);expect(h.pane.list).toHaveBeenCalledTimes(3)
 })
 it('does not confirm ambiguous same-name candidates or resubmit on retry',async()=>{
  const files=makeFiles();h.pane.file.mockImplementation(id=>files.find(f=>f.file_id===id))
  const copies=[{...files[0],file_id:'11'},{...files[0],file_id:'12'},{...files[1],file_id:'13'}]
  h.pane.list.mockResolvedValueOnce([]).mockResolvedValue(copies);h.copy.mockResolvedValue(['1','2'])
  h.detail.mockResolvedValue({fileId:13,parentFileId:0,filename:'b',type:0,trashed:0})
  const result=await copyCloud123Batch(h.account,files,'0',()=>true)
  expect(result.success).toEqual(['2']);expect(result.failures).toHaveLength(1)
  await copyCloud123Batch(h.account,files,'0',()=>true);expect(h.copy).toHaveBeenCalledTimes(1)
 })
})
