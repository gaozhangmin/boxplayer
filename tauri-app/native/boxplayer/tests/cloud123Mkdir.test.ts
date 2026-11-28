import {expect,it} from 'bun:test'
// The retained provider is plain JavaScript and has no declaration file.
// @ts-expect-error JavaScript provider is exercised directly here.
import {cloud123Mkdir} from '../providers/providers/cloud123.mjs'

it('retains the provider dirID after a successful 123 directory creation',async()=>{
 const previous=globalThis.fetch
 let requestBody:unknown
 globalThis.fetch=(async (_url: RequestInfo | URL,options?: RequestInit)=>{
  requestBody=JSON.parse(String(options?.body))
  return new Response(JSON.stringify({code:0,data:{dirID:49627864}}),{status:200,headers:{'content-type':'application/json'}})
 }) as typeof fetch
 try{
  const result=await cloud123Mkdir({access_token:'fixture',user_id:'fixture'},'42','Season 01')
  expect(requestBody).toEqual({parentID:'42',name:'Season 01'})
  expect(result.fileId).toBe('49627864')
 }finally{globalThis.fetch=previous}
})
