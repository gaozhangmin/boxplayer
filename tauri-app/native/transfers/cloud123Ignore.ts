import type {IUploadingUI} from './ports'

function cloud123NumericId(value:unknown):number|undefined{
 if(typeof value==='number')return Number.isSafeInteger(value)&&value>=0?value:undefined
 if(typeof value!=='string'||!/^(0|[1-9]\d*)$/.test(value))return undefined
 const n=Number(value);return Number.isSafeInteger(n)?n:undefined
}

/** Resolve ignore conflicts only from a complete, account-bound live listing. */
export async function reuseCloud123IgnoredChild(file:IUploadingUI,request:(query:string)=>Promise<any>):Promise<boolean>{
 if(file.check_name_mode!=='ignore')return false
 const parent=file.parent_file_id||'0'
 if(!/^\d+$/.test(parent)||!Number.isSafeInteger(Number(parent)))throw Error('123 增量上传父目录无效')
 const ids=new Set<number>(),cursors=new Set<number>();let cursor:number|undefined,match:any
 for(let page=0;page<100;page++){
  const q=new URLSearchParams({parentFileId:parent,limit:'100',trashed:'0'});if(cursor!==undefined)q.set('lastFileId',String(cursor))
  const raw=await request(q.toString()),rows=raw?.data?.fileList,last=raw?.data?.lastFileId
  if(raw?.code!==0||!Array.isArray(rows)||rows.length>100||!Number.isSafeInteger(last)||last< -1||last>=0&&(!rows.length||cursors.has(last)))throw Error('C123_PAGE')
  for(const row of rows){
   const id=cloud123NumericId(row?.fileId)
   if(id===undefined||id===0)throw Error('C123_FILE_ID_INVALID')
   if(ids.has(id))throw Error('C123_FILE_ID_DUPLICATE')
   if(cloud123NumericId(row.parentFileId)!==Number(parent))throw Error('C123_PARENT')
   if(![0,1].includes(row.type)||typeof row.filename!=='string')throw Error('C123_ENTRY')
   if(![0,1].includes(row.trashed))throw Error('C123_TRASH')
   ids.add(id)
   if(row.trashed===0&&row.filename===file.File.name){if(match)throw Error('123 同名目标存在歧义');match=row}
  }
  if(last===-1){
   if(!match)return false
   const directory=match.type===1
   if(directory!==file.File.isDir||!directory&&(!Number.isSafeInteger(match.size)||match.size<0||match.size!==file.File.size))throw Error('123 同名目标类型或大小不同，已停止增量上传')
   file.File.uploaded_file_id=String(match.fileId);file.File.uploaded_is_rapid=false;file.Info.uploadState='success';return true
  }
  cursors.add(last);cursor=last
 }
 throw Error('123 增量上传目录超过完整读取上限')
}
