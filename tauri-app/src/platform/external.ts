import {nativeCall} from './native'
export async function openExternal(url:string){await nativeCall('open_media_link',{url})}
