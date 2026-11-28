import {expect,test} from 'bun:test'
import {searchPanHubForWorkflow} from '../panHubResourceSearch'
const line=(value:unknown)=>JSON.stringify(value)+'\n'
test('Scout uses the visible Agent aggregate endpoint and preserves candidate evidence',async()=>{
 const requests:any[]=[]
 const result=await searchPanHubForWorkflow('https://api.xbyvideohub.com','鸟鸟鸟',async input=>{
  requests.push(input)
  return {ok:true,status:200,data:line({type:'results',data:{merged_by_type:{quark:[{url:'https://pan.quark.cn/s/fixture',password:'synthetic',note:'For the Birds 2000',datetime:'2026-11-22',source:'fixture'}]}}})+line({type:'done',data:{}})}
 })
 expect(requests[0].url).toBe('https://api.xbyvideohub.com/api/search/stream')
 expect(JSON.parse(requests[0].body)).toEqual({kw:'鸟鸟鸟',src:'all',res:'merged_by_type'})
 expect(result.data.results[0]).toEqual({title:'For the Birds 2000',channel:'fixture',links:[{type:'quark',url:'https://pan.quark.cn/s/fixture',password:'synthetic',datetime:'2026-11-22'}]})
})
test('early stream and HTTP failures never become zero-hit success',async()=>{
 await expect(searchPanHubForWorkflow('https://api.xbyvideohub.com','test',async()=>({ok:true,status:200,data:line({type:'results',data:{}})}))).rejects.toThrow('ended early')
 await expect(searchPanHubForWorkflow('https://api.xbyvideohub.com','test',async()=>({ok:false,status:503,data:'unavailable'}))).rejects.toThrow('503')
})
