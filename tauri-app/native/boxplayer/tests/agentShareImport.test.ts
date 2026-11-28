import {beforeEach,describe,expect,test} from 'bun:test'
import {agentShareImport,installAgentShareImport} from '../agentShareImportHost'
const parent='cdaf0000000000000000000000000001'
const file=(fid:string,file_name:string,size=7,pdir_fid='0')=>({fid,file_name,size,dir:false,pdir_fid,share_fid_token:'private-file-'+fid})
const first=file('a1111111111111111111111111111111','first.mkv'),second=file('b2222222222222222222222222222222','second.srt')
let share:any[],drive:any[],requests:any[],state:string,sync:boolean,unknown:boolean,taskTargets:string[]|undefined
function port(_method:string,args:any):Promise<any>{
 requests.push(structuredClone(args))
 if(args.path==='share/sharepage/token')return Promise.resolve({code:0,data:{stoken:'PRIVATE-STOKEN'}})
 if(args.path==='share/sharepage/detail')return Promise.resolve({code:0,data:{list:share},metadata:{_total:share.length}})
 if(args.path==='file/info')return Promise.resolve({code:0,data:{fid:'cdaf0000000000000000000000000001',dir:true,file_name:'QA'}})
 if(args.path==='file/sort')return Promise.resolve({code:0,data:{list:drive},metadata:{_total:drive.length}})
 // Explicit supported offline protocol fixture; not a live-Quark schema assertion.
 if(args.path==='task')return Promise.resolve({code:0,data:{status:2,...(taskTargets?{save_as:{save_as_top_fids:taskTargets}}:{})}})
 if(args.path==='share/sharepage/save'){
  if(state!=='prepared')return Promise.reject(Error('already submitted'))
  state='submitting';if(unknown)return Promise.reject(Error('lost response'))
  drive=args.payload.fid_list.map((id:string)=>({...share.find(row=>row.fid===id),fid:'f'+id.slice(1),pdir_fid:parent,share_fid_token:undefined}))
  taskTargets=drive.map(row=>row.fid)
  state=sync?'submitted_sync':'polling'
  return Promise.resolve({code:0,data:sync?{task_sync:true,save_as:{save_as_top_fids:taskTargets}}:{task_id:'persisted-task'}})
 }
 return Promise.reject(Error('unexpected operation'))
}
async function prepare(ids=['a1111111111111111111111111111111']){
 await agentShareImport({op:'inspect',ref:'lease',shareId:'abc',password:'PRIVATE-CODE',parent:'cdaf0000000000000000000000000001'})
 return agentShareImport({op:'prepare',ref:'lease',parent:'cdaf0000000000000000000000000001',selectedIds:ids})
}
function writes(){return requests.filter(row=>row.path==='share/sharepage/save')}
beforeEach(()=>{share=[{...first},{...second}];drive=[];requests=[];state='prepared';sync=false;unknown=false;taskTargets=undefined;installAgentShareImport(port)})
describe('Agent private Quark import',()=>{
 test('inspection failures identify a safe stage without exposing provider secrets',async()=>{
  installAgentShareImport(async()=>{throw Error('PRIVATE-STOKEN PRIVATE-CODE')})
  await expect(agentShareImport({op:'inspect',ref:'lease',shareId:'abc',parent})).rejects.toThrow('分享访问失败（原生请求未成功）')
  installAgentShareImport(async(_method,args)=>args.path==='share/sharepage/token'?{code:0,data:{stoken:'PRIVATE-STOKEN'}}:{code:41011,message:'PRIVATE-CODE'})
  try{await agentShareImport({op:'inspect',ref:'lease2',shareId:'abc',parent});throw Error('expected failure')}catch(e){
   expect(String(e)).toContain('分享目录失败（提供商代码 41011）')
   expect(String(e)).not.toMatch(/PRIVATE/)
  }
 })
 test('target rejects numeric mocks, source UUID, share ID, non-hex and root; share ID remains separate',async()=>{
  for(const parent of ['99','c55caa1b-82ca-4cc9-9fc5-8a2f2f73a001','ShareQA7a','g1111111111111111111111111111111','0'])
   await expect(agentShareImport({op:'inspect',ref:'lease',shareId:'ShareQA7a',parent})).rejects.toThrow()
  expect(requests).toHaveLength(0)
  const result=await agentShareImport({op:'inspect',ref:'lease',shareId:'ShareQA7a',parent:'cdaf0000000000000000000000000001'})
  expect(result.items).toHaveLength(2)
  expect(requests.find(row=>row.path==='share/sharepage/detail').params.pdir_fid).toBe('0')
  expect(requests.find(row=>row.path==='share/sharepage/token').payload.pwd_id).toBe('ShareQA7a')
 })

 test('inspection returns public manifest without token/code and never writes',async()=>{
  const result=await agentShareImport({op:'inspect',ref:'lease',shareId:'abc',password:'PRIVATE-CODE',parent:'cdaf0000000000000000000000000001'})
  expect(result.items.map((row:any)=>row.id)).toEqual(['a1111111111111111111111111111111','b2222222222222222222222222222222'])
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|share_fid_token|stoken|password/)
  expect(writes()).toHaveLength(0)
 })
 test('strict selected subset reaches only chosen destination and verifies new file id',async()=>{
  const prepared=await prepare(['b2222222222222222222222222222222']);expect(writes()).toHaveLength(0)
  const result=await agentShareImport({op:'execute',ref:'lease',parent:'cdaf0000000000000000000000000001',targetName:'QA',manifest:prepared.items,baseline:prepared.baseline})
  expect(writes()).toHaveLength(1);expect(writes()[0].payload.fid_list).toEqual(['b2222222222222222222222222222222']);expect(writes()[0].payload.to_pdir_fid).toBe('cdaf0000000000000000000000000001')
  expect(result.landed).toEqual([{id:'f2222222222222222222222222222222',parentId:'cdaf0000000000000000000000000001',name:'second.srt',isDir:false,size:7}])
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|stoken|share_fid_token/)
 })
 test('removed item after inspection refuses proposal',async()=>{
  await agentShareImport({op:'inspect',ref:'lease',shareId:'abc',parent:'cdaf0000000000000000000000000001'});share=[]
  await expect(agentShareImport({op:'prepare',ref:'lease',parent:'cdaf0000000000000000000000000001',selectedIds:['a1111111111111111111111111111111']})).rejects.toThrow();expect(writes()).toHaveLength(0)
 })
 test('unknown items and directory selection never submit',async()=>{
  await expect(prepare(['e4444444444444444444444444444444'])).rejects.toThrow();share=[{fid:'c3333333333333333333333333333333',file_name:'folder',pdir_fid:'0',dir:true,size:0}]
  await expect(prepare(['c3333333333333333333333333333333'])).rejects.toThrow();expect(writes()).toHaveLength(0)
 })
 test('same-name collision and renamed destination stop before save',async()=>{
  const prepared=await prepare();drive=[file('e5555555555555555555555555555555','first.mkv',7,parent)]
  await expect(agentShareImport({op:'execute',ref:'lease',parent:'cdaf0000000000000000000000000001',targetName:'QA',manifest:prepared.items,baseline:[]})).rejects.toThrow('同名')
  drive=[]
  await expect(agentShareImport({op:'execute',ref:'lease',parent:'cdaf0000000000000000000000000001',targetName:'Renamed',manifest:prepared.items,baseline:[]})).rejects.toThrow('名称');expect(writes()).toHaveLength(0)
 })
 test('process restart restores task polling without session or resubmission',async()=>{
  const prepared=await prepare();drive=[{...first,fid:'f1111111111111111111111111111111',pdir_fid:parent}];taskTargets=['f1111111111111111111111111111111'];installAgentShareImport(port);requests=[]
  const result=await agentShareImport({op:'verify',ref:'lease',parent:'cdaf0000000000000000000000000001',task:'persisted-task',manifest:prepared.items,baseline:[]})
  expect(result.landed[0].id).toBe('f1111111111111111111111111111111');expect(writes()).toHaveLength(0);expect(requests.some(row=>row.path==='task')).toBe(true)
 })
 test('unknown submission stays unresolved and does not resubmit after restart',async()=>{
  const prepared=await prepare();unknown=true
  await expect(agentShareImport({op:'execute',ref:'lease',parent:'cdaf0000000000000000000000000001',targetName:'QA',manifest:prepared.items,baseline:[]})).rejects.toThrow()
  expect(writes()).toHaveLength(1);installAgentShareImport(port);requests=[]
  await expect(agentShareImport({op:'verify',ref:'lease',parent:'cdaf0000000000000000000000000001',submitted:true,manifest:prepared.items,baseline:[]})).rejects.toThrow('关联');expect(writes()).toHaveLength(0)
 })
 test('task-bound X is verified instead of concurrent identical Y',async()=>{
  const prepared=await prepare();sync=true
  const result=await agentShareImport({op:'execute',ref:'lease',parent,targetName:'QA',manifest:prepared.items,baseline:[]});expect(result.landed).toHaveLength(1)
  drive.push({...first,fid:'d9999999999999999999999999999999',pdir_fid:parent})
  const verified=await agentShareImport({op:'verify',ref:'lease',parent,task:'persisted-task',manifest:prepared.items,baseline:[]})
  expect(verified.landed[0].id).toBe('f1111111111111111111111111111111')
 })
 test('status2 without supported complete association never accepts unrelated matching Y',async()=>{
  const prepared=await prepare();drive=[{...first,fid:'d9999999999999999999999999999999',pdir_fid:parent}]
  taskTargets=undefined
  await expect(agentShareImport({op:'verify',ref:'lease',parent,task:'persisted-task',manifest:prepared.items,baseline:[]})).rejects.toThrow('关联')
  expect(writes()).toHaveLength(0)
 })
 test('actual task X renamed on collision cannot be replaced with matching unrelated Y',async()=>{
  const prepared=await prepare();taskTargets=['f1111111111111111111111111111111']
  drive=[{...first,fid:'f1111111111111111111111111111111',file_name:'first(1).mkv',pdir_fid:parent},{...first,fid:'d9999999999999999999999999999999',pdir_fid:parent}]
  await expect(agentShareImport({op:'verify',ref:'lease',parent,task:'persisted-task',manifest:prepared.items,baseline:[]})).rejects.toThrow('尚未完整落地')
  expect(writes()).toHaveLength(0)
 })
 test('real response PID mismatch is rejected for inspect, prepare and verify',async()=>{
  const other='eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
  share=[{...first,pdir_fid:other}]
  const root=await agentShareImport({op:'inspect',ref:'physical-root',shareId:'abc',parent})
  expect(root.items[0].parentId).toBe('0')
  share=[{...first,pdir_fid:'dddddddddddddddddddddddddddddddd'}]
  await expect(agentShareImport({op:'prepare',ref:'physical-root',parent,selectedIds:[first.fid]})).rejects.toThrow('父目录已变化')
  share=[{...first},{...second,pdir_fid:other}]
  await expect(agentShareImport({op:'inspect',ref:'lease',shareId:'abc',parent})).rejects.toThrow('父目录已变化')
  installAgentShareImport(port)
  share=[{...first}];await agentShareImport({op:'inspect',ref:'lease',shareId:'abc',parent})
  share=[{...first,pdir_fid:other}]
  await expect(agentShareImport({op:'prepare',ref:'lease',parent,selectedIds:[first.fid]})).rejects.toThrow('父目录已变化')
  installAgentShareImport(port)
  share=[{...first}];const prepared=await prepare();taskTargets=['f1111111111111111111111111111111'];drive=[{...first,fid:taskTargets[0],pdir_fid:other}]
  await expect(agentShareImport({op:'verify',ref:'lease',parent,task:'persisted-task',manifest:prepared.items,baseline:[]})).rejects.toThrow('其他父目录')
  expect(writes()).toHaveLength(0)
 })
 test('incomplete pagination cannot produce a public manifest',async()=>{
  installAgentShareImport(async(method,args)=>args.path==='share/sharepage/detail'?{code:0,data:{list:[]},metadata:{_total:2}}:port(method,args))
  await expect(agentShareImport({op:'inspect',ref:'lease',shareId:'abc',parent:'cdaf0000000000000000000000000001'})).rejects.toThrow();expect(writes()).toHaveLength(0)
 })
})
