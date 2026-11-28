import {expect,it} from 'vitest'
import {mediaSessionCommand} from '@/features/media/mediaSessionCommands'
it('keeps system play/pause idempotent instead of toggling a matching player state',()=>{
 expect(mediaSessionCommand('play',true)).toBeUndefined();expect(mediaSessionCommand('pause',false)).toBeUndefined()
 expect(mediaSessionCommand('play',false)).toBe('toggle');expect(mediaSessionCommand('pause',true)).toBe('toggle')
 for(const action of ['next','prev','toggle'] as const)expect(mediaSessionCommand(action,true)).toBe(action)
 expect(mediaSessionCommand('unknown',false)).toBeUndefined()
})
