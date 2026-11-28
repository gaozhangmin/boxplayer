import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
const state=vi.hoisted(()=>({call:vi.fn(),open:vi.fn()}))
vi.mock('@/platform/native',()=>({nativeCall:(...args:any[])=>state.call(...args)}))
vi.mock('@/platform/external',()=>({openExternal:(...args:any[])=>state.open(...args)}))
import ProviderAuth from '@/features/intelligence/cc-switch/ProviderAuth.vue'
beforeEach(()=>{vi.useFakeTimers();state.call.mockReset();state.open.mockReset();state.call.mockImplementation((_:string,{operation}:any)=>operation==='list'?Promise.resolve([{id:'subject',login:'Fixture',requires_reauth:false}]):Promise.resolve())})
afterEach(()=>vi.useRealTimers())
it('supports Codex browser login without displaying a fictitious device code',async()=>{
 state.call.mockImplementation((_:string,{operation,args}:any)=>operation==='list'?Promise.resolve([]):Promise.resolve({sessionId:args.sessionId,userCode:'',verificationUri:'https://auth.openai.com/oauth/authorize?state=fixture',expiresIn:300,interval:1}))
 const wrapper=mount(ProviderAuth,{props:{providerType:'codex_oauth'}});await flushPromises();await wrapper.findAll('button').find(button=>button.text()==='浏览器登录')!.trigger('click');await flushPromises();
 expect(state.call).toHaveBeenCalledWith('intelligence_auth',{operation:'begin',args:{providerType:'codex_oauth',sessionId:expect.any(String),method:'browser'}});expect(wrapper.text()).toContain('自动接收授权结果');expect(wrapper.text()).not.toContain('输入此代码');wrapper.unmount()
})
it('routes GitHub device authorization through the native Copilot manager',async()=>{
 state.call.mockImplementation((_:string,{operation,args}:any)=>operation==='list'?Promise.resolve([{id:'github:fixture',login:'Fixture',reauth_required:true}]):Promise.resolve({sessionId:args.sessionId,userCode:'GITHUB-FIXTURE',verificationUri:'https://github.com/login/device',expiresIn:300,interval:5}))
 const wrapper=mount(ProviderAuth,{props:{providerType:'github_copilot',accountId:'github:fixture'}});await flushPromises();expect(wrapper.emitted('select')?.at(-1)).toEqual([undefined]);expect(wrapper.findAll('option').at(-1)!.attributes('disabled')).toBeDefined()
 await wrapper.findAll('button').find(button=>button.text()==='使用 GitHub 账号登录')!.trigger('click');await flushPromises();expect(wrapper.text()).toContain('GITHUB-FIXTURE');expect(state.call).toHaveBeenCalledWith('intelligence_auth',{operation:'begin',args:{providerType:'github_copilot',sessionId:expect.any(String)}});wrapper.unmount()
})
it('selects native account metadata and removes an account binding without exposing tokens',async()=>{
 const wrapper=mount(ProviderAuth,{props:{providerType:'xai_oauth',accountId:'subject'}});await flushPromises()
 expect(wrapper.find('select').text()).toContain('Fixture')
 await wrapper.findAll('button').find(button=>button.text()==='移除授权账号')!.trigger('click');await flushPromises()
 expect(state.call).toHaveBeenCalledWith('intelligence_auth',{operation:'remove',args:{providerType:'xai_oauth',accountId:'subject'}})
 expect(wrapper.emitted('select')?.at(-1)).toEqual([undefined]);wrapper.unmount()
})
it('polls a native session then emits only its authorized account binding',async()=>{
 state.call.mockImplementation((_:string,{operation,args}:any)=>{
  if(operation==='list')return Promise.resolve([{id:'subject',login:'Fixture',requires_reauth:false}])
  if(operation==='begin')return Promise.resolve({sessionId:args.sessionId,userCode:'FIXTURE',verificationUri:'https://auth.x.ai/device',expiresIn:300,interval:5})
  if(operation==='poll')return Promise.resolve({status:'authorized',account:{id:'subject',login:'Fixture',requires_reauth:false}})
  return Promise.resolve()
 })
 const wrapper=mount(ProviderAuth,{props:{providerType:'xai_oauth'}});await flushPromises()
 await wrapper.findAll('button').find(button=>button.text()==='使用 xAI 账号登录')!.trigger('click');await flushPromises()
 expect(wrapper.text()).toContain('FIXTURE');await wrapper.findAll('button').find(button=>button.text()==='在浏览器中授权')!.trigger('click')
 expect(state.open).toHaveBeenCalledWith('https://auth.x.ai/device')
 await vi.advanceTimersByTimeAsync(5000);await flushPromises()
 expect(wrapper.emitted('select')?.at(-1)).toEqual([{providerType:'xai_oauth',accountId:'subject'}]);expect(wrapper.text()).toContain('授权成功');expect(wrapper.text()).not.toContain('FIXTURE');wrapper.unmount()
})
it('cancels an in-flight begin and rejects its late authorization screen',async()=>{
 let resolve!:(result:any)=>void;state.call.mockImplementation((_:string,{operation}:any)=>operation==='begin'?new Promise(ok=>{resolve=ok}):Promise.resolve(operation==='list'?[]:undefined))
 const wrapper=mount(ProviderAuth,{props:{providerType:'xai_oauth'}});await flushPromises()
 await wrapper.findAll('button').find(button=>button.text()==='使用 xAI 账号登录')!.trigger('click')
 wrapper.unmount();expect(state.call).toHaveBeenCalledWith('intelligence_auth',{operation:'cancel',args:{providerType:'xai_oauth',sessionId:expect.any(String)}})
 resolve({userCode:'LATE',verificationUri:'https://auth.x.ai/device',interval:1});await flushPromises();await vi.advanceTimersByTimeAsync(5000)
 expect(state.call.mock.calls.filter(([,args])=>args.operation==='poll')).toHaveLength(0)
})
