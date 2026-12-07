import { cancellableNativeRequest, resolveNativeMedia } from './transport'
import { nativeCall } from '@/platform/native'
import type { SourceDriver, SourceEntry, SourcePage, ResolvedMedia } from './contracts'
export const networkShare: SourceDriver = {
 async list(account,parent,cursor,signal):Promise<SourcePage>{
  if(cursor)throw Error('网络共享不支持此分页位置')
  const args = {accountId:account.id,parent:['root','/','backup_root'].includes(parent)?'':parent}
  if (!signal) return nativeCall('network_share_list',args)
  return cancellableNativeRequest(requestId => nativeCall('network_share_list',{...args,requestId}), signal)
 },
 async resolve(account,entry:SourceEntry,signal):Promise<ResolvedMedia>{
  if(entry.isDirectory)throw Error('不能播放文件夹')
  return resolveNativeMedia('network_share_resolve',{accountId:account.id,fileId:entry.id},signal)
 }
}
