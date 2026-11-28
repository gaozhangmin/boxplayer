import {expect,it,vi} from 'vitest'
vi.mock('@/platform/native',()=>({isNative:()=>true,nativeCall:vi.fn(),playerState:vi.fn(),playerControl:vi.fn()}))
vi.mock('@tauri-apps/api/event',()=>({emit:vi.fn()}))
import {nativeCall} from '@/platform/native'
import {emit} from '@tauri-apps/api/event'
import {invoke} from '@/features/player/soia/native'
it('connects the original Soia PiP control to the native mini-window adapter and retains state on failure',async()=>{
 vi.mocked(nativeCall).mockResolvedValue(undefined)
 expect(await invoke('is_native_pip_enabled')).toBe(false)
 await invoke('set_native_pip_enabled',{enabled:true})
 expect(nativeCall).toHaveBeenLastCalledWith('player_mini',{enabled:true})
 expect(await invoke('is_native_pip_enabled')).toBe(true)
 expect(emit).toHaveBeenLastCalledWith('native-pip-changed',true)
 vi.mocked(nativeCall).mockRejectedValueOnce(Error('window failed'))
 await expect(invoke('set_native_pip_enabled',{enabled:false})).rejects.toThrow('window failed')
 expect(await invoke('is_native_pip_enabled')).toBe(true)
 await invoke('set_native_pip_enabled',{enabled:false})
 expect(await invoke('is_native_pip_enabled')).toBe(false)
 await expect(invoke('set_native_pip_enabled',{enabled:'yes'})).rejects.toThrow('无效小窗参数')
})
