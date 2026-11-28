import {resolveMediaURL,cachedMediaURL} from '../../mediaPorts'
export async function getRawUrl(user_id:string,_drive_id:string,file_id:string,encType='',_password='',..._args:unknown[]){if(encType)throw Error('加密媒体未在迁移范围内');return {url:await resolveMediaURL(user_id,file_id),headers:{},size:0}}
export const getEncType=(_file:unknown)=>''
export function getProxyUrl(info:any){const url=info.url||info.proxy_url||cachedMediaURL(info.user_id,info.file_id);if(!url)throw Error('预览地址为空');return url}
