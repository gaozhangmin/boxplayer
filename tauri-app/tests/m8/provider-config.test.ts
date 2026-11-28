import {beforeEach,expect,it,vi} from 'vitest'
const state=vi.hoisted(()=>({config:{} as Record<string,any>,conflict:false,calls:[] as any[]}))
vi.mock('@/platform/native',()=>({nativeCall:vi.fn(async(command:string,args:any)=>{
 state.calls.push({command,args:structuredClone(args)})
 if(command!=='intelligence_config')return undefined
 if(args.operation==='get')return structuredClone(state.config)
 if(state.conflict){state.conflict=false;state.config={...state.config,_revision:2,'cc-switch:providers':[...(state.config['cc-switch:providers']||[]),{id:'other',name:'Other',baseUrl:'https://other.invalid',apiKey:'other-key',modelId:'other-model',embeddingModelId:'',apiFormat:'openai_chat'}]};throw {code:'INTELLIGENCE_CONFIG_CONFLICT'}}
 expect(args.data._revision||0).toBe(state.config._revision||0)
 state.config={...structuredClone(args.data),_revision:(state.config._revision||0)+1};return structuredClone(state.config)
})}))
vi.mock('@tauri-apps/api/event',()=>({emit:vi.fn(async()=>{})}))
import {providersFrom,upsertProvider,selectProvider,selectProviderModel,selectBuiltInModel,BUILT_IN_MODELS,deleteProvider} from '@/features/intelligence/cc-switch/providerConfig'
import {usesVercelGateway} from '@/features/intelligence/vercelGateway'
const provider={id:'fixture',name:'Fixture',baseUrl:'https://api.invalid/v1',apiKey:'fixture-key',modelId:'fixture-model',embeddingModelId:'embed',apiFormat:'openai_chat'}
beforeEach(()=>{state.config={_revision:0,settings:{mediaAcquisitionPatrolTimes:'21:00'}};state.calls=[];state.conflict=false})
it('preserves the legacy Vercel SDK protocol and key when migrating and switching models',async()=>{
 state.config.settings={apiAIModelProvider:'ai-gateway',apiAIModelId:'fixture/model',apiAIModelKey:'legacy-key'}
 const legacy=providersFrom(state.config)[0];expect(legacy).toMatchObject({id:'legacy:ai-gateway',baseUrl:'https://ai-gateway.vercel.sh/v3/ai',apiFormat:'vercel_gateway'})
 expect(usesVercelGateway('ai-gateway')).toBe(true)
 const next=await selectProvider(legacy);expect(next['cc-switch:providers'][0].apiKey).toBe('legacy-key');expect(next.settings.apiAIModelKey).toBe('native-gateway');expect(usesVercelGateway(next.settings.apiAIModelProvider)).toBe(true)
 await upsertProvider(provider);expect(usesVercelGateway('cc-switch:fixture')).toBe(false);expect(usesVercelGateway('cc-switch:missing')).toBe(false)
 expect(providersFrom({'provider:ai-gateway':{apiKey:'old-key',modelId:'fixture/model'}})[0].apiFormat).toBe('vercel_gateway')
})
it('switches saved models and built-in models atomically while retaining configured providers',async()=>{
 const configured={...provider,modelIds:['fixture-model','second-model']};await upsertProvider(configured)
 const selected=await selectProviderModel(configured,'second-model');expect(selected.settings).toMatchObject({apiAIModelProvider:'cc-switch:fixture',apiAIModelId:'second-model',apiAIModelKey:'native-gateway'});expect(selected['cc-switch:providers'][0].apiKey).toBe('fixture-key')
 await expect(selectProviderModel(configured,'removed-model')).rejects.toThrow('模型配置已变化')
 const builtin=await selectBuiltInModel(BUILT_IN_MODELS[0].id,'native-cloud-account');expect(builtin.settings).toMatchObject({apiAIModelProvider:'boxplayer-cloud',apiAICloudAccountId:'native-cloud-account',apiAIModelId:BUILT_IN_MODELS[0].id,apiAIModelKey:'',apiAIBaseUrl:'',mediaAcquisitionPatrolTimes:'21:00'});expect(builtin['cc-switch:providers'][0].apiKey).toBe('fixture-key')
 const restored=await selectProviderModel(configured,'fixture-model');expect(restored.settings.apiAIModelProvider).toBe('cc-switch:fixture');await expect(selectBuiltInModel('unknown')).rejects.toThrow('内置模型不可用')
})
it('projects legacy configured and selected models without writing or losing keys',()=>{
 const config={settings:{apiAIModelProvider:'deepseek',apiAIModelKey:'legacy-key',apiAIModelId:'legacy-model'},'provider:openai':{apiKey:'openai-key',modelId:'gpt-fixture',embeddingModelId:'embed'}}
 const rows=providersFrom(config)
 expect(rows).toContainEqual(expect.objectContaining({id:'legacy:deepseek',apiKey:'legacy-key',baseUrl:'https://api.deepseek.com/v1'}))
 expect(rows).toContainEqual(expect.objectContaining({id:'legacy:openai',apiKey:'openai-key',embeddingModelId:'embed'}))
 expect(state.calls).toHaveLength(0)
})
it('reapplies provider mutation after conflict and atomically selects default without overwriting another window',async()=>{
 state.conflict=true
 const config=await upsertProvider(provider)
 expect(config['cc-switch:providers'].map((item:any)=>item.id)).toEqual(['other','fixture'])
 expect(config.settings).toMatchObject({mediaAcquisitionPatrolTimes:'21:00',apiAIModelProvider:'cc-switch:fixture',apiAIModelKey:'native-gateway',apiAIEmbeddingModelId:'embed'})
 expect(state.calls.filter(call=>call.args.operation==='put')).toHaveLength(2)
})
it('rejects activation of a removed provider and removes the active legacy provider without it reappearing',async()=>{
 await expect(selectProvider(provider)).rejects.toThrow('其他窗口移除')
 state.config={_revision:0,'provider:deepseek':{apiKey:'legacy-key',modelId:'legacy-model'},settings:{apiAIModelProvider:'deepseek',apiAIModelKey:'legacy-key',apiAIModelId:'legacy-model',mediaAcquisitionPatrolTimes:'21:00'}}
 const legacy=providersFrom(state.config)[0],next=await deleteProvider(legacy)
 expect(providersFrom(next)).toHaveLength(0);expect(next.settings.apiAIModelProvider).toBe('');expect(next.settings.apiAIModelKey).toBe('');expect(next.settings.mediaAcquisitionPatrolTimes).toBe('21:00')
})
