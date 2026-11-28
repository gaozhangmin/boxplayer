import {expect,it} from 'bun:test'
import {installNativeRuntime} from '../nativeRuntime'
import {nativeStorage} from '../nativeStorage'
import {createStorageExecutor,unbindBoxPlayerRuntime,requestBoxPlayerRuntimeConfig} from '../runtimeBindings'
import {withStagingCleanup} from '../upstream/acquisition-v2/directory-lifecycle'
const target={id:'target',platform:'aliyun',userId:'native-id',driveId:'drive',folderId:'folder',accountIdentity:'fixture-identity',createdAt:1}
it('runs the original Ali listing through native identity and authorization ports without renderer or token files',async()=>{
 const calls:{method:string;args:any}[]=[]
 const restore=installNativeRuntime(async(method,args)=>{
  calls.push({method,args})
  if(method==='runtimeConfig')return {model:null,boxplayerApiBaseURL:'https://fixture.invalid'}
  if(method==='targetIdentity')return 'fixture-identity'
  if(method==='checkTarget')return null
  if(method==='storageHttp')return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({items:[{file_id:'child',name:'Series',type:'folder',size:0}],next_marker:''})}
  throw Error('Unexpected port')
 },nativeStorage)
 try{
  expect((await requestBoxPlayerRuntimeConfig())?.model).toBeNull()
  expect(await createStorageExecutor(target).listChildDirectories('folder')).toEqual([{id:'child',name:'Series'}])
  const http=calls.find(item=>item.method==='storageHttp')!
  expect(http.args.identity).toBe('fixture-identity');expect(http.args.target.userId).toBe('native-id')
  for(const item of calls.filter(item=>['targetIdentity','checkTarget','storageHttp'].includes(item.method))){
   expect(item.args.target).toMatchObject({userId:'native-id',platform:'aliyun',accountIdentity:'fixture-identity'})
   if(item.method!=='targetIdentity')expect(item.args.identity).toBe('fixture-identity')
  }
  expect(JSON.parse(http.args.body)).toMatchObject({parent_file_id:'folder',drive_id:'drive'})
  expect(calls.filter(item=>item.method==='checkTarget')).toHaveLength(2)
 }finally{restore();unbindBoxPlayerRuntime()}
})
it('rejects changed account identity before calling the provider',async()=>{
 let httpCalls=0
 const restore=installNativeRuntime(async(method)=>{if(method==='targetIdentity')return 'old';if(method==='checkTarget')throw Error('account replaced');if(method==='storageHttp')httpCalls++;return null},nativeStorage)
 try{await expect(createStorageExecutor(target).listChildDirectories('folder')).rejects.toThrow('account replaced');expect(httpCalls).toBe(0)}finally{restore();unbindBoxPlayerRuntime()}
})
it('advertises original Guangya subtitle landing only, keeping unsupported drives out of subtitle workflow',()=>{
 const restore=installNativeRuntime(async()=>null,nativeStorage)
 try{
  expect(typeof createStorageExecutor({...target,platform:'guangya'}).transferSubtitleUrl).toBe('function')
  for(const platform of ['aliyun','115','cloud123','pikpak','quark'])expect(createStorageExecutor({...target,platform}).transferSubtitleUrl).toBeUndefined()
 }finally{restore();unbindBoxPlayerRuntime()}
})
it('finishes Quark staging cleanup without advertising an unsupported cleanup-budget method',async()=>{
 const direct=nativeStorage({...target,platform:'quark'})
 let removed=0
 direct.removeDirectory=async()=>{removed++;return {removed:true}}
 direct.listChildDirectories=async()=>[]
 const restore=installNativeRuntime(async method=>method==='targetIdentity'?'fixture-identity':null,()=>direct)
 try{
  const executor=createStorageExecutor({...target,platform:'quark'})
  expect(await withStagingCleanup({executor,stagingDirectoryId:'staging',parentDirectoryId:'folder'},async()=> 'finished')).toBe('finished')
  expect(removed).toBe(1)
  expect(executor.withCleanupBudget).toBeUndefined()
  expect(executor.transferSubtitleUrls).toBeUndefined()
  expect(nativeStorage(target).withCleanupBudget).toBeUndefined()
 }finally{restore();unbindBoxPlayerRuntime()}
})
it('reports sanitized subtitle outcomes without allowing diagnostics failure to change execution',async()=>{
 const reports:Record<string,unknown>[]=[]
 const direct=nativeStorage({...target,platform:'guangya'})
 direct.transferSubtitleUrl=async input=>({id:'attempt',workflowRunId:input.workflowRunId,candidateId:'subtitle:private',status:'failed',providerMessage:'GUANGYA_API_FAILED: /private status=403 code=1004 msg=secret',materializedFileIds:[]})
 const restore=installNativeRuntime(async(method,args)=>{
  if(method==='targetIdentity')return 'fixture-identity'
  if(method==='subtitleDiagnostic'){reports.push(args);throw Error('log unavailable')}
  return null
 },()=>direct)
 try{
  const result=await createStorageExecutor({...target,platform:'guangya'}).transferSubtitleUrl!({workflowRunId:'e1b3d5b0-1892-46d7-92d7-af3b6740e595',directoryId:'folder',url:'https://secret.invalid',filename:'private.srt'})
  expect(result.status).toBe('failed')
  expect(reports).toHaveLength(1)
  expect(reports[0]).toMatchObject({status:'failed',httpStatus:403,providerCode:1004,reason:'provider_error'})
  expect(JSON.stringify(reports)).not.toContain('secret')
 }finally{restore();unbindBoxPlayerRuntime()}
})
