import {describe,expect,it,vi} from 'vitest'
const native=vi.hoisted(()=>vi.fn())
vi.mock('@/platform/native',()=>({isNative:()=>true,nativeCall:native}))
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({label:'sources'})}))
import {scrapeFolder,toggleFolderFavorite} from '@/features/files/folderFavorites'

describe('folder favorite handoff',()=>{
 it('sends the observed state to native without scanning in the source window',async()=>{
  native.mockResolvedValueOnce(undefined)
  const sources={preferences:{favorites:[],hiddenLocalRoots:{}}}
  const catalog={scanFolder:vi.fn(),removeFolder:vi.fn()}
  await toggleFolderFavorite(sources as never,catalog,'source','folder','Example',false)
  expect(native).toHaveBeenCalledWith('favorite_handoff_request',{request:{sourceId:'source',path:'folder',name:'Example',local:false,expected:false}})
  expect(catalog.scanFolder).not.toHaveBeenCalled()
  expect(catalog.removeFolder).not.toHaveBeenCalled()
 })
 it('propagates a rejected handoff without changing local favorites',async()=>{
  native.mockRejectedValueOnce(new Error('主窗口操作结果未确认'))
  const favorites=[{sourceId:'source',path:'folder'}]
  const sources={preferences:{favorites,hiddenLocalRoots:{}}}
  const catalog={scanFolder:vi.fn(),removeFolder:vi.fn()}
  await expect(toggleFolderFavorite(sources as never,catalog,'source','folder','Example',false)).rejects.toThrow('未确认')
  expect(favorites).toHaveLength(1)
  expect(catalog.removeFolder).not.toHaveBeenCalled()
 })
})

it('rescrapes a saved folder in the main window without toggling its favorite',async()=>{
 const favorites=[{sourceId:'source',path:'folder'}]
 const sources={preferences:{favorites,hiddenLocalRoots:{}}}
 const catalog={scanFolder:vi.fn(),removeFolder:vi.fn()}
 await scrapeFolder(sources as never,catalog,'source','folder','Example',false)
 expect(native).toHaveBeenLastCalledWith('favorite_handoff_request',{request:{sourceId:'source',path:'folder',name:'Example',local:false,expected:true,rescan:true}})
 expect(catalog.scanFolder).not.toHaveBeenCalled()
 expect(catalog.removeFolder).not.toHaveBeenCalled()
 expect(sources.preferences.favorites).toEqual(favorites)
})
