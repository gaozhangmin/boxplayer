import {expect,it,vi} from 'vitest'
import {flushPromises} from '@vue/test-utils'
import {NativeMusicDecks} from '@/features/media/nativeMusicDecks'
function setup(){
 const call=vi.fn(async(command:string,_args?:Record<string,unknown>):Promise<any>=>command==='music_audio_status'?{sessionId:'a',preparedSessionId:'b',preparedReady:true,transitioning:false,paused:false}:null)
 const bridge=new NativeMusicDecks(call,async url=>url)
 return {call,bridge}
}
it('keeps the active owner during preparation, maps status and retains preferred volume after handoff',async()=>{
 const {bridge,call}=setup()
 await bridge.load({sessionId:'a',url:'owned-a'});await bridge.control({sessionId:'a',action:'setVolume',value:35})
 await bridge.load({sessionId:'b',url:'owned-b',prepare:true,ownerSessionId:'a'})
 expect(bridge.session).toBe('a');expect(await bridge.status()).toMatchObject({sessionId:'a',preparedSessionId:'b',preparedReady:true,transitioning:false})
 expect(await bridge.control({sessionId:'b',action:'play'})).toMatchObject({ok:false})
 expect(await bridge.control({sessionId:'b',action:'setSpeed',value:1.25})).toMatchObject({ok:true})
 expect(await bridge.control({sessionId:'a',action:'activatePrepared',nextSessionId:'b'})).toMatchObject({ok:true,sessionId:'b'})
 expect(bridge.session).toBe('b')
 await bridge.control({sessionId:'b',action:'fadePause',value:0})
 expect(call.mock.calls.at(-1)).toEqual(['music_audio_control',{input:expect.objectContaining({sessionId:'b',action:'setVolume',value:35})}])
 expect(await bridge.control({sessionId:'a',action:'stop'})).toMatchObject({ok:false})
})
it('rejects a canceled pending source before native preloading and leaves the current song intact',async()=>{
 let finish!:(url:string)=>void
 const call=vi.fn(async():Promise<any>=>null)
 const bridge=new NativeMusicDecks(call,async url=>url==='slow'?new Promise(resolve=>{finish=resolve}):url)
 await bridge.load({sessionId:'a',url:'owned-a'})
 const loading=bridge.load({sessionId:'b',url:'slow',prepare:true,ownerSessionId:'a'});await flushPromises()
 await bridge.control({sessionId:'a',action:'cancelTransition'})
 finish('owned-b');expect(await loading).toMatchObject({ok:false});expect(bridge.session).toBe('a')
 expect(call.mock.calls.some((row:any[])=>row[0]==='music_audio_load'&&row[1]?.sessionId==='b')).toBe(false)
})
it('applies a pause pressed during handoff to its new owner without accepting later stale controls',async()=>{
 const {bridge,call}=setup();let finish!:()=>void
 await bridge.load({sessionId:'a',url:'owned-a'});await bridge.control({sessionId:'a',action:'setVolume',value:42});await bridge.load({sessionId:'b',url:'owned-b',prepare:true,ownerSessionId:'a'})
 call.mockImplementation(async(command,args):Promise<any>=>{if(command==='music_audio_control'&&(args?.input as any)?.action==='activatePrepared')await new Promise<void>(resolve=>{finish=resolve});return null})
 const handoff=bridge.control({sessionId:'a',action:'activatePrepared',nextSessionId:'b'});await flushPromises()
 const pause=bridge.control({sessionId:'a',action:'fadePause',value:0})
 finish();expect(await handoff).toMatchObject({ok:true});expect(await pause).toMatchObject({ok:true})
 expect(call.mock.calls).toContainEqual(['music_audio_control',{input:expect.objectContaining({sessionId:'b',action:'pause'})}])
 expect(call.mock.calls.at(-1)).toEqual(['music_audio_control',{input:expect.objectContaining({sessionId:'b',action:'setVolume',value:42})}])
 expect(await bridge.control({sessionId:'a',action:'pause'})).toMatchObject({ok:false})
})
it('retains the active source on preparation failure and rejects old spectrum frames after a new load',async()=>{
 const {bridge,call}=setup();await bridge.load({sessionId:'a',url:'owned-a'})
 call.mockImplementation(async(command,args):Promise<any>=>{if(command==='music_audio_load'&&args?.prepare)throw Error('provider private error');return null})
 expect(await bridge.load({sessionId:'b',url:'owned-b',prepare:true,ownerSessionId:'a'})).toMatchObject({ok:false});expect(bridge.session).toBe('a')
 let finish!:(frame:any)=>void
 call.mockImplementation(async(command):Promise<any>=>command==='music_audio_spectrum'?new Promise(resolve=>{finish=resolve}):null)
 const frame=bridge.spectrum();await flushPromises();await bridge.load({sessionId:'c',url:'owned-c'})
 finish({sessionId:'a',sampleRate:48000,bins:Array(128).fill(50)});expect(await frame).toBeNull()
})
it('still pauses the current song if a pending native activation fails',async()=>{
 const {bridge,call}=setup();let fail!:(error:Error)=>void
 await bridge.load({sessionId:'a',url:'owned-a'});await bridge.load({sessionId:'b',url:'owned-b',prepare:true,ownerSessionId:'a'})
 call.mockImplementation(async(command,args):Promise<any>=>{if(command==='music_audio_control'&&(args?.input as any)?.action==='activatePrepared')await new Promise<void>((_,reject)=>{fail=reject});return null})
 const handoff=bridge.control({sessionId:'a',action:'activatePrepared',nextSessionId:'b'});await flushPromises()
 const pause=bridge.control({sessionId:'a',action:'fadePause',value:0});fail(Error('failed activation'))
 expect(await handoff).toMatchObject({ok:false});expect(await pause).toMatchObject({ok:true});expect(bridge.session).toBe('a')
 expect(call.mock.calls).toContainEqual(['music_audio_control',{input:expect.objectContaining({sessionId:'a',action:'pause'})}])
})
