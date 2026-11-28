import type { useFileSourcesStore } from '@/stores/fileSources'
import {isNative,nativeCall} from '@/platform/native'
import {getCurrentWindow} from '@tauri-apps/api/window'
export interface FolderCatalog { scanFolder(sourceId:string,path:string):Promise<unknown>; removeFolder(sourceId:string,path:string):Promise<unknown> }
export async function scrapeFolder(sources:ReturnType<typeof useFileSourcesStore>,catalog:FolderCatalog,sourceId:string,path:string,name:string,local:boolean){
 const saved=local&&!path?!sources.preferences.hiddenLocalRoots[sourceId]:sources.preferences.favorites.some(folder=>folder.sourceId===sourceId&&folder.path===path)
 if(!saved)return toggleFolderFavorite(sources,catalog,sourceId,path,name,local)
 if(isNative()&&getCurrentWindow().label==='sources')return nativeCall<void>('favorite_handoff_request',{request:{sourceId,path,name,local,expected:true,rescan:true}})
 return catalog.scanFolder(sourceId,path)
}
export async function toggleFolderFavorite(sources:ReturnType<typeof useFileSourcesStore>,catalog:FolderCatalog,sourceId:string,path:string,name:string,local:boolean){
 if(isNative()&&getCurrentWindow().label==='sources'){
  const expected=local&&!path?!sources.preferences.hiddenLocalRoots[sourceId]:sources.preferences.favorites.some(f=>f.sourceId===sourceId&&f.path===path)
  return nativeCall<void>('favorite_handoff_request',{request:{sourceId,path,name,local,expected}})
 }
 if(local&&!path){const previous=!!sources.preferences.hiddenLocalRoots[sourceId];sources.preferences.hiddenLocalRoots[sourceId]=!previous;try{if(previous)await catalog.scanFolder(sourceId,path);else await catalog.removeFolder(sourceId,path)}catch(cause){sources.preferences.hiddenLocalRoots[sourceId]=previous;throw cause}return}
 const existing=sources.preferences.favorites.find(f=>f.sourceId===sourceId&&f.path===path)
 if(existing){sources.removeBookmark(existing.id);try{await catalog.removeFolder(sourceId,path)}catch(cause){sources.preferences.favorites.push(existing);throw cause}}
 else{sources.bookmark(sourceId,path,name,local);try{await catalog.scanFolder(sourceId,path)}catch(cause){sources.removeBookmark(JSON.stringify([sourceId,path]));throw cause}}
}
