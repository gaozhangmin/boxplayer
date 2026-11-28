/** Native-only ports for copied Electron upload protocols. Never imported by a WebView. */
import {EventEmitter} from 'node:events'
import crypto from 'node:crypto'
import path from 'node:path'
import type {IUploadingUI} from './upstream/utils/dbupload'
export type {IUploadingUI,IStateUploadInfo,IStateUploadTaskFile} from './upstream/utils/dbupload'
export type {Stats,Dirent} from 'node:fs'
export type FileReadResult<T>={bytesRead:number;buffer:T}
export type FileHandle={read(buffer:Buffer,offset:number,length:number,position:number|null):Promise<FileReadResult<Buffer>>;close():Promise<void>}
export type DriveProvider=string
export let current:IUploadingUI
export let provider=''
export let BAIDU_PCS_APP_ID=''
export function bind(file:IUploadingUI,kind:string,appId=''){current=file;provider=kind;BAIDU_PCS_APP_ID=appId}
let rpcId=0
const pending=new Map<number,{resolve:(value:any)=>void;reject:(error:Error)=>void}>()
export function rpc(method:string,args:Record<string,unknown>={}):Promise<any>{if(!current?.IsRunning&&method!=='checkpoint')return Promise.reject(new Error('已暂停'));const id=++rpcId;return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});process.stdout.write(JSON.stringify({type:'request',id,method,args})+'\n')})}
export function receive(value:any){const request=pending.get(value.id);if(!request)return;pending.delete(value.id);if(value.error)request.reject(new Error(String(value.error)));else request.resolve(value.result)}
export async function checkpoint(){return rpc('checkpoint',{info:current.Info,file:current.File})}
export async function OpenFileHandle(_name:string):Promise<{handle:FileHandle;error:string}>{
 try{await rpc('stat');return{error:'',handle:{async read(buffer,offset,length,position){const data=await rpc('read',{offset:position??0,length});const bytes=Buffer.from(data.base64,'base64');bytes.copy(buffer,offset);return{bytesRead:bytes.length,buffer}},async close(){}}}}catch(error){return{handle:undefined as any,error:error instanceof Error?error.message:'打开文件失败'}}
}
export const fspromises={async lstat(_name:string){const data=await rpc('stat');return{size:data.size,mtime:new Date(data.mtime),isDirectory:()=>false,isFile:()=>true}}}
export const Sleep=(milliseconds:number)=>new Promise<void>(resolve=>setTimeout(resolve,milliseconds))
export const humanSize=(value:number)=>String(value)
export const DebugLog={mSaveDanger(..._args:any[]){},mSaveWarning(..._args:any[]){},mSaveLog(..._args:any[]){}}
export const message={error(..._args:any[]){},warning(..._args:any[]){},success(..._args:any[]){}}
export const RuningList=new Map<number,unknown>()
export const CheckWindowsBreakPath=(value:string)=>value
export const FileSystemErrorMessage=(_code:string,message:string)=>message
export class Howl{constructor(_options:any){}play(){}playing(){return false}}
export class FlowEnc{encryptBuff(_value:Buffer):never{throw Error('不支持加密上传')}}
export const getFlowEnc=(_id:string,_size:number,kind:string)=>{if(kind)throw Error('不支持加密上传');return null}
export const EncodeEncName=(_id:string,name:string)=>name
export const useSettingStore=()=>({downFinishAudio:false,downUploadBreakFile:false,downUploadLimit:0,downUploadIngore:[]})
export const DBUpload={saveUploadInfo:async(_info:any)=>checkpoint()}
export const DBCache={getFileHash:async()=>'',saveFileHash:async()=>{}}
export const AliUploadHashPool={GetFilePreHash:async(_path:string)=>(await rpc('hash',{algorithm:'sha1',prefix:1024})).hex.toUpperCase(),GetFileHashProofWorker:async(_prehash:string,_token:string,_file:any)=>rpc('aliProof')}
export const UserDAL={GetUserTokenFromDB:async(_id:string)=>rpc('credential'),GetUserToken:(_id:string)=>({tokenfrom:provider})}
export const getBaiduToken=UserDAL.GetUserTokenFromDB,getCloud123Token=UserDAL.GetUserTokenFromDB,getDrive115Token=UserDAL.GetUserTokenFromDB,getDropboxToken=UserDAL.GetUserTokenFromDB,getOneDriveToken=UserDAL.GetUserTokenFromDB,getGoogleToken=UserDAL.GetUserTokenFromDB,getBoxToken=UserDAL.GetUserTokenFromDB
export const resolveDriveProvider=(_user:string,_drive:string,_token:string)=>({isValid:true,provider:provider==='123'?'cloud123':provider})
export const creatDirAndReadChildren=async(_file:any)=>(await import('./folders')).createFolder()
export const AliFileCmd={ApiCreatNewForder:async(..._args:any[])=>{throw Error('文件夹须先通过原生队列展开')}}
export async function nativeFetch(input:string|URL|Request,init:RequestInit={}):Promise<Response>{
 const request=new Request(input,init);if(request.signal.aborted)throw Error('已暂停');
 // Native checkpoints contain session state, encrypted before acknowledgement.
 await checkpoint()
 let bytes:Buffer=Buffer.from(await request.arrayBuffer())
 // Align 123Pan OpenAPI v2 create payload with OpenList (`parentFileId`, lowercase `etag`, conflict mode).
 if(provider==='123'&&request.method==='POST'&&request.url==='https://open-api.123pan.com/upload/v2/file/create'){
  try{
   const parsed=JSON.parse(bytes.toString('utf8'))
   if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)){
    if(parsed.parentFileID!==undefined&&parsed.parentFileId===undefined){parsed.parentFileId=parsed.parentFileID;delete parsed.parentFileID}
    if(typeof parsed.etag==='string')parsed.etag=parsed.etag.toLowerCase()
    if(current?.check_name_mode==='overwrite')parsed.duplicate=2
    else if(current?.check_name_mode==='auto_rename')parsed.duplicate=1
    else if(current?.check_name_mode==='refuse')delete parsed.duplicate
    bytes=Buffer.from(JSON.stringify(parsed),'utf8')
   }
  }catch{}
 }
 const response=await rpc('http',{url:request.url,method:request.method,headers:Object.fromEntries(request.headers),base64:bytes.toString('base64')});
 return new Response([204,205,304].includes(response.status)?null:Buffer.from(response.base64,'base64'),{status:response.status,headers:response.headers})
}
export const nodehttps={request(...args:any[]){
 const callback=args.at(-1) as (response:any)=>void
 let address:string,options:any
 if(typeof args[0]==='string'||args[0] instanceof URL){address=String(args[0]);options=typeof args[1]==='object'?args[1]:{}}else{options=args[0];address=`${options.protocol||'https:'}//${options.hostname||options.host}${options.port?':'+options.port:''}${options.path||'/'}`}
 const emitter=new EventEmitter() as any,chunks:Buffer[]=[];let destroyed=false
 emitter.write=(chunk:any,callback?:()=>void)=>{if(destroyed)return false;chunks.push(Buffer.from(chunk));if(callback)queueMicrotask(callback);return true}
 emitter.end=(chunk?:any)=>{if(chunk)chunks.push(Buffer.from(chunk));if(destroyed)return emitter;void nativeFetch(address,{method:options.method||'GET',headers:Object.fromEntries(Object.entries(options.headers||{}).filter(([key])=>!['content-length','transfer-encoding','connection'].includes(key.toLowerCase()))) as Record<string,string>,body:chunks.length?Buffer.concat(chunks):undefined}).then(async result=>{if(destroyed)return;const res=new EventEmitter() as any;res.statusCode=result.status;res.headers=Object.fromEntries(result.headers);callback(res);res.emit('data',Buffer.from(await result.arrayBuffer()));res.emit('end')}).catch(error=>{if(emitter.listenerCount('error'))emitter.emit('error',error)});return emitter}
 emitter.destroy=(error?:Error)=>{destroyed=true;if(error&&emitter.listenerCount('error'))emitter.emit('error',error);return emitter};emitter.abort=()=>emitter.destroy(Error('已暂停'));emitter.setTimeout=()=>emitter;emitter.flushHeaders=()=>{};return emitter
}}
export const getCloud123SliceRequest=(protocol:string)=>(options:any,callback:any)=>nodehttps.request({...options,protocol},callback)
export const AliHttp={IsSuccess:(status:number)=>status>=200&&status<300,HttpCodeBreak:(status:number)=>status>=200&&status<500,async Post(endpoint:string,body:any,_user:string,_tag:string){const url=endpoint.startsWith('http')?endpoint:'https://api.aliyundrive.com/'+endpoint.replace(/^\//,'');const response=await nativeFetch(url,{method:'POST',headers:{'content-type':'application/json'},body:typeof body==='string'?body:JSON.stringify(body)});return{code:response.status,body:await response.json(),header:''}}}
export const enc={Base64:'base64',Hex:'hex'}
export const lib={WordArray:{create:(value:any)=>Buffer.from(value)}}
export const MD5=(value:any)=>({toString:(format:any='hex')=>crypto.createHash('md5').update(value).digest(format)})
export const HmacSHA1=(value:any,key:any)=>({toString:(format:any='hex')=>crypto.createHmac('sha1',key).update(value).digest(format)})
export const CLOUD189_DATE_TRANSPORT_HEADER='X-Cloud189-Date'
export const cloud189Session=async(_user:string,family:boolean)=>rpc('cloud189Session',{family})
export const renewCloud189Session=async(_user:string)=>rpc('refresh')
export {cloud189SignatureHeaders,cloud189ClientSuffix} from './helpers/cloud189Signing'
export {cloud189Scope,cloud189FamilyId} from './helpers/cloud189Scope'
export const rememberCloud189File=(..._args:any[])=>{}
export const readCloud189Json=(response:Response)=>response.json()
export {cloud139ApiParentId,cloud139Request} from './helpers/cloud139Parent'
export const getCloud139Token=UserDAL.GetUserTokenFromDB
export const getCloud139Host=async(_user:string)=>(await rpc('providerOrigin')).url
export const cloud139Headers=(token:string,_body:string)=>({'content-type':'application/json',authorization:'Bearer '+token})
export {guangyaApiParentId,getGuangyaFileId,isGuangyaDir} from './helpers/guangyaModels'
export const guangyaRequest=async(_user:string,endpoint:string,body:any={},method='POST',allowedCodes:number[]=[])=>rpc('providerHttp',{endpoint,body,method,allowedCodes})
export const quarkRequest=async<T>(_user:string,endpoint:string,options:any):Promise<T>=>rpc('providerHttp',{endpoint:'/'+endpoint.replace(/^\//,''),body:options?.body?JSON.parse(options.body):undefined,method:options?.method||'GET'})
export const toBoxId=(id:string)=>!id||id==='box_root'?'0':id
export async function apiBoxFileList(user:string,parent:string){const token=await getBoxToken(user);const response=await nativeFetch(`https://api.box.com/2.0/folders/${encodeURIComponent(toBoxId(parent))}/items?fields=id,name,type&limit=1000`,{headers:{Authorization:'Bearer '+token.access_token}});const data=await response.json() as any;if(!response.ok||!Array.isArray(data.entries))throw Error('Box 上传目标列表请求失败');return data.entries}
export const apiDrive115FileList=async(user:string,parent:string,limit=1150,offset=0,showDir=true)=>{const token=await getDrive115Token(user);const query=new URLSearchParams({cid:parent==='115_root'?'0':parent,limit:String(limit),offset:String(offset),cur:'1',show_dir:showDir?'1':'0'});const response=await nativeFetch(`https://proapi.115.com/open/ufile/files?${query}`,{headers:{Authorization:'Bearer '+token.access_token}});const data=await response.json() as any;if(!response.ok||data.code!==0||!Array.isArray(data.data))throw Error('115 上传目标列表请求失败');return data.data}
export const apiDrive115TrashBatch=async(user:string,ids:string[],parent?:string)=>{const token=await getDrive115Token(user);const body=new URLSearchParams({'file_ids':ids.join(',')});if(parent)body.set('parent_id',parent);const response=await nativeFetch('https://proapi.115.com/open/ufile/delete',{method:'POST',headers:{Authorization:'Bearer '+token.access_token,'content-type':'application/x-www-form-urlencoded'},body});const data=await response.json() as any;if(!response.ok||data.code!==0)throw Error('115 覆盖目标移入回收站失败');return ids}
export const resolveDropboxCommandPath=(id:string,description='',full='')=>{if(!id||id.includes('root'))return '';if(full)return full;if(id.startsWith('/'))return id;const value=/dropbox_path:([^;]+)/.exec(description)?.[1];return value?decodeURIComponent(value):id}

export type ProviderFileCommandOptions=Record<string,unknown>
export const isWebDavDrive=(_id:string)=>false
export const getProviderFolderCommandContext=(..._args:any[])=>({})
export const createProviderFolder=async(..._args:any[])=>{await (await import('./folders')).createFolder();return{file_id:current.File.uploaded_file_id,error:''}}
export const googleDriveFolderMimeType='application/vnd.google-apps.folder'
export async function boxApiRequest<T>(user:string,endpoint:string,options:RequestInit,fallback:string):Promise<T>{const token=await getBoxToken(user);const response=await nativeFetch('https://api.box.com/2.0'+endpoint,{...options,headers:{Authorization:'Bearer '+token.access_token,...options.headers}});const data=await response.json();if(!response.ok)throw Error(fallback);return data as T}
export async function googleDriveRequest<T>(user:string,endpoint:string,options:RequestInit,fallback:string):Promise<T>{const token=await getGoogleToken(user);const response=await nativeFetch('https://www.googleapis.com/drive/v3'+endpoint,{...options,headers:{Authorization:'Bearer '+token.access_token,...options.headers}});const data=await response.json();if(!response.ok)throw Error(fallback);return data as T}
export const cloud189PostRequest=async(_user:string,action:string,values:Record<string,string>,family=false)=>rpc('cloud189Folder',{action,values,family})
