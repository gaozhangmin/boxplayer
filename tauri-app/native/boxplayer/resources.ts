import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import {createGateway,type LanguageModel} from 'ai'
import { createAgentProviderConfig } from './upstream/agent-model'
import type { ResourceType } from './upstream/domain'
import { PanSouResourceProvider } from './upstream/pansou-provider'
import type { ResourceProvider } from './upstream/ports'
import { allowedResourceTypesForKinds, getStorageBrand } from './upstream/storage-brands'
import { TmdbMetadataProvider } from './upstream/tmdb-provider'
import type { BoxPlayerRuntimeConfig } from './boxplayer'
import { modelOverride, requestPanHub } from './runtimeBindings'
import {searchPanHubForWorkflow} from './panHubResourceSearch'

/** boxplayer-ai-api bills agent traffic under this feature (same as the AI search agent). */
const MODEL_FEATURE = 'ai_search'

export function createBoxPlayerModel(config: BoxPlayerRuntimeConfig): LanguageModel {
  const supplied = modelOverride(config)
  if (supplied) return supplied
  if (!config.model) throw new Error('未配置 AI 模型。请在「设置 → AI 模型」中选择 BoxPlayer AI 或填写自己的模型')
  if(config.model.providerName==='ai-gateway'||(config.model as typeof config.model & {apiFormat?:string}).apiFormat==='vercel_gateway')return createGateway({baseURL:'https://boxplayer-ai.local/gateway/v3/ai',apiKey:'native-gateway',fetch})(config.model.modelId)
  const { providerSettings, modelId } = createAgentProviderConfig({ ...config.model })
  const baseFetch = fetch
  const provider = createOpenAICompatible({
    ...providerSettings,
    fetch: Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      if (typeof init?.body !== 'string') return fetch(input, init)
      try {
        return fetch(input, { ...init, body: JSON.stringify({ ...JSON.parse(init.body), feature: MODEL_FEATURE }) })
      } catch {
        return fetch(input, init)
      }
    }, 'preconnect' in baseFetch && typeof baseFetch.preconnect === 'function' ? { preconnect: baseFetch.preconnect.bind(baseFetch) } : {}) as typeof fetch
  })
  return provider(modelId)
}

export function allowedResourceTypesForBrands(storageBrands: string | readonly string[]): ResourceType[] {
  const brands = Array.isArray(storageBrands) ? storageBrands : [storageBrands]
  const seen = new Set<ResourceType>()
  for (const storageBrand of brands) {
    const types: ResourceType[] =
      storageBrand === 'pan115'
        ? ['magnet']
        : allowedResourceTypesForKinds(getStorageBrand(storageBrand).resourceProviderKinds)
    for (const type of types) seen.add(type)
  }
  return [...seen]
}

/**
 * PanSou search through BoxPlayer's own PanSou deployment, filtered to the link types
 * the target drive(s) can transfer. BoxPlayer's 115 login can only offline-download, so
 * 115 share links are hidden from its agent. In multi-drive mode, the union of all
 * configured drive brands is allowed so fallback drives receive compatible candidates.
 */
export function createBoxPlayerResourceProvider(
  config: BoxPlayerRuntimeConfig,
  storageBrands: string | readonly string[],
): ResourceProvider {
  const allowedTypes = allowedResourceTypesForBrands(storageBrands)
  return new PanSouResourceProvider({
    baseURL: config.boxplayerApiBaseURL,
    allowedTypes,
    fetchJson: async (url, init) => {
      if(new URL(url).pathname==='/api/search'){
        const keyword=JSON.parse(init.body).kw
        if(typeof keyword!=='string'||!keyword.trim())throw Error('PanHub检索词无效')
        return searchPanHubForWorkflow(config.boxplayerApiBaseURL,keyword,requestPanHub)
      }
      const result = await requestPanHub({ url, method: init.method, headers: init.headers, body: init.body })
      if (!result.ok) throw new Error(`PanSou search failed with HTTP ${result.status}`)
      return result.data
    }
  })
}

/** TMDB metadata through BoxPlayer's TMDB proxy, so no TMDB key is needed. */
export function createBoxPlayerMetadataProvider(config: BoxPlayerRuntimeConfig): TmdbMetadataProvider {
  return new TmdbMetadataProvider({ accesses: [{ baseURL: `${config.boxplayerApiBaseURL.replace(/\/+$/, '')}/api/tmdb/proxy` }], language: config.metadataLanguage ?? 'zh-CN',fetchJson:async(url,init)=>{const response=await requestPanHub({url,method:init.method,headers:init.headers});if(!response.ok)throw new Error('TMDB元数据请求失败');return response.data} })
}
