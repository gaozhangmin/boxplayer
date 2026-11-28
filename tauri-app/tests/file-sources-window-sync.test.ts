import {it,expect,vi} from 'vitest'
import {createPinia} from 'pinia'
import {useFileSourcesStore} from '@/stores/fileSources'
import {emptyFilePreferences} from '@/features/files/preferences'
it('receives source-window favorite changes without writing stale preferences back',()=>{
 const values=new Map<string,string>(),setItem=vi.fn((key:string,value:string)=>values.set(key,value))
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem})
 const store=useFileSourcesStore(createPinia())
 const incoming={...emptyFilePreferences(),favorites:[{id:'folder',sourceId:'source',path:'sub',name:'Favorite',local:false}]}
 values.set('tauri.filePreferences',JSON.stringify(incoming))
 window.dispatchEvent(new StorageEvent('storage',{key:'tauri.filePreferences'}))
 expect(store.findBookmark('folder')?.name).toBe('Favorite');expect(setItem).not.toHaveBeenCalled()
 store.rename('folder','Local change');expect(setItem).toHaveBeenCalledOnce()
 store.$dispose();values.set('tauri.filePreferences',JSON.stringify(emptyFilePreferences()))
 window.dispatchEvent(new StorageEvent('storage',{key:'tauri.filePreferences'}))
 expect(store.findBookmark('folder')?.name).toBe('Local change');vi.unstubAllGlobals()
})
