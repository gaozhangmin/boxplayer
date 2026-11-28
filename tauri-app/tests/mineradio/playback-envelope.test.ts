import {afterEach, expect, it, vi} from 'vitest'
import {PlaybackEnvelope} from '@/features/music/playbackEnvelope'
afterEach(()=>vi.useRealTimers())
function setup(){
 vi.useFakeTimers()
 let owner='a'
 const calls:Array<[string,string,number?]>=[]
 const envelope=new PlaybackEnvelope(()=>owner,async(...args)=>{calls.push(args)})
 envelope.reset(owner)
 return {envelope,calls,replace(){owner='b';envelope.reset(owner)}}
}
it('fades the actual engine before pausing and restores its preferred volume while paused',async()=>{
 const {envelope,calls}=setup()
 await envelope.control('a','setVolume',65)
 const fade=envelope.fade('a',false,420)
 await vi.advanceTimersByTimeAsync(500);await fade
 expect(calls.filter(c=>c[1]==='setVolume').map(c=>c[2])).toContain(0)
 expect(calls.slice(-2)).toEqual([['a','pause'],['a','setVolume',65]])
 const resume=envelope.fade('a',true,460)
 await vi.advanceTimersByTimeAsync(500);await resume
 expect(calls.at(-1)).toEqual(['a','setVolume',65])
})
it('a rapid resume cancels the pending pause',async()=>{
 const {envelope,calls}=setup()
 const pause=envelope.fade('a',false,1000)
 await vi.advanceTimersByTimeAsync(100)
 const resume=envelope.fade('a',true,460)
 await vi.advanceTimersByTimeAsync(1500);await Promise.all([pause,resume])
 expect(calls.some(c=>c[1]==='pause')).toBe(false)
 expect(calls.at(-1)).toEqual(['a','setVolume',100])
})
it('session handoff and seeking prevent an old fade from pausing the next playback',async()=>{
 const {envelope,calls,replace}=setup()
 const pause=envelope.fade('a',false,1000)
 await vi.advanceTimersByTimeAsync(100)
 replace()
 await envelope.control('b','play')
 const count=calls.length
 await vi.advanceTimersByTimeAsync(1500);await pause
 expect(calls.length).toBe(count)
 const next=envelope.fade('b',false,1000)
 await vi.advanceTimersByTimeAsync(100)
 await envelope.control('b','seek',25)
 await vi.advanceTimersByTimeAsync(1500);await next
 expect(calls.some(c=>c[1]==='pause')).toBe(false)
 expect(calls.at(-1)).toEqual(['b','setVolume',100])
})
it('volume changes cancel the pending fade without restoring the old value',async()=>{
 const {envelope,calls}=setup()
 const pause=envelope.fade('a',false,1000)
 await vi.advanceTimersByTimeAsync(100)
 await envelope.control('a','setVolume',20)
 await vi.advanceTimersByTimeAsync(1500);await pause
 expect(calls.at(-1)).toEqual(['a','setVolume',20])
 expect(calls.some(c=>c[1]==='pause')).toBe(false)
})
