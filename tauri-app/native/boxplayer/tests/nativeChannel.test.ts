import {expect,it} from 'bun:test'
import {createNativeChannel} from '../nativeChannel'
it('routes native replies independently, including out-of-order responses',async()=>{
 const frames:any[]=[];const channel=createNativeChannel(frame=>frames.push(frame))
 const a=channel.call('targetIdentity',{}),b=channel.call('runtimeConfig',{})
 expect(channel.receive({id:1,result:'task'})).toBe(false)
 channel.receive({type:'nativeReply',id:frames[1].id,result:{model:null}})
 channel.receive({type:'nativeReply',id:frames[0].id,result:'lease'})
 expect(await a).toBe('lease');expect(await b).toEqual({model:null});channel.close()
})
it('rejects native failure, disconnect and bounded timeouts without exposing replies',async()=>{
 const frames:any[]=[];const channel=createNativeChannel(frame=>frames.push(frame),5)
 const fail=channel.call('storageHttp',{});channel.receive({type:'nativeReply',id:frames[0].id,error:{secret:'not public'}})
 await expect(fail).rejects.toThrow('原生账号或网络请求失败')
 await expect(channel.call('storageHttp',{})).rejects.toThrow('原生获取请求超时')
 const pending=channel.call('storageHttp',{});channel.close();await expect(pending).rejects.toThrow('连接已断开')
})
