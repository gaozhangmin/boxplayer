import {afterEach,expect,it,vi} from 'vitest'
import {waitForMusicTimeline} from '@/features/music/resumeReady'
afterEach(()=>vi.useRealTimers())
it('waits for the opened timeline before restoring a remote playback position',async()=>{
 vi.useFakeTimers()
 const read=vi.fn().mockResolvedValueOnce({ok:true,sessionId:'one',status:{duration:0,loading:true}}).mockResolvedValue({ok:true,sessionId:'one',status:{duration:239,loading:false}})
 const seek=vi.fn()
 const pending=waitForMusicTimeline('one',read,()=>true).then(ready=>{if(ready)seek(27)})
 await vi.advanceTimersByTimeAsync(0);expect(seek).not.toHaveBeenCalled()
 await vi.advanceTimersByTimeAsync(50);await pending;expect(seek).toHaveBeenCalledWith(27)
})
it('abandons a replaced session and bounds streams that never open',async()=>{
 vi.useFakeTimers();let current=true
 const read=vi.fn(async()=>({ok:true,sessionId:'one',status:{duration:0,loading:true}}))
 const pending=waitForMusicTimeline('one',read,()=>current)
 await vi.advanceTimersByTimeAsync(0);current=false;await vi.advanceTimersByTimeAsync(50);expect(await pending).toBe(false)
 const timeout=expect(waitForMusicTimeline('one',read,()=>true,100)).rejects.toThrow('timeline')
 await vi.advanceTimersByTimeAsync(100);await timeout
 await expect(waitForMusicTimeline('one',async()=>({ok:true,sessionId:'other'}),()=>true)).rejects.toThrow('session')
})

it('times out an unanswered native status request and ignores its late timeline', async () => {
 vi.useFakeTimers()
 let report!: (value: unknown) => void
 const seek = vi.fn()
 const read = vi.fn(() => new Promise(resolve => { report = resolve }))
 const pending = waitForMusicTimeline('one', read, () => true, 100).then(ready => {
  if (ready) seek()
 })
 const failed = expect(pending).rejects.toThrow('timeline')
 await vi.advanceTimersByTimeAsync(100)
 await failed
 report({ok: true, sessionId: 'one', status: {duration: 239}})
 await vi.advanceTimersByTimeAsync(100)
 expect(seek).not.toHaveBeenCalled()
 expect(read).toHaveBeenCalledOnce()
})
