import { createGateway, streamText, tool, jsonSchema, type ModelMessage } from 'ai'
import { listProviders, BUILT_IN_MODELS, type GatewayProvider } from '@/features/intelligence/cc-switch/providerConfig'
import { loadSecureAIConfig, readSecureAIConfig } from '@/features/intelligence/secureConfig'
import { intelligenceFetch } from '@/features/intelligence/streamFetch'
import { nativeVercelGateway, usesVercelGateway, VERCEL_NATIVE_BASE } from '@/features/intelligence/vercelGateway'
import Config from '@/features/media/electron/config'
import useSettings from '@/features/media/electron/setting/settingstore'
import { getBoxPlayerAccessToken } from '@/features/media/electron/utils/boxplayerAuth'
import { isPro } from '@/features/media/electron/utils/usageLimit'
import { openWindow } from '@/platform/native'
import type { ActiveModelDescriptor, ByokProviderOption } from '../types'

const BUILT_IN_DEFAULT_MODEL = BUILT_IN_MODELS[0]?.id || 'deepseek/deepseek-v4-pro'
const GATEWAY_CHAT_URL = 'https://boxplayer-ai.local/v1/chat/completions'

export interface AgentToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface AgentGatewayMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_call_id?: string
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
}

export interface AgentCompletedToolCall {
  id: string
  name: string
  argumentsJson: string
}

export interface AgentStreamTurnResult {
  text: string
  toolCalls: AgentCompletedToolCall[]
  modelId: string
  usage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
  }
}

export interface AgentStreamCallbacks {
  onTextDelta?: (delta: string) => void
  onToolCallDetected?: (call: { id: string; name: string }) => void
}

function findMatchingProvider(providers: GatewayProvider[], settingProvider: string): GatewayProvider | undefined {
  return providers.find(
    provider =>
      `cc-switch:${provider.id}` === settingProvider ||
      provider.id === `legacy:${settingProvider}` ||
      provider.id === settingProvider,
  )
}

/**
 * 解析当前生效的模型配置。
 * - BYOK (`cc-switch:*` 或各兼容供应商 / Ollama) 不受 BoxPlayer Pro 门槛限制；
 * - 仅内置 `boxplayer-cloud` 需要有效的 BoxPlayer Pro 权限。
 */
export async function resolveActiveAgentModel(forceReload = false): Promise<ActiveModelDescriptor> {
  const initialConfig = forceReload ? null : readSecureAIConfig()
  let secureConfig: Record<string, any> =
    initialConfig && typeof initialConfig === 'object' ? (initialConfig as Record<string, any>) : {}
  if (forceReload || !Object.keys(secureConfig).length) {
    const loaded = await loadSecureAIConfig().catch(() => null)
    secureConfig = loaded && typeof loaded === 'object' ? (loaded as Record<string, any>) : {}
  }
  const settings = useSettings()
  const rawSettings = (
    secureConfig.settings && typeof secureConfig.settings === 'object' ? secureConfig.settings : {}
  ) as Record<string, unknown>
  const providerSetting = String(
    (forceReload ? rawSettings.apiAIModelProvider : settings.apiAIModelProvider) ||
      rawSettings.apiAIModelProvider ||
      settings.apiAIModelProvider ||
      '',
  ).trim()
  const modelSetting = String(
    (forceReload ? rawSettings.apiAIModelId : settings.apiAIModelId) ||
      rawSettings.apiAIModelId ||
      settings.apiAIModelId ||
      '',
  ).trim()
  const providers = await listProviders().catch(() => [] as GatewayProvider[])
  const availableByokHints = providers
    .filter(provider => Boolean(provider.modelId || provider.baseUrl))
    .map(provider => provider.name)

  const proActive = isPro()
  const builtInSelected = providerSetting === 'boxplayer-cloud' || (!providerSetting && proActive)
  if (builtInSelected) {
    return {
      configured: proActive,
      source: 'boxplayer-cloud',
      providerId: 'boxplayer-cloud',
      label: 'BoxPlayer 内置 AI',
      modelId: modelSetting || BUILT_IN_DEFAULT_MODEL,
      apiFormat: 'openai_chat',
      proRequired: true,
      proSatisfied: proActive,
      explicitCloudBinding: providerSetting === 'boxplayer-cloud',
      reason: proActive ? undefined : 'pro_required',
      availableByokHints,
    }
  }

  if (!providerSetting) {
    return {
      configured: false,
      source: 'none',
      providerId: '',
      label: '未配置模型',
      modelId: '',
      apiFormat: '',
      proRequired: false,
      proSatisfied: true,
      reason: 'unconfigured',
      availableByokHints,
    }
  }

  const matched = findMatchingProvider(providers, providerSetting)
  if (providerSetting.startsWith('cc-switch:') && !matched) {
    return {
      configured: false,
      source: 'none',
      providerId: providerSetting,
      label: '已失效的供应商',
      modelId: modelSetting,
      apiFormat: '',
      proRequired: false,
      proSatisfied: true,
      reason: 'provider_missing',
      availableByokHints,
    }
  }

  const resolvedModel = modelSetting || matched?.modelId || ''
  const apiFormat =
    matched?.apiFormat || (providerSetting === 'ai-gateway' || usesVercelGateway(providerSetting) ? 'vercel_gateway' : 'openai_chat')
  const keyPresent =
    providerSetting === 'ollama' ||
    Boolean(matched?.id) ||
    Boolean(settings.apiAIModelKey) ||
    Boolean(rawSettings.apiAIModelKey)

  const configured = Boolean(resolvedModel && keyPresent)
  return {
    configured,
    source: 'byok',
    providerId: providerSetting,
    label: matched?.name || providerSetting,
    modelId: resolvedModel,
    apiFormat,
    proRequired: false,
    proSatisfied: true,
    reason: configured ? undefined : 'unconfigured',
    availableByokHints,
  }
}

export async function openAiModelSettings(tab: 'providers' | 'add-provider' = 'providers'): Promise<void> {
  await openWindow('settings', tab)
}

/**
 * 列出所有可供 Recipe 或会话单独路由的已保存模型（严禁返回任何 apiKey / 凭据）。
 */
export async function listAvailableByokModels(): Promise<ByokProviderOption[]> {
  const providers = await listProviders().catch(() => [] as GatewayProvider[])
  const options: ByokProviderOption[] = []
  if (isPro()) {
    options.push({
      id: 'boxplayer-cloud',
      providerSetting: 'boxplayer-cloud',
      name: 'BoxPlayer 内置 AI',
      modelId: BUILT_IN_DEFAULT_MODEL,
      apiFormat: 'openai_chat',
      supportsEmbedding: false,
      isCloud: true,
    })
  }
  for (const p of providers) {
    if (!p?.id || (!p.modelId && !p.baseUrl)) continue
    const apiFormat = p.apiFormat || 'openai_chat'
    const providerType = (p as { providerType?: string }).providerType || ''
    const supportsEmbedding =
      (apiFormat === 'openai_chat' || apiFormat === 'openai_responses' || apiFormat === 'vercel_gateway') &&
      providerType !== 'codex_oauth' &&
      providerType !== 'github_copilot' &&
      Boolean((p as { embeddingModelId?: string }).embeddingModelId)
    options.push({
      id: p.id,
      providerSetting: `cc-switch:${p.id}`,
      name: p.name || p.id,
      modelId: p.modelId || '',
      apiFormat,
      supportsEmbedding,
      isCloud: false,
    })
  }
  return options
}

/**
 * 解析支持按 Recipe / 会话临时覆盖的 AI 模型描述符；仅传递受控 `providerOverrideId`，绝不传递 URL 或明文 Key。
 */
export async function resolveAgentModelWithOverride(
  providerOverrideId?: string | null,
  forceReload = false,
): Promise<ActiveModelDescriptor> {
  const trimmed = String(providerOverrideId || '').trim()
  if (!trimmed) {
    return resolveActiveAgentModel(forceReload)
  }
  const providers = await listProviders().catch(() => [] as GatewayProvider[])
  const availableByokHints = providers
    .filter(provider => Boolean(provider.modelId || provider.baseUrl))
    .map(provider => provider.name)

  if (trimmed === 'boxplayer-cloud') {
    const proActive = isPro()
    return {
      configured: proActive,
      source: 'boxplayer-cloud',
      providerId: 'boxplayer-cloud',
      providerOverrideId: 'boxplayer-cloud',
      label: 'BoxPlayer 内置 AI',
      modelId: BUILT_IN_DEFAULT_MODEL,
      apiFormat: 'openai_chat',
      proRequired: true,
      proSatisfied: proActive,
      explicitCloudBinding: true,
      reason: proActive ? undefined : 'pro_required',
      availableByokHints,
    }
  }

  const matched = findMatchingProvider(providers, trimmed)
  if (!matched) {
    return {
      configured: false,
      source: 'none',
      providerId: trimmed,
      providerOverrideId: trimmed,
      label: '已失效的供应商',
      modelId: '',
      apiFormat: '',
      proRequired: false,
      proSatisfied: true,
      reason: 'provider_missing',
      availableByokHints,
    }
  }

  return {
    configured: Boolean(matched.modelId),
    source: 'byok',
    providerId: `cc-switch:${matched.id}`,
    providerOverrideId: matched.id,
    label: matched.name || matched.id,
    modelId: matched.modelId || '',
    apiFormat: matched.apiFormat || 'openai_chat',
    proRequired: false,
    proSatisfied: true,
    reason: matched.modelId ? undefined : 'unconfigured',
    availableByokHints,
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('已取消运行', 'AbortError')
  }
}

function toSdkMessages(messages: AgentGatewayMessage[]): ModelMessage[] {
  const result: ModelMessage[] = []
  for (const msg of messages) {
    if (msg.role === 'system') {
      result.push({ role: 'system', content: msg.content || '' })
    } else if (msg.role === 'user') {
      result.push({ role: 'user', content: msg.content || '' })
    } else if (msg.role === 'assistant') {
      const parts: Array<{ type: 'text'; text: string } | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown }> = []
      if (msg.content) parts.push({ type: 'text', text: msg.content })
      for (const tc of msg.tool_calls || []) {
        let input: unknown = {}
        try {
          input = JSON.parse(tc.function.arguments || '{}')
        } catch {
          input = {}
        }
        parts.push({ type: 'tool-call', toolCallId: tc.id, toolName: tc.function.name, input })
      }
      result.push({ role: 'assistant', content: parts.length ? parts : [{ type: 'text', text: '' }] })
    } else if (msg.role === 'tool' && msg.tool_call_id) {
      result.push({
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: msg.tool_call_id,
            toolName: 'tool',
            output: { type: 'text', value: msg.content || '' },
          },
        ],
      })
    }
  }
  return result
}

async function streamViaVercelGateway(
  descriptor: ActiveModelDescriptor,
  messages: AgentGatewayMessage[],
  tools: AgentToolDefinition[],
  signal?: AbortSignal,
  callbacks?: AgentStreamCallbacks,
): Promise<AgentStreamTurnResult> {
  throwIfAborted(signal)
  const gateway = descriptor.providerOverrideId
    ? createGateway({
        baseURL: VERCEL_NATIVE_BASE,
        apiKey: 'native-gateway',
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const nextHeaders = new Headers(init?.headers)
          nextHeaders.set('X-BoxPlayer-Provider-Id', descriptor.providerOverrideId!)
          return intelligenceFetch(input, { ...init, headers: nextHeaders })
        },
      })
    : nativeVercelGateway()
  const model = gateway(descriptor.modelId)
  const sdkTools = Object.fromEntries(
    tools.map(definition => [
      definition.name,
      tool({
        description: definition.description,
        inputSchema: jsonSchema(definition.parameters as any),
      }),
    ]),
  )

  const response = streamText({
    model,
    messages: toSdkMessages(messages),
    tools: sdkTools,
    abortSignal: signal,
    maxRetries: 0,
  })

  let text = ''
  const toolCalls: AgentCompletedToolCall[] = []
  let usage: AgentStreamTurnResult['usage']

  for await (const part of response.fullStream) {
    throwIfAborted(signal)
    if (part.type === 'text-delta') {
      if (part.text) {
        text += part.text
        callbacks?.onTextDelta?.(part.text)
      }
    } else if (part.type === 'tool-call') {
      const argsJson = JSON.stringify(part.input ?? {})
      const call: AgentCompletedToolCall = {
        id: part.toolCallId || `call_${toolCalls.length + 1}`,
        name: part.toolName,
        argumentsJson: argsJson,
      }
      toolCalls.push(call)
      callbacks?.onToolCallDetected?.({ id: call.id, name: call.name })
    } else if (part.type === 'error') {
      throw new Error(part.error instanceof Error ? part.error.message : String(part.error || 'Vercel AI Gateway 流中断'))
    } else if (part.type === 'finish') {
      usage = {
        promptTokens: part.totalUsage?.inputTokens,
        completionTokens: part.totalUsage?.outputTokens,
        totalTokens: part.totalUsage?.totalTokens,
      }
    }
  }

  throwIfAborted(signal)
  return { text, toolCalls, modelId: descriptor.modelId, usage }
}

function finalizeToolCalls(
  buckets: Map<number, { id: string; name: string; argumentsJson: string }>,
): AgentCompletedToolCall[] {
  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, item]) => ({
      id: item.id || `call_${index + 1}`,
      name: item.name,
      argumentsJson: item.argumentsJson || '{}',
    }))
    .filter(item => item.name.length > 0)
}

async function readGatewayError(response: Response): Promise<string> {
  const raw = await response.text().catch(() => '')
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string }
      const msg = parsed?.error?.message || parsed?.message
      if (msg) return msg
    } catch {
      return raw.slice(0, 240)
    }
  }
  return `AI 网关请求失败（HTTP ${response.status}）`
}

export async function streamAgentGatewayTurn(options: {
  descriptor: ActiveModelDescriptor
  messages: AgentGatewayMessage[]
  tools: AgentToolDefinition[]
  signal?: AbortSignal
  callbacks?: AgentStreamCallbacks
}): Promise<AgentStreamTurnResult> {
  const { descriptor, messages, tools, signal, callbacks } = options
  throwIfAborted(signal)

  if (descriptor.apiFormat === 'vercel_gateway') {
    return streamViaVercelGateway(descriptor, messages, tools, signal, callbacks)
  }

  const requestBody: Record<string, unknown> = {
    model: descriptor.modelId,
    stream: true,
    messages,
  }
  if (descriptor.source === 'boxplayer-cloud') {
    requestBody.feature = 'ai_search'
  }
  if (tools.length > 0) {
    requestBody.tools = tools.map(item => ({
      type: 'function',
      function: {
        name: item.name,
        description: item.description,
        parameters: item.parameters,
      },
    }))
    requestBody.tool_choice = 'auto'
  }

  let endpointUrl = GATEWAY_CHAT_URL
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (descriptor.providerOverrideId) {
    headers['X-BoxPlayer-Provider-Id'] = descriptor.providerOverrideId
  }
  if (descriptor.source === 'boxplayer-cloud' && descriptor.explicitCloudBinding === false) {
    const token = await getBoxPlayerAccessToken()
    endpointUrl = `${Config.BOXPLAYER_AI_API_URL.replace(/\/+$/, '')}/v1/chat/completions`
    headers.Authorization = `Bearer ${token}`
  }

  const response = await intelligenceFetch(endpointUrl, {
    method: 'POST',
    signal,
    headers,
    body: JSON.stringify(requestBody),
  })
  throwIfAborted(signal)

  if (!response.ok) {
    throw new Error(await readGatewayError(response))
  }

  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json') || !response.body) {
    const json = (await response.json()) as any
    throwIfAborted(signal)
    const msg = json?.choices?.[0]?.message
    const text = typeof msg?.content === 'string' ? msg.content : ''
    if (text) callbacks?.onTextDelta?.(text)
    const toolCalls: AgentCompletedToolCall[] = Array.isArray(msg?.tool_calls)
      ? msg.tool_calls
          .map((tc: any, idx: number) => ({
            id: String(tc?.id || `call_${idx + 1}`),
            name: String(tc?.function?.name || ''),
            argumentsJson: typeof tc?.function?.arguments === 'string' ? tc.function.arguments : '{}',
          }))
          .filter((tc: AgentCompletedToolCall) => tc.name.length > 0)
      : []
    for (const tc of toolCalls) callbacks?.onToolCallDetected?.({ id: tc.id, name: tc.name })
    return {
      text,
      toolCalls,
      modelId: descriptor.modelId,
      usage: json?.usage
        ? {
            promptTokens: json.usage.prompt_tokens,
            completionTokens: json.usage.completion_tokens,
            totalTokens: json.usage.total_tokens,
          }
        : undefined,
    }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  let usage: AgentStreamTurnResult['usage']
  const toolBuckets = new Map<number, { id: string; name: string; argumentsJson: string }>()
  const announcedCalls = new Set<number>()

  const processDataPayload = (payload: string) => {
    const trimmed = payload.trim()
    if (!trimmed || trimmed === '[DONE]') return
    let parsed: any
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return
    }
    if (parsed?.error?.message) {
      throw new Error(String(parsed.error.message))
    }
    if (parsed?.usage) {
      usage = {
        promptTokens: parsed.usage.prompt_tokens,
        completionTokens: parsed.usage.completion_tokens,
        totalTokens: parsed.usage.total_tokens,
      }
    }
    const delta = parsed?.choices?.[0]?.delta
    if (!delta) return
    if (typeof delta.content === 'string' && delta.content.length > 0) {
      text += delta.content
      callbacks?.onTextDelta?.(delta.content)
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const index = typeof tc.index === 'number' ? tc.index : 0
        const bucket = toolBuckets.get(index) || { id: '', name: '', argumentsJson: '' }
        if (typeof tc.id === 'string' && tc.id) bucket.id = tc.id
        if (typeof tc.function?.name === 'string' && tc.function.name) bucket.name += tc.function.name
        if (typeof tc.function?.arguments === 'string' && tc.function.arguments) {
          bucket.argumentsJson += tc.function.arguments
        }
        toolBuckets.set(index, bucket)
        if (bucket.name && !announcedCalls.has(index)) {
          announcedCalls.add(index)
          callbacks?.onToolCallDetected?.({ id: bucket.id || `call_${index + 1}`, name: bucket.name })
        }
      }
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    throwIfAborted(signal)
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''
    for (const line of lines) {
      if (line.startsWith('data:')) {
        processDataPayload(line.slice(5))
      }
    }
  }

  if (buffer.startsWith('data:')) {
    processDataPayload(buffer.slice(5))
  }

  throwIfAborted(signal)
  return {
    text,
    toolCalls: finalizeToolCalls(toolBuckets),
    modelId: descriptor.modelId,
    usage,
  }
}
