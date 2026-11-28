import {readSecureAIConfig,saveSecureAIConfig} from '@/features/intelligence/secureConfig'
export interface ProviderConfig {apiKey:string;modelId:string;embeddingModelId:string;baseUrl:string}
export function loadProviderConfig(provider:string):ProviderConfig{return {apiKey:'',modelId:'',embeddingModelId:'',baseUrl:'',...readSecureAIConfig()['provider:'+provider]}}
export async function saveProviderConfig(provider:string,fields:Partial<ProviderConfig>,currentDefault:string){const config={...loadProviderConfig(provider),...fields};await saveSecureAIConfig({['provider:'+provider]:config});return {config,shouldSetAsDefault:!currentDefault||currentDefault===provider}}
export async function removeProviderConfig(provider:string){await saveSecureAIConfig({['provider:'+provider]:null})}
