import type {BoxPlayerDriveTarget} from './boxplayer'
import {BoxPlayerStorageExecutor} from './BoxPlayerStorageExecutor'
import {createBoxPlayerDriveClient} from './driveClients'
import {providerFolderId} from './driveIdentity'
import {QuarkCookieClient} from './upstream/quark-cookie-client'
import {QuarkStorageExecutor} from './upstream/quark-storage-executor'
import {GuangYaClient} from './upstream/guangya-client'
import {GuangYaStorageExecutor} from './upstream/guangya-storage-executor'
import {createGuangYaHostStorageClient} from './guangyaHostOps'
import type {StorageExecutor} from './upstream/ports'
export function nativeStorage(target:BoxPlayerDriveTarget):StorageExecutor{
 const writeScopeDirectoryIds=[providerFolderId(target.platform,target.folderId)]
 if(target.platform==='quark')return new QuarkStorageExecutor({client:new QuarkCookieClient({cookie:'native-account'}),writeScopeDirectoryIds})
 if(target.platform==='guangya')return new GuangYaStorageExecutor({client:createGuangYaHostStorageClient(new GuangYaClient({accessToken:'native-account',refreshToken:''})),writeScopeDirectoryIds})
 let initialized:Promise<BoxPlayerStorageExecutor>|undefined
 return new Proxy({} as StorageExecutor,{get(_target,key){
  if(key==='then'||key==='apiCallCount'||key==='apiCallBudget'||key==='withCleanupBudget'||key==='transferSubtitleUrls')return undefined
  if(key==='transferSubtitleUrl')return undefined
  return async(...args:unknown[])=>{const executor=await(initialized??=createBoxPlayerDriveClient({platform:target.platform,userId:target.userId,driveId:target.driveId}).then(client=>new BoxPlayerStorageExecutor({client,writeScopeDirectoryIds})));const fn=executor[key as keyof BoxPlayerStorageExecutor];if(typeof fn!=='function')throw new Error('网盘不支持此获取操作');return (fn as (...values:unknown[])=>unknown).apply(executor,args)}
 }})
}
