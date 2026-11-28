import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import {reactive} from 'vue'
import {webcrypto} from 'node:crypto'
const state=vi.hoisted(()=>({rows:[] as any[],settings:{} as any,pro:true,switchModel:vi.fn(),switchBuiltin:vi.fn()}))
vi.mock('@/stores/membership',()=>({useMembershipStore:()=>({selectedId:'native-cloud-account',accounts:[{id:'native-cloud-account',name:'Fixture account'}]})}))
vi.mock('@/features/intelligence/cc-switch/probe',()=>({probeProvider:vi.fn(async()=>[{id:'deepseek-flash'},{id:'deepseek-pro'}])}))
vi.mock('@tauri-apps/api/event',()=>({listen:vi.fn(async()=>()=>{})}))
vi.mock('@/features/media/electron/setting/settingstore',()=>({default:()=>state.settings}))
vi.mock('@/features/media/electron/utils/usageLimit',()=>({isPro:()=>state.pro}))
vi.mock('@/features/intelligence/cc-switch/providerConfig',async()=>{
 const actual=await vi.importActual<any>('@/features/intelligence/cc-switch/providerConfig')
 return {...actual,listProviders:async()=>structuredClone(state.rows),selectProviderModel:(provider:any,model:string)=>state.switchModel(provider,model),selectBuiltInModel:(model:string,accountId:string)=>state.switchBuiltin(model,accountId)}
})
import ProviderManager from '@/features/intelligence/cc-switch/ProviderManager.vue'
beforeEach(()=>{
 const storage=new Map<string,string>()
 vi.stubGlobal('localStorage',{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>storage.set(key,value)})
 vi.stubGlobal('crypto',webcrypto)
 state.pro=true;state.rows=[{id:'fixture',name:'My Provider',baseUrl:'https://fixture.invalid',apiKey:'private-key',modelId:'first-model',modelIds:['first-model','second-model'],embeddingModelId:'',apiFormat:'openai_chat'}]
 state.settings=reactive({apiAIModelProvider:'cc-switch:fixture',apiAIModelId:'first-model',$patch(value:any){Object.assign(this,value)}})
 state.switchModel.mockReset().mockImplementation(async(provider,model)=>({settings:{apiAIModelProvider:'cc-switch:'+provider.id,apiAIModelId:model}}));state.switchBuiltin.mockReset().mockImplementation(async(model)=>({settings:{apiAIModelProvider:'boxplayer-cloud',apiAIModelId:model}}))
})
afterEach(()=>vi.unstubAllGlobals())
it('shows built-in and configured models and switches the model chosen by the user',async()=>{
 const wrapper=mount(ProviderManager,{props:{page:true}});await flushPromises();expect(wrapper.text()).toContain('内置模型');expect(wrapper.text()).toContain('已添加的供应商与模型');expect(wrapper.find('.cc-current-model').text()).toContain('My Provider · first-model');expect(wrapper.text()).not.toContain('private-key')
 await wrapper.find('select[aria-label="My Provider的模型"]').setValue('second-model');const saved=wrapper.findAll('article').find(row=>row.text().includes('My Provider'))!;await saved.findAll('button').find(button=>button.text()==='使用此模型')!.trigger('click');await flushPromises();expect(state.switchModel).toHaveBeenCalledWith(expect.objectContaining({id:'fixture'}),'second-model');expect(wrapper.find('.cc-current-model').text()).toContain('second-model')
 const builtin=wrapper.findAll('article')[0];await builtin.find('button').trigger('click');await flushPromises();expect(state.switchBuiltin).toHaveBeenCalledWith('deepseek/deepseek-v4-pro','native-cloud-account');expect(wrapper.find('.cc-current-model').text()).toContain('BoxPlayer 内置');wrapper.unmount()
})
it('keeps built-in models visible with the existing Pro requirement',async()=>{
 state.pro=false;const wrapper=mount(ProviderManager);await flushPromises();const builtin=wrapper.findAll('article')[0];expect(builtin.text()).toContain('需要 Pro');expect(builtin.find('button').attributes('disabled')).toBeDefined();expect(state.switchBuiltin).not.toHaveBeenCalled();wrapper.unmount()
})

it('shows all fetched models even when the editable field already has a model ID',async()=>{
 const wrapper=mount(ProviderManager,{attachTo:document.body,global:{stubs:{ProviderCatalog:true}}})
 await flushPromises()
 await wrapper.findAll('button').find(button=>button.text()==='添加供应商')!.trigger('click')
 wrapper.getComponent({name:'ProviderCatalog'}).vm.$emit('select',{name:'Fixture',baseUrl:'https://fixture.invalid',modelRoutes:[{upstreamModel:'deepseek-flash'}]})
 await flushPromises()
 await wrapper.findAll('button').find(button=>button.text()==='获取模型')!.trigger('click')
 await flushPromises()
 const model=wrapper.get<HTMLInputElement>('input[aria-label="模型 ID"]')
 expect(model.element.value).toBe('deepseek-flash')
 const picker=wrapper.get('button[aria-label="选择模型"]')
 expect(wrapper.text()).not.toContain('已获取的模型')
 await picker.trigger('click')
 await flushPromises()
 const options=[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
 expect(options.map(option=>option.textContent?.trim())).toEqual(['deepseek-flash','deepseek-pro'])
 options[1]!.click()
 await flushPromises()
 expect(model.element.value).toBe('deepseek-pro')
 await model.setValue('custom-model')
 expect(model.element.value).toBe('custom-model')
 await wrapper.get('input[type="url"]').setValue('https://another.invalid')
 expect(wrapper.find('button[aria-label="选择模型"]').exists()).toBe(false)
 wrapper.unmount()
})

it('restores fetched model IDs after leaving and reopening the provider form',async()=>{
 const preset={name:'Fixture',baseUrl:'https://fixture.invalid',modelRoutes:[{upstreamModel:'deepseek-flash'}]}
 async function openForm(){
  const wrapper=mount(ProviderManager,{global:{stubs:{ProviderCatalog:true}}})
  await wrapper.findAll('button').find(button=>button.text()==='添加供应商')!.trigger('click')
  wrapper.getComponent({name:'ProviderCatalog'}).vm.$emit('select',preset)
  await flushPromises()
  return wrapper
 }
 const first=await openForm()
 await first.findAll('button').find(button=>button.text()==='获取模型')!.trigger('click')
 await vi.waitFor(()=>expect(first.text()).toContain('已获取 2 个模型'))
 first.unmount()
 const reopened=await openForm()
 await vi.waitFor(()=>expect(reopened.find('button[aria-label="选择模型"]').exists()).toBe(true))
 expect(reopened.text()).not.toContain('已获取 2 个模型')
 reopened.unmount()
})
