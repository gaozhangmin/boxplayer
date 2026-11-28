import type {IUploadingUI} from './ports'
type Request=(endpoint:string)=>Promise<any>
/** Reuse only an exact, freshly listed child for ignore; never create a second
 * same-name folder or treat an incomplete/failed listing as absence. */
export async function reuseQuarkIgnoredChild(file:IUploadingUI,request:Request):Promise<boolean>{
 if(file.check_name_mode!=='ignore')return false
 const parent=file.parent_file_id==='quark_root'||!file.parent_file_id?'0':file.parent_file_id
 const seen=new Set<string>();let match:any
 for(let page=1;page<=100;page++){
  const query=new URLSearchParams({pdir_fid:parent,_page:String(page),_size:'100',_fetch_total:'1',_sort:'file_type:asc,updated_at:desc'})
  const raw=await request('/file/sort?'+query)
  if(!raw||raw.__error||![0,200].includes(raw.code))throw Error('夸克增量上传目录读取失败')
  const rows=raw.data?.list,total=raw.metadata?._total??raw.data?.metadata?._total??raw.data?.total
  if(!Array.isArray(rows)||rows.length>100||total!==undefined&&(!Number.isSafeInteger(total)||total<0))throw Error('夸克增量上传目录响应不完整')
  for(const row of rows){
   if(typeof row.fid!=='string'||!/^[a-f\d]{32}$/i.test(row.fid)||seen.has(row.fid)||row.pdir_fid!==parent)throw Error('夸克增量上传目录身份不一致')
   seen.add(row.fid)
   if(row.file_name===file.File.name){if(match)throw Error('夸克同名目标存在歧义');match=row}
  }
  if(total!==undefined&&seen.size>total)throw Error('夸克增量上传分页不一致')
  if(total!==undefined?seen.size===total:rows.length<100){
   if(!match)return false
   const directory=match.dir===true||match.file_type===0
   const size=Number(match.size),knownSize=typeof match.size==='number'||typeof match.size==='string'&&/^\d+$/.test(match.size)
   if(directory!==file.File.isDir||!directory&&(!knownSize||!Number.isSafeInteger(size)||size<0||size!==file.File.size))throw Error('夸克同名目标类型或大小不同，已停止增量上传')
   file.File.uploaded_file_id=match.fid;file.File.uploaded_is_rapid=false;file.Info.uploadState='success'
   return true
  }
  if(!rows.length)throw Error('夸克增量上传分页未完成')
 }
 throw Error('夸克增量上传目录超过完整读取上限')
}
