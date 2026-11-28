/** Agent-only Quark adapter. Tokens live only in this private process, never DTOs. */
import {createQuarkImportWriterCore} from '../../src/features/files/drive/quarkImportWriterCore'
type Call=(method:string,args:Record<string,unknown>)=>Promise<any>
export class ShareImportFailure extends Error {
 constructor(stage:string,reason:string){super(`分享转存：${stage}失败（${reason}）`);this.name='ShareImportFailure'}
}
export interface ShareItem {id:string;parentId:string;name:string;isDir:boolean;size:number}
interface Session {shareId:string;password:string;token:string;items:Map<string,ShareItem>;tokens:Map<string,string>;rootParent?:string}
let call:Call=async()=>{throw Error('分享原生端口未绑定')}
const sessions=new Map<string,Session>()
export function installAgentShareImport(port:Call){sessions.clear();call=port}
function fail():never{throw Error('分享数据不完整或已变化，请重新查看并审批')}
function fid(v:unknown):string{if(typeof v!=='string'||!(v==='0'||/^[a-fA-F0-9]{32}$/.test(v)))return fail();return v}
async function http(ref:string,path:string,payload?:unknown,params:Record<string,string|number>={}){
 const stage=({'share/sharepage/token':'分享访问','share/sharepage/detail':'分享目录','file/info':'目标身份','file/sort':'目标目录','task':'任务核验','share/sharepage/save':'转存提交'} as Record<string,string>)[path]||'原生请求'
 let raw:any
 try{raw=await call('agentSharePort',{ref,path,payload:payload??null,params})}catch{throw new ShareImportFailure(stage,'原生请求未成功')}
 if(!raw||raw.status==='error'||raw.code!==undefined&&raw.code!==0&&raw.code!==200||raw.status!=='success'&&raw.status!==200&&raw.code!==0&&raw.code!==200)throw new ShareImportFailure(stage,Number.isSafeInteger(raw?.code)?`提供商代码 ${raw.code}`:'响应格式无效')
 return raw
}
async function listing(ref:string,parent:string,share?:Session):Promise<ShareItem[]>{
 const rows:ShareItem[]=[],seen=new Set<string>()
 if(share)for(const [id,item]of share.items)if(item.parentId===parent){share.items.delete(id);share.tokens.delete(id)}
 for(let page=1;page<=100;page++){
  const raw=share?await http(ref,'share/sharepage/detail',undefined,{pwd_id:share.shareId,stoken:share.token,pdir_fid:parent,_page:page,_size:100,_fetch_total:1,_sort:'file_type:asc,updated_at:desc'}):await http(ref,'file/sort',undefined,{pdir_fid:parent,_page:page,_size:100,_fetch_total:1,_sort:'file_type:asc,updated_at:desc'})
  const list=raw.data?.list,total=raw.metadata?._total??raw.data?.metadata?._total??raw.data?.total
  if(!Array.isArray(list)||list.length>100||total!==undefined&&(!Number.isSafeInteger(total)||total<0))fail()
  for(const row of list){
   const id=fid(row.fid),isDir=row.dir===true||row.file_type===0,size=isDir&&row.size==null?0:Number(row.size)
   if(id==='0'||seen.has(id)||typeof row.file_name!=='string'||!row.file_name||!Number.isSafeInteger(size)||size<0)fail()
   const responseParent=fid(row.pdir_fid)
   // A share root is a virtual scope: Quark reports the owner's physical
   // parent, not the virtual "0" used to request it. Freeze that mapping for
   // this private share session and reject mixed/changed parents on refresh.
   if(share&&parent==='0'){
    if(share.rootParent===undefined)share.rootParent=responseParent
    if(responseParent!==share.rootParent)throw new ShareImportFailure('分享目录','分享根父目录已变化或不一致')
   }else if(responseParent!==parent)throw new ShareImportFailure(share?'分享目录':'目标目录','列表返回了其他父目录，已拒绝')
   seen.add(id);const item={id,parentId:parent,name:row.file_name,isDir,size};rows.push(item)
   if(share){share.items.set(id,item);if(typeof row.share_fid_token==='string'&&row.share_fid_token)share.tokens.set(id,row.share_fid_token)}
  }
  if(total!==undefined&&rows.length>total)fail()
  if(total!==undefined?rows.length===total:list.length<100)return rows
  if(!list.length)fail()
 }
 throw Error('分享或目标目录超过完整读取上限')
}
function same(a:ShareItem,b:ShareItem|undefined){return !!b&&a.id===b.id&&a.parentId===b.parentId&&a.name===b.name&&a.size===b.size&&a.isDir===b.isDir}
async function target(ref:string,parent:string){
 const raw=await http(ref,'file/info',undefined,{fid:parent}),item=Array.isArray(raw.data)?raw.data[0]:raw.data
 if(!item||fid(item.fid)!==parent||!(item.dir===true||item.file_type===0))fail()
 return {id:parent,name:String(item.file_name||parent)}
}
/** Only explicit provider target IDs establish task attribution. Never infer by
 * response order, filename, or a freshly created matching file. */
function taskTargetIds(data:any,expected:number):string[]{
 const raw=data?.save_as?.save_as_top_fids??data?.task_resp?.save_as?.save_as_top_fids
 for(const part of [data,data?.task_resp])if(part?.code!==undefined&&![0,200].includes(Number(part.code))||part?.status===3||Number(part?.status)>=400||Number(part?.status)<0)throw Error('夸克任务返回失败，保留待核验')
 if(!Array.isArray(raw)||raw.length!==expected)throw Error('任务未提供完整落地文件关联，保留待核验；不会重复提交')
 const ids=raw.map(fid);if(ids.includes('0')||new Set(ids).size!==ids.length)fail()
 return ids
}
async function poll(ref:string,task:string){
 for(let i=0;i<20;i++){
  const raw=await http(ref,'task',undefined,{task_id:task,retry_index:i}),data=raw.data
  if(!data||typeof data.status!=='number')fail()
  if(data.code!==undefined&&![0,200].includes(Number(data.code))||data.status>=400)throw Error('夸克转存任务失败，请核对任务和目标文件')
  if(data.status===2)return data
  if(data.status===3||data.status<0)throw Error('夸克转存任务失败，请核对任务和目标文件')
  await new Promise(resolve=>setTimeout(resolve,500))
 }
 throw Error('转存任务尚未完成，请使用核验恢复；不会重复提交')
}
export async function agentShareImport(args:any):Promise<any>{
 const ref=String(args.ref),parent=fid(args.parent)
 if(parent==='0')throw Error('分享转存目标必须是专用子目录，不能使用根目录')
 if(args.op==='inspect'){
  let session=sessions.get(ref)
  if(!session){
   const shareId=String(args.shareId);if(!/^[A-Za-z0-9]{1,128}$/.test(shareId))fail()
   session={shareId,password:String(args.password||''),token:'',items:new Map(),tokens:new Map()}
   if(sessions.size>=64)sessions.delete(sessions.keys().next().value!)
   sessions.set(ref,session)
  }
  const raw=await http(ref,'share/sharepage/token',{pwd_id:session.shareId,passcode:session.password,support_visit_limit_private_share:true})
  if(typeof raw.data?.stoken!=='string'||!raw.data.stoken)fail()
  session.token=raw.data.stoken;session.tokens.clear()
  let items:ShareItem[],destination:{id:string;name:string}
  try{items=await listing(ref,fid(args.folder||'0'),session)}catch(e){if(e instanceof ShareImportFailure)throw e;throw new ShareImportFailure('分享目录','文件元数据或父目录不完整')}
  try{destination=await target(ref,parent)}catch(e){if(e instanceof ShareImportFailure)throw e;throw new ShareImportFailure('目标身份','目录元数据不完整')}
  return {items,target:destination}
 }
 if(args.op==='prepare'){
  const session=sessions.get(ref);if(!session)throw Error('分享私有会话已失效，请重新打开分享')
  const ids=args.selectedIds;if(!Array.isArray(ids)||!ids.length||ids.length>100||new Set(ids).size!==ids.length)fail()
  const selected=ids.map((id:unknown)=>{const item=session.items.get(fid(id));if(!item||item.isDir)fail();return item})
  for(const folder of new Set(selected.map((item:ShareItem)=>item.parentId)))await listing(ref,folder,session)
  for(const item of selected)if(!same(item,session.items.get(item.id)!))fail()
  const baseline=await listing(ref,parent),destination=await target(ref,parent)
  if(new Set(selected.map((item:ShareItem)=>item.name)).size!==selected.length||selected.some((item:ShareItem)=>baseline.some(old=>old.name===item.name)))throw Error('目标存在同名项，已阻止覆盖或自动重命名')
  return {items:selected,baseline,target:destination}
 }
 if(args.op==='execute'||args.op==='verify'){
  const manifest:ShareItem[]=args.manifest,baseline:ShareItem[]=args.baseline
  if(!Array.isArray(manifest)||!manifest.length||!Array.isArray(baseline))fail()
  const landed=async(taskResult:any)=>{
   const associated=new Set(taskTargetIds(taskResult,manifest.length))
   const current=await listing(ref,parent),oldIds=new Set(baseline.map(item=>item.id))
   return manifest.map(item=>{const matches=current.filter(row=>associated.has(row.id)&&!oldIds.has(row.id)&&row.name===item.name&&!row.isDir&&row.size===item.size);if(matches.length!==1)throw Error('目标文件尚未完整落地或存在歧义，请核验恢复');return matches[0]})
  }
  if(args.task){const result=await poll(ref,String(args.task));return {landed:await landed(result)}}
  if(args.op==='verify'||args.submitted){if(!args.taskTargets)throw Error('缺少可信任务落地关联，保持待核验，禁止重发');return {landed:await landed({save_as:{save_as_top_fids:args.taskTargets}})}}
  const session=sessions.get(ref);if(!session)throw Error('分享会话已失效；未提交，须重新打开分享')
  for(const folder of new Set(manifest.map(item=>item.parentId)))await listing(ref,folder,session)
  for(const item of manifest)if(!same(item,session.items.get(item.id)!))fail()
  const destination=await target(ref,parent)
  if(destination.name!==args.targetName)throw Error('目标目录名称已变化，请重新审批')
  const before=await listing(ref,parent)
  if(manifest.some(item=>before.some(old=>old.name===item.name)))throw Error('目标出现同名文件，已阻止转存')
  let submitted=false,task='',taskResult:any
  const writer=createQuarkImportWriterCore({
   check(){},selection(id,token,ids){if(id!=='quark:'+session.shareId||token!==session.token||ids.length!==manifest.length||ids.some(id=>!manifest.some(item=>item.id===id)))fail()},
   target(_user,_drive,destination){if(destination!==parent)fail();return parent},
   scope:()=>({id:ref,beginSave(){submitted=false;task=''},receipt:()=>({submitted,task})}),
   async submit(_id,_token,_scope,destination,ids){
    const tokens=ids.map(id=>session.tokens.get(id));if(tokens.some(token=>!token))fail()
    submitted=true
    const raw=await http(ref,'share/sharepage/save',{pwd_id:session.shareId,stoken:session.token,fid_list:ids,fid_token_list:tokens,to_pdir_fid:destination,pdir_fid:'0',scene:'link',pdir_save_all:false,exclude_fids:[]})
    task=raw.data?.task_id||''
    if(task)taskResult=await poll(ref,task);else if(raw.data?.task_sync===true)taskResult=raw.data;else throw Error('转存缺少任务回执，必须核验恢复')
    return 'success'
   },poll:(_scope,id)=>poll(ref,id),
  })
  await writer.save('quark:'+session.shareId,session.token,'native','native',parent,manifest.map(item=>item.id))
  return {landed:await landed(taskResult)}
 }
 throw Error('不支持的分享操作')
}
