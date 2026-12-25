import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {mount,flushPromises,DOMWrapper} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import NativeServerRegistry from '@/features/files/adapters/NativeServerRegistry.vue'
import SourceManager from '@/features/sources/SourceManager.vue'
import {nativeCall,isNative} from '@/platform/native'
import type {AppError} from '@/platform/contracts'

vi.mock('qrcode',()=>({default:{toDataURL:vi.fn(async()=> 'data:image/png;base64,dGVzdA==')}}))
vi.mock('@/platform/native',async original=>({...await original<typeof import('@/platform/native')>(),nativeCall:vi.fn(),isNative:vi.fn(()=>false),localSources:vi.fn(async()=>[])}))
const outcome = [
 {code:'LOGIN_AUTH_REQUIRED',message:'服务器未通过身份验证（HTTP 401）。请检查用户名、密码及登录方式。',retryable:false},
 {code:'LOGIN_FORBIDDEN',message:'服务器拒绝登录（HTTP 403）。请检查账号访问权限或服务器访问规则，必要时联系服务器管理员。',retryable:false},
 {code:'LOGIN_ENDPOINT',message:'服务器登录接口不可用（HTTP 404）。请检查服务器地址、端口及反向代理路径。',retryable:false},
 {code:'LOGIN_RATE_LIMITED',message:'登录请求过于频繁（HTTP 429）。请稍后重试。',retryable:true},
 {code:'LOGIN_SERVER_ERROR',message:'服务器暂时无法处理登录（HTTP 503）。请检查服务状态后重试。',retryable:true},
 {code:'LOGIN_RESPONSE_INVALID',message:'服务器登录接口返回了网页而非登录数据。请检查服务器地址及反向代理路径。',retryable:false},
] satisfies AppError[]
const tick=async()=>{await flushPromises();await flushPromises()}
let wrappers: ReturnType<typeof mount>[]=[]
beforeEach(()=>{
 const values=new Map<string,string>()
 vi.stubGlobal('localStorage',{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v),removeItem:(k:string)=>values.delete(k)})
 vi.clearAllMocks()
 vi.mocked(isNative).mockReturnValue(false)
 setActivePinia(createPinia())
 vi.mocked(nativeCall).mockImplementation(async()=>[] as never)
})
afterEach(()=>{
 for(const wrapper of wrappers)wrapper.unmount()
 wrappers=[]
 document.body.innerHTML=''
 vi.clearAllMocks()
 vi.unstubAllGlobals()
})
const serverArgs={providerId:'emby',baseUrl:'https://media.example.invalid/emby',username:'fixture-user',password:'synthetic-password'}
async function fillRegistry(wrapper:ReturnType<typeof mount>){
 await wrapper.get('#server-add-host').setValue(serverArgs.baseUrl)
 await wrapper.get('#server-add-user').setValue(serverArgs.username)
 await wrapper.get('#server-add-password').setValue(serverArgs.password)
}
function calls(){return vi.mocked(nativeCall).mock.calls.filter(([command])=>command==='server_login')}
it.each(outcome)('renders backend recovery for $code without rewriting it or auto-retrying',async failure=>{
 vi.mocked(nativeCall).mockImplementation(async command=>{
  if(command==='server_login')throw failure
  return [] as never
 })
 const wrapper=mount(NativeServerRegistry,{props:{defaultType:'emby',embedded:true},attachTo:document.body})
 wrappers.push(wrapper)
 await fillRegistry(wrapper)
 await wrapper.get('form').trigger('submit')
 await tick()
 const body=new DOMWrapper(document.body)
 expect(body.get('.connection-failure [role="alert"]').text()).toBe(failure.message)
 expect(wrapper.emitted('saved')).toBeUndefined()
 expect(calls()).toHaveLength(1)
 expect(nativeCall).toHaveBeenCalledWith('server_login',expect.objectContaining(serverArgs))
 expect((wrapper.get('#server-add-host').element as HTMLInputElement).value).toBe(serverArgs.baseUrl)
 expect((wrapper.get('#server-add-user').element as HTMLInputElement).value).toBe(serverArgs.username)
 expect((wrapper.get('#server-add-password').element as HTMLInputElement).value).toBe(serverArgs.password)
 await body.get('.connection-failure button').trigger('click')
 await tick()
 expect(body.find('.connection-failure').exists()).toBe(false)
 expect(calls()).toHaveLength(1)
 expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
})
it('allows an explicit retry after permission recovery and publishes only successful login',async()=>{
 let attempt=0
 vi.mocked(nativeCall).mockImplementation(async command=>{
  if(command==='server_login'){
   attempt++
   if(attempt===1)throw outcome[1]
   return {id:'fixture-account',providerId:'emby',name:'Fixture',baseUrl:serverArgs.baseUrl,authOrigins:['https://media.example.invalid']} as never
  }
  return [] as never
 })
 const wrapper=mount(NativeServerRegistry,{props:{defaultType:'emby',embedded:true},attachTo:document.body})
 wrappers.push(wrapper)
 await fillRegistry(wrapper)
 await wrapper.get('form').trigger('submit');await tick()
 const body=new DOMWrapper(document.body)
 expect(body.get('.connection-failure [role="alert"]').text()).toBe(outcome[1].message)
 await body.get('.connection-failure button').trigger('click');await tick()
 expect(calls()).toHaveLength(1)
 await wrapper.get('form').trigger('submit');await tick()
 expect(calls()).toHaveLength(2)
 expect(wrapper.emitted('saved')).toHaveLength(1)
 expect(body.find('.connection-failure').exists()).toBe(false)
})
it.each(outcome.slice(0,3))('keeps actionable $code on the general add-source form',async failure=>{
 vi.mocked(nativeCall).mockImplementation(async command=>{
  if(command==='server_login')throw failure
  return [] as never
 })
 const wrapper=mount(SourceManager,{attachTo:document.body,global:{plugins:[createPinia()]}})
 wrappers.push(wrapper)
 await tick()
 const view=new DOMWrapper(document.body)
 await view.findAll('button').find(button=>button.text()==='Emby')!.trigger('click')
 await tick()
 await view.get('input[placeholder="iMac.local"]').setValue(serverArgs.baseUrl)
 await view.get('input[placeholder="johnappleseed"]').setValue(serverArgs.username)
 await view.get('input[type="password"]').setValue(serverArgs.password)
 await view.get('form').trigger('submit');await tick()
 expect(view.get('.source-error[role="alert"]').text()).toBe(failure.message)
 expect(nativeCall).toHaveBeenCalledWith('server_login',expect.objectContaining(serverArgs))
 expect(calls()).toHaveLength(1)
 expect((view.get('input[placeholder="iMac.local"]').element as HTMLInputElement).value).toBe(serverArgs.baseUrl)
 expect((view.get('input[type="password"]').element as HTMLInputElement).value).toBe(serverArgs.password)
 expect(wrapper.emitted('close')).toBeUndefined()
})
