import {loadSecureAIConfig,mutateSecureAIConfig} from '../secureConfig'
export interface GatewayProvider{id:string;name:string;baseUrl:string;apiKey:string;modelId:string;modelIds?:string[];embeddingModelId:string;apiFormat:string;presetName?:string;icon?:string;providerType?:string;authBinding?:{providerType:string;accountId:string}}
export const BUILT_IN_MODELS=[{id:'deepseek/deepseek-v4-pro',name:'DeepSeek V4 Pro'}] as const
export function configuredModels(provider:GatewayProvider){return [...new Set([provider.modelId,...(provider.modelIds||[])].filter(Boolean))]}
export function selectBuiltInModel(modelId:string,accountId?:string){if(!BUILT_IN_MODELS.some(model=>model.id===modelId))return Promise.reject(Error('内置模型不可用'));return mutateSecureAIConfig(current=>({...current,settings:{...current.settings,apiAIModelProvider:'boxplayer-cloud',apiAICloudAccountId:accountId||current.settings?.apiAICloudAccountId||'',apiAIModelId:modelId,apiAIBaseUrl:'',apiAIModelKey:'',apiAIEmbeddingModelId:''}}))}
const ENDPOINTS:Record<string,string>={'ai-gateway':'https://ai-gateway.vercel.sh/v3/ai',openai:'https://api.openai.com/v1',deepseek:'https://api.deepseek.com/v1',qwen:'https://dashscope.aliyuncs.com/compatible-mode/v1',zhipu:'https://open.bigmodel.cn/api/paas/v4',moonshot:'https://api.moonshot.cn/v1',siliconflow:'https://api.siliconflow.cn/v1',openrouter:'https://openrouter.ai/api/v1',ollama:'http://127.0.0.1:11434/v1'}
export function providersFrom(config:Record<string,any>):GatewayProvider[]{
 const result:GatewayProvider[]=Array.isArray(config['cc-switch:providers'])?structuredClone(config['cc-switch:providers']):[]
 for(const [key,value]of Object.entries(config)){
  if(!key.startsWith('provider:')||!value||typeof value!=='object')continue
  const provider=key.slice(9),data=value as Record<string,string>;if(!data.modelId&&!data.apiKey)continue
  const id='legacy:'+provider;if(result.some(item=>item.id===id))continue
  result.push({id,name:provider,baseUrl:data.baseUrl||ENDPOINTS[provider]||'',apiKey:data.apiKey||'',modelId:data.modelId||'',embeddingModelId:data.embeddingModelId||'',apiFormat:provider==='ai-gateway'?'vercel_gateway':'openai_chat'})
 }
 const settings=config.settings||{},id=settings.apiAIModelProvider
 if(id&&!id.startsWith('cc-switch:')&&id!=='boxplayer-cloud'&&!result.some(item=>item.id==='legacy:'+id))result.push({id:'legacy:'+id,name:id,baseUrl:settings.apiAIBaseUrl||ENDPOINTS[id]||'',apiKey:settings.apiAIModelKey||'',modelId:settings.apiAIModelId||'',embeddingModelId:settings.apiAIEmbeddingModelId||'',apiFormat:id==='ai-gateway'?'vercel_gateway':'openai_chat'})
 return result
}
function defaultSettings(provider:GatewayProvider){return {apiAIModelProvider:'cc-switch:'+provider.id,apiAIBaseUrl:'https://boxplayer-ai.local/v1',apiAIModelKey:'native-gateway',apiAIModelId:provider.modelId,apiAIEmbeddingModelId:provider.embeddingModelId}}
export async function listProviders(){return providersFrom(await loadSecureAIConfig())}
export async function upsertProvider(provider:GatewayProvider,activate=true){return mutateSecureAIConfig(current=>{
 const items=providersFrom(current).filter(item=>item.id!==provider.id);items.push(structuredClone(provider));
 return {...current,'cc-switch:providers':items,...(activate?{settings:{...current.settings,...defaultSettings(provider)}}:{})}
})}
export async function selectProvider(provider:GatewayProvider){return mutateSecureAIConfig(current=>{
 const found=providersFrom(current).find(item=>item.id===provider.id);if(!found)throw Error('供应商已在其他窗口移除，请刷新')
 return {...current,'cc-switch:providers':providersFrom(current),settings:{...current.settings,...defaultSettings(found)}}
})}
export async function selectProviderModel(provider:GatewayProvider,modelId:string){return mutateSecureAIConfig(current=>{
 const items=providersFrom(current),found=items.find(item=>item.id===provider.id);if(!found)throw Error('供应商已在其他窗口移除，请刷新')
 if(!configuredModels(found).includes(modelId))throw Error('模型配置已变化，请刷新后重试')
 found.modelId=modelId;return {...current,'cc-switch:providers':items,settings:{...current.settings,...defaultSettings(found)}}
})}
export async function deleteProvider(provider:GatewayProvider){return mutateSecureAIConfig(current=>{
 const items=providersFrom(current).filter(item=>item.id!==provider.id),active=current.settings?.apiAIModelProvider
 const patch:Record<string,unknown>={...current,'cc-switch:providers':items}
 if(provider.id.startsWith('legacy:'))patch['provider:'+provider.id.slice(7)]=null
 if(active==='cc-switch:'+provider.id||active===provider.id.replace(/^legacy:/,''))patch.settings={...current.settings,apiAIModelProvider:'',apiAIBaseUrl:'',apiAIModelKey:'',apiAIModelId:'',apiAIEmbeddingModelId:''}
 return patch
})}
