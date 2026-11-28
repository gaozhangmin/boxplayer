import {nativeCall} from '@/platform/native'
const resources=new Map<string,string>()
export async function resolveMediaURL(sourceId: string, fileId: string, fresh = false) {
 const key = JSON.stringify([sourceId, fileId])
 const existing = resources.get(key)
 if (existing && !fresh) {
  resources.delete(key)
  resources.set(key, existing)
  return existing
 }
 while (resources.size >= 48) {
  const oldest = resources.keys().next().value!
  const url = resources.get(oldest)!
  resources.delete(oldest)
  void nativeCall('media_release', {url}).catch(() => {})
 }
 const url = await nativeCall<string>('media_prepare', {sourceId, fileId})
 const previous = resources.get(key)
 resources.set(key, url)
 if (previous && previous !== url && previous === existing) {
  void nativeCall('media_release', {url: previous}).catch(() => {})
 }
 return url
}
export function cachedMediaURL(sourceId:string,fileId:string){const value=resources.get(JSON.stringify([sourceId,fileId]));if(!value)throw Error('媒体尚未准备');return value}
export async function releaseMedia(){const urls=[...resources.values()];resources.clear();await Promise.allSettled(urls.map(url=>nativeCall('media_release',{url})))}
export async function readMediaText(source:string,file:string,limit=524288){const response=await fetch(await resolveMediaURL(source,file),{headers:{Range:`bytes=0-${Math.min(limit,16*1024*1024)-1}`}});if(!response.ok)throw Error(`读取失败 (${response.status})`);return new TextDecoder().decode(await response.arrayBuffer())}
