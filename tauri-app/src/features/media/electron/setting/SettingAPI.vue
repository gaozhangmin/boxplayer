<script setup lang='ts'>
import {intelligenceFetch as fetch} from '@/features/intelligence/streamFetch'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import useSettingStore from './settingstore'
import BpSwitch from '@/components/bp/BpSwitch.vue'
import BpTextField from '@/components/bp/BpTextField.vue'
import { migrateSoleSavedBYOKAsDefault, testAIConnection } from '../utils/bookAI'
import message from '../utils/message'
import { fetchOpenRouterModels } from '../services/ai/providers/OpenRouterProvider'
import type { OpenRouterModelInfo } from '../services/ai/providers/OpenRouterProvider'
import { GATEWAY_MODELS } from '../services/ai/constants'
import { isPro, isLoggedIn as nativeLoggedIn } from '../utils/usageLimit'
import { openExternal } from '../utils/electronhelper'
import { buildProPurchaseUrlForCurrentSession } from '../utils/boxplayerAuth'
import { t } from '../i18n'
import { ChevronDown, ChevronUp } from 'lucide-vue-next'
import { loadProviderConfig, saveProviderConfig, removeProviderConfig } from '../utils/aiProviderConfig'

const tn = (key: Parameters<typeof t>[0], name: string) => t(key).replace('{name}', name)

const settingStore = useSettingStore()
migrateSoleSavedBYOKAsDefault()
const isLoggedIn = ref(false)
try { isLoggedIn.value = nativeLoggedIn() } catch {}

const aiProvider = ref(settingStore.apiAIModelProvider)
const aiKey = ref(settingStore.apiAIModelKey)
const aiModelId = ref(settingStore.apiAIModelId)
const aiBaseUrl = ref(settingStore.apiAIBaseUrl)
const aiEmbeddingModelId = ref(settingStore.apiAIEmbeddingModelId)
const aiSpoilerProtection = ref(settingStore.apiAISpoilerProtection)
const aiMaxContextChunks = ref(settingStore.apiAIMaxContextChunks)
const aiIndexingMode = ref(settingStore.apiAIIndexingMode)
const aiReedyEnabled = ref(settingStore.apiAIReedyEnabled)
const aiReedyRuntime = ref(settingStore.apiAIReedyRuntime)
const aiMediaScrapeEnabled = ref(settingStore.apiAIMediaScrapeEnabled)
const mediaAcquisitionPreferredQuality = ref(settingStore.mediaAcquisitionPreferredQuality)
const mediaAcquisitionFetchSubtitles = ref(settingStore.mediaAcquisitionFetchSubtitles)
const mediaAcquisitionSubtitleLanguage = ref(settingStore.mediaAcquisitionSubtitleLanguage)
const mediaAcquisitionAssrtEnabled = ref(settingStore.mediaAcquisitionAssrtEnabled)
const mediaAcquisitionAssrtToken = ref(settingStore.mediaAcquisitionAssrtToken)
const mediaAcquisitionPatrolTimes = ref(settingStore.mediaAcquisitionPatrolTimes)
const mediaAcquisitionAutoScanHistorical = ref(settingStore.mediaAcquisitionAutoScanHistorical)
const aiFetching = ref(false)
const aiModels = ref<{ id: string; name: string }[]>([])
const aiEmbeddingModels = ref<{ id: string; name: string }[]>([])

const DEFAULT_EMBEDDING_MODELS = [
  { id: 'text-embedding-3-small', name: 'text-embedding-3-small (OpenAI)' },
  { id: 'text-embedding-3-large', name: 'text-embedding-3-large (OpenAI)' },
  { id: 'text-embedding-ada-002', name: 'text-embedding-ada-002 (OpenAI)' },
  { id: 'BAAI/bge-large-zh-v1.5', name: 'bge-large-zh-v1.5 (SiliconFlow)' },
  { id: 'BAAI/bge-m3', name: 'bge-m3 (SiliconFlow)' },
]

const embeddingModelOptions = computed(() => {
  const fetched = aiEmbeddingModels.value.map(m => ({ id: m.id, name: m.name }))
  for (const def of DEFAULT_EMBEDDING_MODELS) {
    if (!fetched.find(f => f.id === def.id)) fetched.push(def)
  }
  return fetched
})
const aiFetchError = ref('')
const aiTestStatus = ref<'idle' | 'testing' | 'success' | 'error'>('idle')
const aiTestMsg = ref('')
const accountIsPro = ref(isPro())
const showAddForm = ref(false)
const providerConfigRevision = ref(0)

const savedProviderConfigs = computed(() => {
  providerConfigRevision.value
  const result: { provider: string; label: string; modelId: string; apiKey: string; baseUrl: string; isDefault: boolean; isBuiltIn?: boolean; locked?: boolean }[] = []
  const currentDefault = settingStore.apiAIModelProvider
  // 内置 AI — 始终显示，非 Pro 用户锁定
  result.push({
    provider: 'boxplayer-cloud',
    label: t('settings.ai.builtIn'),
    modelId: boxPlayerCloudModelOptions[0].id,
    apiKey: '',
    baseUrl: '',
    isDefault: (!currentDefault || currentDefault === 'boxplayer-cloud') && accountIsPro.value,
    isBuiltIn: true,
    locked: !accountIsPro.value,
  })
  // BYOK 已保存的配置
  for (const prov of availableProviders) {
    if (prov.key === 'boxplayer-cloud') continue
    const cfg = loadProviderConfig(prov.key)
    if (cfg.apiKey || cfg.modelId) {
      result.push({ provider: prov.key, label: prov.label, modelId: cfg.modelId, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl, isDefault: prov.key === currentDefault })
    }
  }
  return result
})

const revealedKeys = ref<Set<string>>(new Set())
function toggleRevealKey(provider: string) {
  if (revealedKeys.value.has(provider)) {
    revealedKeys.value.delete(provider)
  } else {
    revealedKeys.value.add(provider)
  }
  revealedKeys.value = new Set(revealedKeys.value)
}
function maskKey(key: string): string {
  if (!key) return ''
  if (key.length <= 8) return '•'.repeat(key.length)
  return key.slice(0, 4) + '•'.repeat(Math.min(key.length - 8, 20)) + key.slice(-4)
}

async function saveCurrentConfig() {
  const v = aiProvider.value
  if (!v) { message.warning(t('settings.ai.selectProviderFirst')); return }
  if (v !== 'ollama' && !aiKey.value) { message.warning(t('settings.ai.enterApiKey')); return }
  if (!aiModelId.value) { message.warning(t('settings.ai.enterModelId')); return }
  let shouldSetAsDefault: boolean
  try {
    const saved = await saveProviderConfig(v, { apiKey: aiKey.value, modelId: aiModelId.value, embeddingModelId: aiEmbeddingModelId.value, baseUrl: aiBaseUrl.value }, settingStore.apiAIModelProvider)
    shouldSetAsDefault = saved.shouldSetAsDefault
    providerConfigRevision.value += 1
  } catch {
    message.error(t('settings.ai.saveFailed'))
    return
  }
  if (shouldSetAsDefault) setAsDefault(v)
  showAddForm.value = false
  aiProvider.value = ''
  if (!shouldSetAsDefault) message.success(tn('settings.ai.configSaved', PROVIDER_INFO[v]?.name || v))
}

async function deleteProviderConfig(provider: string) {
  try {
    await removeProviderConfig(provider)
    providerConfigRevision.value += 1
    if (settingStore.apiAIModelProvider === provider) {
      settingStore.updateStore({ apiAIModelProvider: '', apiAIModelKey: '', apiAIModelId: '', apiAIEmbeddingModelId: '', apiAIBaseUrl: '' })
    }
    message.success(tn('settings.ai.configDeleted', PROVIDER_INFO[provider]?.name || provider))
  } catch {}
}

function setAsDefault(provider: string) {
  if (provider === 'boxplayer-cloud') {
    if (!accountIsPro.value) { message.warning(t('settings.ai.builtInRequiresPro')); return }
    settingStore.updateStore({ apiAIModelProvider: 'boxplayer-cloud', apiAIModelKey: '', apiAIModelId: boxPlayerCloudModelOptions[0].id, apiAIEmbeddingModelId: '', apiAIBaseUrl: '' })
    message.success(t('settings.ai.builtInDefault'))
    return
  }
  const cfg = loadProviderConfig(provider)
  settingStore.updateStore({
    apiAIModelProvider: provider,
    apiAIModelKey: cfg.apiKey,
    apiAIModelId: cfg.modelId,
    apiAIEmbeddingModelId: cfg.embeddingModelId,
    apiAIBaseUrl: cfg.baseUrl || PROVIDER_INFO[provider]?.endpoint || '',
  })
  message.success(tn('settings.ai.setDefaultSuccess', PROVIDER_INFO[provider]?.name || provider))
}

async function handleUpgradeToPro() {
  if (!isLoggedIn.value) {
    try { localStorage.setItem('boxplayer_show_pricing', '1') } catch {}
  }
  try {
    openExternal(await buildProPurchaseUrlForCurrentSession())
  } catch (e: any) { message.error(e?.message || t('settings.upgradeOpening')) }
}

function editProvider(provider: string) {
  aiProvider.value = provider
  showAddForm.value = true
}

function refreshProState() {
  accountIsPro.value = isPro()
  isLoggedIn.value = nativeLoggedIn()
  if (!accountIsPro.value && settingStore.apiAIModelProvider === 'boxplayer-cloud') {
    settingStore.updateStore({ apiAIModelProvider: '', apiAIModelKey: '', apiAIModelId: '', apiAIEmbeddingModelId: '', apiAIBaseUrl: '' })
  }
}

onMounted(() => {
  refreshProState()
  window.addEventListener('storage', refreshProState)
  window.addEventListener('focus', refreshProState)
})

onBeforeUnmount(() => {
  window.removeEventListener('storage', refreshProState)
  window.removeEventListener('focus', refreshProState)
})

watch(aiProvider, (v) => {
  aiModels.value = []; aiEmbeddingModels.value = []; aiFetchError.value = ''
  const cached = loadProviderConfig(v)
  aiKey.value = cached.apiKey
  aiModelId.value = cached.modelId
  aiEmbeddingModelId.value = cached.embeddingModelId
  const info = PROVIDER_INFO[v]
  aiBaseUrl.value = cached.baseUrl || info?.endpoint || ''
})
let connectionTestGeneration = 0
watch([aiProvider, aiKey, aiBaseUrl, aiModelId], () => {
  connectionTestGeneration += 1
  aiTestStatus.value = 'idle'
  aiTestMsg.value = ''
})
watch(aiSpoilerProtection, (v) => settingStore.updateStore({ apiAISpoilerProtection: v }))
watch(aiMaxContextChunks, (v) => settingStore.updateStore({ apiAIMaxContextChunks: v }))
watch(aiIndexingMode, (v) => settingStore.updateStore({ apiAIIndexingMode: v }))
watch(aiReedyEnabled, (v) => settingStore.updateStore({ apiAIReedyEnabled: v }))
watch(aiReedyRuntime, (v) => settingStore.updateStore({ apiAIReedyRuntime: v }))
watch(aiMediaScrapeEnabled, (v) => settingStore.updateStore({ apiAIMediaScrapeEnabled: v }))
watch(mediaAcquisitionPreferredQuality, (v) => settingStore.updateStore({ mediaAcquisitionPreferredQuality: v }))
watch(mediaAcquisitionFetchSubtitles, (v) => settingStore.updateStore({ mediaAcquisitionFetchSubtitles: v }))
watch(mediaAcquisitionSubtitleLanguage, (v) => settingStore.updateStore({ mediaAcquisitionSubtitleLanguage: v }))
watch(mediaAcquisitionAssrtEnabled, (v) => settingStore.updateStore({ mediaAcquisitionAssrtEnabled: v }))
watch(mediaAcquisitionAssrtToken, (v) => settingStore.updateStore({ mediaAcquisitionAssrtToken: v }))
watch(mediaAcquisitionPatrolTimes, (v) => settingStore.updateStore({ mediaAcquisitionPatrolTimes: v }))
watch(mediaAcquisitionAutoScanHistorical, (v) => settingStore.updateStore({ mediaAcquisitionAutoScanHistorical: v }))

const hasAIConfig = computed(() => !!((aiKey.value || aiProvider.value === 'ollama' || aiProvider.value === 'ai-gateway') && aiModelId.value))

const PROVIDER_INFO: Record<string, { name: string; endpoint: string; fetchable: boolean; getKeyUrl?: string }> = {
  'boxplayer-cloud': { name: t('settings.ai.builtIn'), endpoint: '', fetchable: false },
  ollama: { name: 'Ollama (Local)', endpoint: 'http://127.0.0.1:11434', fetchable: true },
  'ai-gateway': { name: 'AI Gateway (Cloud)', endpoint: '', fetchable: false, getKeyUrl: 'https://vercel.com/docs/ai/ai-gateway' },
  openai: { name: 'OpenAI', endpoint: 'https://api.openai.com/v1', fetchable: true },
  deepseek: { name: 'DeepSeek', endpoint: 'https://api.deepseek.com/v1', fetchable: true },
  qwen: { name: 'Qwen', endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1', fetchable: true },
  zhipu: { name: 'Zhipu AI', endpoint: 'https://open.bigmodel.cn/api/paas/v4', fetchable: true },
  moonshot: { name: 'Moonshot AI', endpoint: 'https://api.moonshot.cn/v1', fetchable: true },
  siliconflow: { name: 'SiliconFlow', endpoint: 'https://api.siliconflow.cn/v1', fetchable: true },
  openrouter: { name: 'OpenRouter', endpoint: 'https://openrouter.ai/api/v1', fetchable: true, getKeyUrl: 'https://openrouter.ai/keys' },
  custom: { name: t('settings.ai.customOpenAiCompatible'), endpoint: '', fetchable: false },
}

const availableProviders = [
  { key: 'boxplayer-cloud', label: t('settings.ai.builtIn') },
  { key: 'ollama', label: 'Ollama (Local)' },
  { key: 'ai-gateway', label: 'AI Gateway (Cloud)' },
  { key: 'openai', label: 'OpenAI' },
  { key: 'deepseek', label: 'DeepSeek' },
  { key: 'qwen', label: 'Qwen' },
  { key: 'zhipu', label: 'Zhipu AI' },
  { key: 'moonshot', label: 'Moonshot AI' },
  { key: 'siliconflow', label: 'SiliconFlow' },
  { key: 'openrouter', label: 'OpenRouter' },
  { key: 'custom', label: t('settings.ai.customOpenAiCompatible') },
]

// 下拉框中只显示 BYOK 服务商，内置 AI 通过已保存配置区域管理
const configurableProviders = computed(() => availableProviders.filter(p => p.key !== 'boxplayer-cloud'))

const boxPlayerCloudModelOptions = [
  { id: 'deepseek/deepseek-v4-pro', name: `DeepSeek V4 Pro (${t('settings.ai.builtIn')})` },
]

const gatewayModelOptions = [
  { id: GATEWAY_MODELS.GEMINI_FLASH_LITE, name: 'Gemini 2.5 Flash Lite (Free)' },
  { id: GATEWAY_MODELS.GPT_5_NANO, name: 'GPT-5 Nano' },
  { id: GATEWAY_MODELS.LLAMA_4_SCOUT, name: 'Llama 4 Scout' },
  { id: GATEWAY_MODELS.GROK_4_FAST, name: 'Grok 4.1 Fast' },
  { id: GATEWAY_MODELS.DEEPSEEK_V3, name: 'DeepSeek V3' },
  { id: GATEWAY_MODELS.QWEN_3_235B, name: 'Qwen 3 235B' },
]

watch([aiProvider, aiKey, aiBaseUrl], () => {
  if (aiProvider.value && (aiKey.value || aiProvider.value === 'ollama')) {
    fetchModels()
  }
})

async function fetchModels() {
  if (!aiProvider.value) return
  if (aiProvider.value !== 'ollama' && aiProvider.value !== 'ai-gateway' && !aiKey.value) return

  if (aiProvider.value === 'ai-gateway') {
    aiModels.value = gatewayModelOptions
    aiEmbeddingModels.value = [{ id: 'openai/text-embedding-3-small', name: 'text-embedding-3-small' }]
    aiFetchError.value = ''
    return
  }

  const info = PROVIDER_INFO[aiProvider.value]
  if (!info?.fetchable) return
  const endpoint = aiBaseUrl.value || info.endpoint
  if (!endpoint) return
  aiFetching.value = true
  aiModels.value = []
  aiEmbeddingModels.value = []
  aiFetchError.value = ''

  try {
    if (aiProvider.value === 'ollama') {
      const resp = await fetch(`${endpoint.replace(/\/+$/, '')}/api/tags`)
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = await resp.json()
      const list = (data?.models || []) as { name: string; model?: string }[]
      aiModels.value = list.map((m: any) => ({ id: m.name || m.model, name: m.name || m.model })).sort((a: any, b: any) => a.id.localeCompare(b.id))
      aiEmbeddingModels.value = aiModels.value.filter((m: any) => m.id.includes('embed') || m.id.includes('nomic'))
    } else if (aiProvider.value === 'openrouter') {
      const models = await fetchOpenRouterModels(endpoint, aiKey.value)
      aiModels.value = models.filter((m: any) => !m.id.includes('embed')).map((m: any) => ({ id: m.id, name: m.name || m.id })).slice(0, 50)
      aiEmbeddingModels.value = models.filter((m: any) => m.id.includes('embed')).map((m: any) => ({ id: m.id, name: m.name || m.id })).slice(0, 20)
    } else {
      const headers: Record<string, string> = { Authorization: `Bearer ${aiKey.value}` }
      const resp = await fetch(`${endpoint.replace(/\/+$/, '')}/models`, { headers })
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = await resp.json()
      const list: Array<{ id: string; name?: string }> = data?.data || data?.models || []
      const all = list.map((m: any) => ({ id: m.id, name: m.name || m.id })).sort((a: any, b: any) => a.id.localeCompare(b.id))
      aiModels.value = all.filter((m: any) => !m.id.includes('embed') && !m.id.includes('moderation') && !m.id.includes('dall')).slice(0, 80)
      aiEmbeddingModels.value = all.filter((m: any) => m.id.includes('embed')).slice(0, 20)
    }

    if (!aiModels.value.length) aiFetchError.value = t('settings.ai.noModelsFetched')
  } catch (e: any) {
    aiFetchError.value = e?.message || t('settings.ai.fetchFailed')
  } finally {
    aiFetching.value = false
  }
}

async function runConnectionTest() {
  const generation = ++connectionTestGeneration
  const draft = { providerName: aiProvider.value, apiKey: aiKey.value, modelId: aiModelId.value, endpoint: aiBaseUrl.value }
  aiTestStatus.value = 'testing'; aiTestMsg.value = ''
  try {
    const { ok, message } = await testAIConnection(draft)
    if (generation !== connectionTestGeneration) return
    aiTestStatus.value = ok ? 'success' : 'error'; aiTestMsg.value = message
  } catch (e: any) {
    if (generation !== connectionTestGeneration) return
    aiTestStatus.value = 'error'; aiTestMsg.value = e?.message || t('settings.ai.testFailed')
  }
}
</script>

<template>
  <div class='settingcard'>
    <div class='settinghead'>{{ t('settings.ai.reedySearch') }}</div>
    <div class='settingrow'>
      <span class='ai-reedy-label'>{{ t('settings.ai.enableReedy') }}</span>
      <BpSwitch :aria-label="t('settings.ai.enableReedy')" v-model='aiReedyEnabled' />
      <span class='ai-hint'>{{ t('settings.ai.reedyHint') }}</span>
    </div>
    <div class='settingrow'>
      <span class='ai-reedy-label'>{{ t('settings.ai.spoilerProtection') }}</span>
      <BpSwitch :aria-label="t('settings.ai.spoilerProtection')" v-model='aiSpoilerProtection' />
      <span class='ai-hint'>{{ t('settings.ai.spoilerHint') }}</span>
    </div>
    <div class='settingrow'>
      <span class='ai-reedy-label'>{{ t('settings.ai.contextChunks') }}</span>
      <a-input-number :input-attrs="{ 'aria-label': t('settings.ai.contextChunks') }" v-model:model-value='aiMaxContextChunks' :min='1' :max='12' style='width:90px'>
        <template #plus><ChevronUp :size="12" aria-hidden="true"/><span class="ai-control-name">{{ t('settings.ai.contextChunks') }} +1</span></template>
        <template #minus><ChevronDown :size="12" aria-hidden="true"/><span class="ai-control-name">{{ t('settings.ai.contextChunks') }} −1</span></template>
      </a-input-number>
      <label style='margin-left:24px' for="ai-indexingMode">{{ t('settings.ai.indexingMode') }}</label>
      <select class="ai-native-select" id="ai-indexingMode" :aria-label="t('settings.ai.indexingMode')" v-model='aiIndexingMode' style='width:130px'>
        <option value='on-demand'>{{ t('settings.ai.onDemand') }}</option>
        <option value='background'>{{ t('settings.ai.background') }}</option>
      </select>
    </div>
    <div class='settingrow'>
      <span class='ai-reedy-label'>{{ t('settings.ai.agentRuntime') }}</span>
      <BpSwitch :aria-label="t('settings.ai.agentRuntime')" :model-value="aiReedyRuntime === 'agent'" :disabled='!aiReedyEnabled' @update:model-value="aiReedyRuntime = $event ? 'agent' : 'mvp'" />
      <span class='ai-hint'>{{ aiReedyRuntime === 'agent' ? t('settings.ai.agentModeHint') : t('settings.ai.toolModeHint') }}</span>
    </div>
    <div class='ai-footnote'>{{ t('settings.ai.agentFootnote') }}</div>
  </div>

  <div class='settingcard' data-testid='ai-media-scrape-setting'>
    <div class='settinghead'>{{ t('settings.ai.mediaScraping') }}</div>
    <div class='settingrow'>
      <span class='ai-reedy-label'>{{ t('settings.ai.enableMediaScraping') }}</span>
      <BpSwitch :aria-label="t('settings.ai.enableMediaScraping')" v-model='aiMediaScrapeEnabled' />
      <span class='ai-hint'>{{ t('settings.ai.mediaScrapingHint') }}</span>
    </div>
  </div>

  <div class='settingcard'>
    <div class='settinghead'>{{ t('settings.ai.mediaAcquisitionPrefs') }}</div>
    <div class='settingrow'>
      <label class='ai-reedy-label' for="ai-resourceQuality">{{ t('settings.ai.resourceQuality') }}</label>
      <select class="ai-native-select" id="ai-resourceQuality" :aria-label="t('settings.ai.resourceQuality')" v-model='mediaAcquisitionPreferredQuality' style='width:150px'>
        <option value='auto'>{{ t('settings.ai.qualityAuto') }}</option>
        <option value='2160p'>{{ t('settings.ai.quality4k') }}</option>
        <option value='1080p'>{{ t('settings.ai.quality1080p') }}</option>
        <option value='720p'>{{ t('settings.ai.quality720p') }}</option>
        <option value='480p'>{{ t('settings.ai.quality480p') }}</option>
      </select>
      <span class='ai-hint'>{{ t('settings.ai.resourceQualityHint') }}</span>
    </div>
    <div class='settingrow'>
      <span class='ai-reedy-label'>{{ t('settings.ai.fetchSubtitles') }}</span>
      <BpSwitch :aria-label="t('settings.ai.fetchSubtitles')" v-model='mediaAcquisitionFetchSubtitles' />
      <span class='ai-hint'>{{ t('settings.ai.fetchSubtitlesHint') }}</span>
    </div>
    <div class='settingrow' :class='{ disabled: !mediaAcquisitionFetchSubtitles }'>
      <label class='ai-reedy-label' for="ai-subtitleLanguage">{{ t('settings.ai.subtitleLanguage') }}</label>
      <select class="ai-native-select" id="ai-subtitleLanguage" :aria-label="t('settings.ai.subtitleLanguage')" v-model='mediaAcquisitionSubtitleLanguage' :disabled='!mediaAcquisitionFetchSubtitles' style='width:150px'>
        <option value='zh-CN'>{{ t('settings.ai.langChineseDefault') }}</option>
        <option value='zh-Hant'>{{ t('settings.ai.langTraditionalChinese') }}</option>
        <option value='en'>{{ t('settings.ai.langEnglish') }}</option>
        <option value='ja'>{{ t('settings.ai.langJapanese') }}</option>
        <option value='ko'>{{ t('settings.ai.langKorean') }}</option>
        <option value='auto'>{{ t('settings.ai.langAny') }}</option>
      </select>
      <span class='ai-hint'>{{ t('settings.ai.subtitleLanguageHint') }}</span>
    </div>
    <div class='settingrow'>
      <span class='ai-reedy-label'>{{ t('settings.ai.autoChineseSubtitles') }}</span>
      <BpSwitch :aria-label="t('settings.ai.autoChineseSubtitles')" v-model='mediaAcquisitionAssrtEnabled' :disabled='!mediaAcquisitionFetchSubtitles' />
      <span class='ai-hint'>{{ t('settings.ai.autoChineseSubtitlesHint') }}</span>
    </div>
    <div class='settingrow' :class='{ disabled: !mediaAcquisitionAssrtEnabled || !mediaAcquisitionFetchSubtitles }'>
      <span class='ai-reedy-label'>ASSRT Token</span>
      <BpTextField type="password" aria-label="ASSRT Token" v-model='mediaAcquisitionAssrtToken' :disabled='!mediaAcquisitionAssrtEnabled || !mediaAcquisitionFetchSubtitles' clearable :placeholder="t('settings.ai.assrtTokenPlaceholder')" style='width:320px' />
      <span class='ai-hint'>{{ t('settings.ai.assrtTokenHint') }}</span>
    </div>
    <div class='settingrow'>
      <span class='ai-reedy-label'>{{ t('settings.ai.patrolTimes') }}</span>
      <BpTextField :aria-label="t('settings.ai.patrolTimes')" v-model='mediaAcquisitionPatrolTimes' placeholder='06:00,21:00' style='width:220px' />
      <span class='ai-hint'>{{ t('settings.ai.patrolTimesHint') }}</span>
    </div>
    <div class='settingrow'>
      <span class='ai-reedy-label'>{{ t('settings.ai.autoScanHistorical') }}</span>
      <BpSwitch :aria-label="t('settings.ai.autoScanHistorical')" v-model='mediaAcquisitionAutoScanHistorical' />
      <span class='ai-hint'>{{ t('settings.ai.autoScanHistoricalHint') }}</span>
    </div>
  </div>
</template>

<style scoped>
.ai-control-name{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.ai-native-select{max-width:100%;height:32px;padding:0 8px;border:1px solid var(--color-border-2);border-radius:var(--border-radius-small,4px);background:var(--color-fill-2);color:var(--color-text-1);font:inherit}
.ai-native-select:disabled{color:var(--color-text-3)}
.ai-native-select:focus-visible{outline:2px solid var(--primary);outline-offset:1px}

/* ── empty state ── */
.ai-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 28px 20px;
  text-align: center;
}
.ai-empty-icon {
  color: var(--color-text-4);
  opacity: 0.6;
}
.ai-empty-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--color-text-2);
}
.ai-empty-desc {
  max-width: 420px;
  font-size: 12px;
  color: var(--color-text-4);
  line-height: 1.6;
}

/* ── section label ── */
.ai-section-label {
  font-size: 11px;
  font-weight: 700;
  color: var(--color-text-4);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  margin-top: 12px;
}

/* ── provider cards ── */
.ai-provider-card {
  border: 1px solid var(--color-border-2);
  border-radius: 12px;
  margin-top: 6px;
  overflow: hidden;
}
.ai-provider-card.active {
  border-color: rgba(var(--primary-6), 0.35);
  background: rgba(var(--primary-6), 0.05);
}
.ai-provider-card.locked {
  opacity: 0.6;
  border-style: dashed;
}
.ai-provider-card.locked .ai-provider-name,
.ai-provider-card.locked .ai-provider-model {
  color: var(--color-text-4);
}
.ai-provider-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  min-height: 46px;
}
.ai-provider-info {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}
.ai-provider-name {
  font-size: 14px;
  font-weight: 700;
  color: var(--color-text-1);
  flex-shrink: 0;
}
.ai-provider-model {
  font-size: 12px;
  color: var(--bp-text-secondary);
  font-family: var(--bp-font-mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-provider-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.ai-provider-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.ai-badge-builtin {
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 700;
  color: var(--bp-status-warning);
  background: var(--bp-status-warning-bg);
  border-radius: 999px;
  line-height: 1.3;
  flex-shrink: 0;
}
.ai-badge-key {
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 600;
  color: var(--bp-text-tertiary);
  background: var(--bp-surface-subtle);
  border-radius: 999px;
  line-height: 1.3;
  flex-shrink: 0;
}
.ai-badge-active {
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 700;
  color: var(--bp-brand-primary);
  background: var(--bp-brand-tint);
  border-radius: 999px;
  line-height: 1.3;
  flex-shrink: 0;
}
.ai-badge-locked {
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 700;
  color: var(--bp-status-warning);
  background: var(--bp-status-warning-bg);
  border: 1px solid color-mix(in srgb, var(--bp-status-warning) 30%, transparent);
  border-radius: 999px;
  line-height: 1.3;
  flex-shrink: 0;
}
.ai-btn-upgrade {
  color: var(--bp-status-warning) !important;
  background: var(--bp-status-warning-bg) !important;
  font-weight: 700 !important;
}
.ai-btn-upgrade:hover {
  background: color-mix(in srgb, var(--bp-status-warning) 20%, transparent) !important;
}
.ai-key-preview {
  font-family: var(--bp-font-mono);
  font-size: 11px;
  color: var(--bp-text-tertiary);
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-no-default {
  padding: 10px 0;
  font-size: 12px;
  color: var(--color-text-4);
}

/* ── ghost button ── */
.ai-btn-ghost {
  border: none;
  background: var(--color-fill-3);
  color: var(--color-text-3);
  font-size: 12px;
  padding: 3px 10px;
  border-radius: 8px;
  cursor: pointer;
  font-family: inherit;
  flex-shrink: 0;
  line-height: 1.4;
}
.ai-btn-ghost:hover {
  background: var(--color-fill-4);
  color: var(--color-text-1);
}
.ai-btn-delete {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--color-text-4);
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
}
.ai-btn-delete:hover {
  background: rgba(var(--danger-6), 0.1);
  color: rgb(var(--danger-6));
}

/* ── add button ── */
.ai-add-btn {
  margin-top: 10px;
}

/* ── add form ── */
.ai-add-form {
  margin-top: 14px;
  padding: 16px;
  border: 1px solid var(--color-border-2);
  border-radius: 12px;
  background: var(--color-fill-1);
}
.ai-add-form-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.ai-subhead {
  font-size: 13px;
  font-weight: 700;
  color: var(--color-text-2);
}
.ai-form-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--color-border);
}

/* ── field layout ── */
.ai-field-label {
  display: inline-block;
  flex: 0 0 82px;
  font-size: 13px;
  color: var(--color-text-2);
  line-height: 32px;
  flex-shrink: 0;
}
.ai-field-control {
  flex: 1;
  min-width: 0;
}
.ai-input-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.ai-input-row > :first-child { flex: 1; min-width: 0; }
.ai-field-error {
  display: block;
  margin-top: 4px;
  color: rgb(var(--danger-6));
  font-size: 11px;
  line-height: 1.4;
}
.ai-field-help {
  display: flex;
  align-items: flex-start;
  color: var(--color-text-4);
  font-size: 11px;
  line-height: 1.5;
  margin-top: 4px;
}
.ai-field-help .ai-field-label {
  line-height: inherit;
  padding-top: 0;
}

/* ── reedy ── */
.ai-reedy-label {
  display: inline-block;
  min-width: 88px;
  flex-shrink: 0;
}
.ai-hint {
  color: var(--color-text-3);
  font-size: 12px;
  line-height: 1.5;
}
.ai-footnote {
  color: var(--color-text-4);
  font-size: 11px;
  line-height: 1.5;
  margin-top: 2px;
  padding-left: 96px;
}
.settingrow.disabled { opacity: 0.55; }

/* ── misc ── */
.ai-getkey-link {
  color: rgb(var(--primary-6));
  font-size: 12px;
  text-decoration: none;
  white-space: nowrap;
  flex-shrink: 0;
}
.ai-getkey-link:hover { text-decoration: underline; }
.ai-provider-list { }
.ai-test-success { color: rgb(var(--green-6)); font-size: 13px; font-weight: 600; }
.ai-test-error   { color: rgb(var(--danger-6)); font-size: 13px; }
</style>
