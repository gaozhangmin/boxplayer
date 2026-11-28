import {expect,it} from 'bun:test'
import {managedAssrtRequest,managedAssrtResponse,MANAGED_ASSRT_TOKEN,verifiedManagedAssrtSearch} from '../managedAssrt'
import {installNativeRuntime} from '../nativeRuntime'
import {nativeStorage} from '../nativeStorage'
import {unbindBoxPlayerRuntime} from '../runtimeBindings'
import {AssrtSubtitleProvider} from '../upstream/subtitle-provider'
it('routes only the opt-in marker and never a private token to the built-in service',()=>{
 expect(managedAssrtRequest('https://api.assrt.net/v1/sub/search?token=private&q=Matrix')).toBeNull()
 expect(managedAssrtRequest('https://evil.invalid/v1/sub/search?token='+MANAGED_ASSRT_TOKEN+'&q=Matrix')).toBeNull()
 expect(managedAssrtRequest('https://api.assrt.net/v1/sub/search?token='+MANAGED_ASSRT_TOKEN+'&q=The%20Matrix')?.url).toBe('https://api.boxplayer.cc/api/subtitles/assrt/search?query=The%20Matrix')
 expect(()=>managedAssrtRequest('https://api.assrt.net/v1/sub/detail?token='+MANAGED_ASSRT_TOKEN+'&id=0')).toThrow()
 expect(()=>managedAssrtResponse('search',{})).toThrow()
 expect(()=>managedAssrtResponse('detail',{data:[{name:'x.srt',url:'file:///private'}]})).toThrow()
})
it('feeds the retained subtitle provider through private native RPC without exporting any token',async()=>{
 const calls:any[]=[]
 const restore=installNativeRuntime(async(method,args)=>{
  calls.push({method,args})
  if(method==='subtitleAssrtDiagnostic')return null
  if(method==='probeAssrtSubtitleUrl')return {alive:true,httpStatus:200}
  if(method!=='resourceHttp')throw Error('unexpected drive or model access')
  return {status:200,headers:{},body:JSON.stringify({data:String(args.url).includes('/search?')?[{id:42,name:'The Matrix',videoName:'Matrix.1999',language:'英 简 双语',score:5}]:[{name:'Matrix.1999.srt',url:'https://fixture.invalid/Matrix.1999.srt'}]})}
 },nativeStorage)
 try{
  const provider=new AssrtSubtitleProvider({token:MANAGED_ASSRT_TOKEN})
  expect((await provider.search('The Matrix'))[0]?.id).toBe(42)
  expect(await provider.detail(42)).toEqual([{filename:'Matrix.1999.srt',url:'https://fixture.invalid/Matrix.1999.srt'}])
  const resourceCalls=calls.filter(c=>c.method==='resourceHttp')
  const diagCalls=calls.filter(c=>c.method==='subtitleAssrtDiagnostic')
  // 1 search + 1 preflight detail (consumed once by immediate detail(42) without hitting rate limit)
  expect(resourceCalls).toHaveLength(2)
  expect(resourceCalls.every(c=>c.args.method==='GET'&&!JSON.stringify(c).includes('token='))).toBe(true)
  expect(diagCalls).toHaveLength(2)
  expect(diagCalls.map(c=>c.args)).toEqual([
   {kind:'search',status:'ok',httpStatus:200,totalCount:1,eligibleCount:1,checkedCount:1,failureCount:0},
   {kind:'detail',status:'ok',httpStatus:200,totalCount:1,eligibleCount:1,checkedCount:1,failureCount:0},
  ])
  expect(JSON.stringify(diagCalls)).not.toMatch(/fixture\.invalid|Matrix/)
 }finally{restore();unbindBoxPlayerRuntime()}
})

it('stops preflight detail checks once three eligible candidates are verified to preserve rate-limit headroom',async()=>{
 const rows=Array.from({length:12},(_,i)=>({id:i+1,name:`Candidate ${i+1}`,language:'简'}))
 let calls=0
 const result:any=await verifiedManagedAssrtSearch({data:rows},async()=>{calls++;return {data:[{name:'sub.srt',url:'https://fixture.invalid/sub.srt'}]}})
 expect(result.sub.subs.length).toBeGreaterThanOrEqual(3)
 expect(calls).toBeLessThanOrEqual(5)
})

it('retries once on transient 429 detail responses and reports sanitized assrt diagnostics',async()=>{
 const diags:any[]=[]
 let attempts=0
 const restore=installNativeRuntime(async(method,args)=>{
  if(method==='subtitleAssrtDiagnostic'){diags.push(args);return null}
  if(method!=='resourceHttp')throw Error('unexpected')
  attempts++
  if(attempts===1)return {status:429,headers:{'retry-after':'0'},body:''}
  if(attempts===2)return {status:200,headers:{},body:JSON.stringify({data:[{name:'Retry.srt',url:'https://fixture.invalid/Retry.srt'}]})}
  return {status:403,headers:{},body:''}
 },nativeStorage)
 try{
  const provider=new AssrtSubtitleProvider({token:MANAGED_ASSRT_TOKEN})
  expect(await provider.detail(42)).toEqual([{filename:'Retry.srt',url:'https://fixture.invalid/Retry.srt'}])
  expect(await provider.detail(99)).toEqual([])
  expect(diags).toEqual([
   {kind:'detail',status:'ok',httpStatus:200,totalCount:1,eligibleCount:1,checkedCount:1,failureCount:0},
   {kind:'detail',status:'http_error',httpStatus:403,totalCount:0,eligibleCount:0,checkedCount:0,failureCount:1},
  ])
  expect(JSON.stringify(diags)).not.toMatch(/Retry\.srt|fixture\.invalid|MANAGED/)
 }finally{restore();unbindBoxPlayerRuntime()}
})

it('excludes empty and zip-only packages and keeps a verified subtitle candidate',async()=>{
 const search={data:[1,2,3].map(id=>({id,name:'Fixture',language:'简',videoName:''}))}
 const result:any=await verifiedManagedAssrtSearch(search,async id=>({data:id===1?[]:id===2?[{name:'pack.zip',url:'https://fixture.invalid/pack.zip'}]:[{name:'._x.ass',url:'https://fixture.invalid/meta'},{name:'x.ass',url:'https://fixture.invalid/sub'}]}))
 expect(result.sub.subs.map((row:any)=>row.id)).toEqual([3])
})
it('excludes candidates whose subtitle download URL fails liveness probe',async()=>{
 const search={data:[10,20].map(id=>({id,name:`Sub ${id}`,language:'简',videoName:''}))}
 const result:any=await verifiedManagedAssrtSearch(
  search,
  async id=>({data:[{name:`sub-${id}.srt`,url:`http://file0.assrt.net/onthefly/${id}/-/1/sub.srt`}]}),
  undefined,
  async url=>url.includes('/20/'),
 )
 expect(result.sub.subs.map((row:any)=>row.id)).toEqual([20])
})
it('does not turn failed or bounded detail verification into no subtitles',async()=>{
 const row=(id:number)=>({id,name:'Fixture',language:'简'})
 await expect(verifiedManagedAssrtSearch({data:[row(1)]},async()=>{throw Error('network')})).rejects.toThrow('尚未核验')
 let calls=0
 await expect(verifiedManagedAssrtSearch({data:Array.from({length:13},(_,i)=>row(i+1))},async()=>{calls++;return {data:[]}})).rejects.toThrow('尚未核验')
 expect(calls).toBe(6)
 expect((await verifiedManagedAssrtSearch({data:[row(1)]},async()=>({data:[]})) as any).sub.subs).toEqual([])
})
