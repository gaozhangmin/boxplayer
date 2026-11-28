import {nativeCall} from '@/platform/native'
export default {async aAddDownload(files:any[],_path:string,_zip:boolean){for(const file of files){if(file.user_id==='local')throw Error('本地文件无需下载');await nativeCall('source_download',{accountId:file.user_id,fileId:file.file_id,name:file.name})}}}
