import {current,provider} from './ports'
import {apiAliMkdir} from './folders/aliyun'
import {apiOneDriveMkdir} from './folders/onedrive'
import {apiDropboxMkdir} from './folders/dropbox'
import {apiBoxMkdir} from './folders/box'
import {apiGoogleMkdir} from './folders/google'
import {apiCloud123Mkdir} from './folders/cloud123'
import {apiDrive115Mkdir} from './folders/cloud115'
import {apiQuarkMkdir} from './folders/quark'
import {apiCloud139Mkdir} from './folders/cloud139'
import {apiCloud189Mkdir} from './folders/cloud189'
import {apiGuangyaMkdir} from './folders/guangya'
import {apiBaiduCreateDir,buildBaiduUploadPath} from './upstream/cloudbaidu/upload'
export async function createFolder(){
 const user=current.user_id,parent=current.parent_file_id,name=current.File.name
 const creators:Record<string,()=>Promise<{file_id:string;error:string}>>={aliyun:()=>apiAliMkdir(user,current.drive_id,parent,name),onedrive:()=>apiOneDriveMkdir(user,parent,name),dropbox:()=>apiDropboxMkdir(user,parent,name),box:()=>apiBoxMkdir(user,parent,name),google:()=>apiGoogleMkdir(user,parent,name),'123':()=>apiCloud123Mkdir(user,parent||'0',name),'115':()=>apiDrive115Mkdir(user,parent||'0',name),quark:()=>apiQuarkMkdir(user,parent||'quark_root',name),'139':()=>apiCloud139Mkdir(user,parent||'cloud139_root',name),'189':()=>apiCloud189Mkdir(user,parent,name),guangya:()=>apiGuangyaMkdir(user,parent||'guangya_root',name),baidu:async()=>{const result=await apiBaiduCreateDir(user,buildBaiduUploadPath(parent||'/',name));return{file_id:result.path,error:result.error}}}
 const create=creators[provider];if(!create)throw Error('此来源不支持上传文件夹');const result=await create();if(result.error||!result.file_id)throw Error(result.error||'上传文件夹没有返回标识');current.File.uploaded_file_id=result.file_id;current.Info.uploadState='success'
}
