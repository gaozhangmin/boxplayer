import {isEligibleSubtitleFilename,managedAssrtRequest,managedAssrtResponse,verifiedManagedAssrtSearch,type ManagedAssrtPreflightStats} from './managedAssrt'
import {assrtDiagnostic,subtitleDiagnostic,observeSubtitlePoll,type SubtitlePollProbe} from './subtitleDiagnostic'
import {AsyncLocalStorage} from 'node:async_hooks'
import type {BoxPlayerDriveTarget,BoxPlayerRuntimeConfig} from './boxplayer'
import {bindBoxPlayerRuntime,type DriveScopeTarget} from './runtimeBindings'
import type {StorageExecutor} from './upstream/ports'

type NativeCall=(method:string,args:Record<string,unknown>)=>Promise<any>
export interface TargetLease {target:DriveScopeTarget;identity:string;subtitleProbe?:SubtitlePollProbe}
const scope=new AsyncLocalStorage<TargetLease>()
/** Private, duplex stdio ports. Never installed in a WebView or exposed as a
 * renderer-supplied URL/credential configuration. Every provider call is
 * authorized afresh by Rust against the target's native account identity. */
export function installNativeRuntime(call:NativeCall,makeStorage:(target:BoxPlayerDriveTarget)=>StorageExecutor){
 const originalFetch=globalThis.fetch
 const verifiedAssrtDetails=new Map<number,{body:unknown;expiresAt:number}>()
 globalThis.fetch=Object.assign(async(input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
  const rawUrl=String(input instanceof Request?input.url:input)
  const managed=managedAssrtRequest(rawUrl)
  if(managed){
   const request=new Request(input,init)
   if(request.method!=='GET')throw new Error('内置字幕服务仅支持只读请求')
   if(request.signal.aborted)throw new DOMException('Cancelled','AbortError')
   const reportAssrt=(payload:Parameters<typeof assrtDiagnostic>[0])=>{void call('subtitleAssrtDiagnostic',assrtDiagnostic(payload)).catch(()=>undefined)}
   if(managed.kind==='detail'){
    const id=Number(new URL(managed.url).searchParams.get('id'))
    const cached=Number.isSafeInteger(id)?verifiedAssrtDetails.get(id):undefined
    if(cached){
     verifiedAssrtDetails.delete(id)
     if(cached.expiresAt>Date.now()){
      const body=cached.body as {sub:{subs:Array<{filelist:Array<{f:string}>}>}}
      const files=body.sub.subs[0]?.filelist??[]
      const eligibleCount=files.filter(file=>isEligibleSubtitleFilename(file.f)).length
      reportAssrt({kind:'detail',status:eligibleCount>0?'ok':'empty',httpStatus:200,totalCount:files.length,eligibleCount,checkedCount:1,failureCount:0})
      return new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json'}})
     }
    }
   }
   const fetchResource=()=>call('resourceHttp',{url:managed.url,method:'GET',headers:{}})
   let result=await fetchResource()
   if(managed.kind==='detail'&&result.status===429){
    const rawRetry=result.headers?.['retry-after']??result.headers?.['Retry-After']
    const parsed=rawRetry!==undefined&&/^\d+$/.test(String(rawRetry).trim())?Number(String(rawRetry).trim()):NaN
    const delayMs=Number.isFinite(parsed)?Math.min(Math.max(parsed*1000,10),2500):1000
    await new Promise<void>((resolve,reject)=>{if(request.signal.aborted)return reject(new DOMException('Cancelled','AbortError'));const timer=setTimeout(()=>{request.signal.removeEventListener('abort',onAbort);resolve()},delayMs);const onAbort=()=>{clearTimeout(timer);reject(new DOMException('Cancelled','AbortError'))};request.signal.addEventListener('abort',onAbort,{once:true})})
    result=await fetchResource()
   }
   if(result.status<200||result.status>=300){reportAssrt({kind:managed.kind,status:'http_error',httpStatus:result.status,failureCount:1});return new Response(null,{status:result.status})}
   if(managed.kind==='search'){
    let stats:ManagedAssrtPreflightStats={totalCount:0,checkedCount:0,eligibleCount:0,failureCount:0}
    try{
     const body=await verifiedManagedAssrtSearch(JSON.parse(result.body),async id=>{if(request.signal.aborted)throw new DOMException('Cancelled','AbortError');const response=await call('resourceHttp',{url:'https://api.boxplayer.cc/api/subtitles/assrt/detail?id='+id,method:'GET',headers:{}});if(response.status<200||response.status>=300)throw Error('字幕候选详情请求失败');return JSON.parse(response.body)},s=>{stats=s},async url=>{if(request.signal.aborted)throw new DOMException('Cancelled','AbortError');const probe=await call('probeAssrtSubtitleUrl',{url});return Boolean(probe?.alive)},(id,detailBody)=>{verifiedAssrtDetails.set(id,{body:detailBody,expiresAt:Date.now()+90_000})})
     if(request.signal.aborted)throw new DOMException('Cancelled','AbortError')
     reportAssrt({kind:'search',status:stats.eligibleCount>0?'ok':'empty',httpStatus:result.status,...stats})
     return new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json'}})
    }catch(error){
     reportAssrt({kind:'search',status:'thrown',httpStatus:result.status,...stats,failureCount:Math.max(stats.failureCount,1)})
     throw error
    }
   }
   try{
    const body=managedAssrtResponse('detail',JSON.parse(result.body)) as {sub:{subs:Array<{filelist:Array<{f:string}>}>}}
    if(request.signal.aborted)throw new DOMException('Cancelled','AbortError')
    const files=body.sub.subs[0]?.filelist??[]
    const eligibleCount=files.filter(file=>isEligibleSubtitleFilename(file.f)).length
    reportAssrt({kind:'detail',status:eligibleCount>0?'ok':'empty',httpStatus:result.status,totalCount:files.length,eligibleCount,checkedCount:1,failureCount:0})
    return new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json'}})
   }catch(error){
    reportAssrt({kind:'detail',status:'thrown',httpStatus:result.status,failureCount:1})
    throw error
   }
  }
  const lease=scope.getStore()
  if(!lease){
   const url=String(input instanceof Request?input.url:input)
   if(new URL(url).hostname!=='boxplayer-ai.local')return originalFetch(input,init)
   const request=new Request(input,init);const headers:Record<string,string>={};request.headers.forEach((value,key)=>{headers[key]=value});const result=await call('modelHttp',{url:request.url,method:request.method,headers,body:request.body?await request.text():null})
   return new Response(result.body,{status:result.status,headers:result.headers})
  }
  const request=new Request(input,init)
  if(request.signal.aborted)throw new DOMException('Cancelled','AbortError')
  const headers:Record<string,string>={};request.headers.forEach((value,key)=>{headers[key]=value})
  const body=request.body?await request.text():null
  const result=await call('storageHttp',{target:lease.target,identity:lease.identity,url:request.url,method:request.method,headers,body})
  if(lease.subtitleProbe)observeSubtitlePoll(lease.subtitleProbe,request.url,body,result)
  return new Response(result.body,{status:result.status,headers:result.headers})
 },{preconnect:originalFetch.preconnect}) as typeof fetch
 const runWithLease=async <T>(leasePromise:Promise<TargetLease>,fn:()=>Promise<T>):Promise<T>=>{
  const current=await leasePromise
  await call('checkTarget',current as unknown as Record<string,unknown>)
  return scope.run(current,async()=>{const result=await fn();await call('checkTarget',current as unknown as Record<string,unknown>);return result})
 }
 bindBoxPlayerRuntime({
  requestConfig:()=>call('runtimeConfig',{}) as Promise<BoxPlayerRuntimeConfig|null>,
  validateTarget:target=>call('checkTarget',{target}).then(()=>undefined),
  requestResource:async input=>{const result=await call('resourceHttp',input);return {ok:result.status>=200&&result.status<300,status:result.status,data:new URL(input.url).pathname==='/api/search/stream'?result.body:JSON.parse(result.body)}},
  runInDriveScope:(target,fn)=>runWithLease(call('targetIdentity',{target}).then(identity=>({target,identity})),fn),
  resolveStorage:target=>{
   let executor:StorageExecutor|undefined
   let lease:Promise<TargetLease>|undefined
   return new Proxy({} as StorageExecutor,{get(_object,key){
    // The native executors do not implement the upstream 115 cleanup reserve
    // or batch subtitle landing. A proxy function would falsely enable them.
    if(key==='then'||key==='apiCallCount'||key==='apiCallBudget'||key==='withCleanupBudget'||key==='transferSubtitleUrls')return undefined
    // Do not advertise subtitle landing on a provider without this capability.
    if(key==='transferSubtitleUrl'&&target.platform!=='guangya')return undefined
    return async(...args:unknown[])=>runWithLease(lease??=call('targetIdentity',{target}).then(identity=>({target,identity})),async()=>{
     executor??=makeStorage(target);const fn=executor[key as keyof StorageExecutor];if(typeof fn!=='function')throw new Error('网盘不支持此获取操作')
     const probe:SubtitlePollProbe|undefined=key==='transferSubtitleUrl'?{polls:0,taskStatus:null,fileSeen:false}:undefined
     const report=async(result:unknown,thrown=false)=>{if(!probe)return;const diagnostic=subtitleDiagnostic(args[0],result,thrown,probe);if(diagnostic)await call('subtitleDiagnostic',diagnostic).catch(()=>undefined)}
     const execute=async()=>{try{const result=await (fn as (...args:unknown[])=>unknown).apply(executor,args);await report(result);return result}catch(error){await report(error,true);throw error}}
     const current=scope.getStore()!;return probe?scope.run({...current,subtitleProbe:probe},execute):execute()
    })
   }})
  }
 })
 return ()=>{globalThis.fetch=originalFetch}
}
