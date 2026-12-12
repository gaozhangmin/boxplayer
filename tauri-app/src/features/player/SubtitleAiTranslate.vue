<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Crown, RotateCw, Trash2 } from 'lucide-vue-next'
import BpSwitch from '@/components/bp/BpSwitch.vue'
import {
  defaultPlaybackPreferences,
  type PlaybackPreferences,
  type PlayerSnapshot,
  type SubtitleAiStatus,
  type SubtitleTranslationMode,
  type SubtitleTranslationResult,
} from '@/platform/contracts'
import { asAppError, isNative, nativeCall, openWebsite, openWindow, playerControl } from '@/platform/native'
import { useSettingsStore } from '@/stores/settings'
import { timelineArgument } from './timelineTarget'

const props = defineProps<{ snapshot: PlayerSnapshot }>()

const settings = useSettingsStore()
const prefs = computed(() => ({ ...defaultPlaybackPreferences(), ...settings.value.playbackPreferences }))
const aiEnabled = computed(() => prefs.value.aiSubtitleEnabled ?? false)
const targetLang = computed(() => prefs.value.aiSubtitleTargetLang ?? '')
const persistedMode = computed<SubtitleTranslationMode>(() => prefs.value.aiSubtitleMode ?? 'bilingual')
const translatedOnTop = computed(() => prefs.value.aiSubtitleTranslatedOnTop ?? true)

const busy = ref(false)
const localError = ref('')
const localSkippedMessage = ref('')
const localStatusMessage = ref('')
const proPrompt = ref<{ visible: boolean; signedIn: boolean; message: string }>({
  visible: false,
  signedIn: true,
  message: '',
})
const aiStatus = ref<SubtitleAiStatus | null>(null)

const defaultSubtitleLangLabel = computed(() => {
  const raw = (prefs.value.subtitleLanguage || settings.value.metadataLanguage || 'zh-CN').toLowerCase()
  if (raw.startsWith('zh-hant') || raw === 'zh-tw' || raw === 'zh-hk') return '繁體中文'
  if (raw.startsWith('zh') || raw === 'chi' || raw === 'zho') return '简体中文'
  if (raw.startsWith('en') || raw === 'eng') return '英语'
  if (raw.startsWith('ja') || raw === 'jpn') return '日语'
  if (raw.startsWith('ko') || raw === 'kor') return '韩语'
  if (raw.startsWith('fr') || raw === 'fre' || raw === 'fra') return '法语'
  if (raw.startsWith('de') || raw === 'ger' || raw === 'deu') return '德语'
  if (raw.startsWith('es') || raw === 'spa') return '西班牙语'
  if (raw.startsWith('ru') || raw === 'rus') return '俄语'
  return '简体中文'
})

const targetLanguages = computed(() => [
  { value: '', label: `跟随默认（${defaultSubtitleLangLabel.value}）` },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'en-US', label: 'English' },
  { value: 'ja-JP', label: '日本語' },
  { value: 'ko-KR', label: '한국어' },
  { value: 'fr-FR', label: 'Français' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'es-ES', label: 'Español' },
  { value: 'ru-RU', label: 'Русский' },
])

const modes: Array<{ value: SubtitleTranslationMode; label: string }> = [
  { value: 'bilingual', label: '双语（译文+原文）' },
  { value: 'translatedOnly', label: '仅译文' },
  { value: 'originalOnly', label: '仅原文' },
]

const translation = computed(() => props.snapshot.subtitleTranslation ?? null)
const secondaryId = computed(() => props.snapshot.captions?.secondaryId ?? -1)
const primaryTrackId = computed(() => {
  const tracks = props.snapshot.tracks.filter(track => track.kind === 'sub')
  const selected = tracks.find(track => track.selected && track.id !== secondaryId.value)
  return selected?.id ?? null
})
const isRunning = computed(
  () => busy.value || translation.value?.status === 'extracting' || translation.value?.status === 'translating',
)
const isReady = computed(
  () =>
    translation.value?.status === 'ready' &&
    translation.value.bilingualTrackId != null &&
    translation.value.translatedTrackId != null,
)
const activeMode = computed<SubtitleTranslationMode>(
  () => (isReady.value ? translation.value?.mode : null) ?? persistedMode.value,
)
const progressPercent = computed(() => {
  const total = translation.value?.totalCues ?? 0
  const done = translation.value?.completedCues ?? 0
  if (total <= 0) return 0
  return Math.min(100, Math.round((done / total) * 100))
})
const progressText = computed(() => {
  const tr = translation.value
  if (!tr) return busy.value ? '正在准备 AI 翻译…' : ''
  if (tr.status === 'extracting') return '正在提取字幕内容…'
  if (tr.status === 'translating') {
    if (tr.totalCues > 0) {
      return `AI 翻译中 ${tr.completedCues}/${tr.totalCues} (${progressPercent.value}%)`
    }
    return 'AI 翻译中…'
  }
  return ''
})
const statusError = computed(() => {
  if (proPrompt.value.visible) return ''
  if (localError.value) return localError.value
  if (translation.value?.status === 'error' && !translation.value.proRequired) {
    return translation.value.error || 'AI 字幕翻译失败'
  }
  return ''
})

async function refreshAiStatus() {
  if (!isNative()) return
  try {
    const status = await nativeCall<SubtitleAiStatus | undefined>('player_subtitle_ai_status')
    if (status && typeof status.isPro === 'boolean') {
      aiStatus.value = status
    }
  } catch {
    // Optional preflight: backend still enforces strict Pro entitlement on translate.
  }
}

onMounted(() => {
  void refreshAiStatus()
})

watch(
  () => [props.snapshot.sessionId, props.snapshot.itemId],
  () => {
    localError.value = ''
    localSkippedMessage.value = ''
    localStatusMessage.value = ''
    proPrompt.value = { visible: false, signedIn: true, message: '' }
    void refreshAiStatus()
  },
)

watch(
  () => translation.value,
  next => {
    if (next?.proRequired) {
      proPrompt.value = {
        visible: true,
        signedIn: aiStatus.value?.signedIn ?? !String(next.error || '').includes('请先登录'),
        message: next.error || 'AI 字幕翻译需要 BoxPlayer Pro 会员',
      }
    }
  },
)

async function saveAiPref(patch: Partial<PlaybackPreferences>) {
  await settings.save({ playbackPreferences: patch })
}

async function toggleEnabled(next: boolean) {
  localError.value = ''
  localSkippedMessage.value = ''
  localStatusMessage.value = ''
  proPrompt.value = { visible: false, signedIn: true, message: '' }

  if (!next) {
    await saveAiPref({ aiSubtitleEnabled: false })
    const origId = translation.value?.originalTrackId
    const isUsingTranslated = primaryTrackId.value != null &&
      (primaryTrackId.value === translation.value?.bilingualTrackId ||
        primaryTrackId.value === translation.value?.translatedTrackId)
    if (isUsingTranslated && origId != null) {
      await playerControl(props.snapshot.sessionId, 'subtitle', undefined, origId, props.snapshot).catch(() => undefined)
    }
    return
  }

  await refreshAiStatus()
  if (aiStatus.value && !aiStatus.value.isPro) {
    proPrompt.value = {
      visible: true,
      signedIn: aiStatus.value.signedIn,
      message: aiStatus.value.signedIn
        ? 'AI 字幕翻译为 BoxPlayer Pro 专属功能，请升级 Pro 后使用'
        : 'AI 字幕翻译为 BoxPlayer Pro 专属功能，请先登录 BoxPlayer 账号',
    }
    return
  }

  const ok = await translateSubtitle(false, targetLang.value)
  if (ok) {
    await saveAiPref({ aiSubtitleEnabled: true })
  }
}

async function onTargetLangChange(event: Event) {
  const nextLang = (event.target as HTMLSelectElement).value
  await saveAiPref({ aiSubtitleTargetLang: nextLang })
  if (aiEnabled.value && primaryTrackId.value != null) {
    await translateSubtitle(false, nextLang)
  }
}

async function translateSubtitle(force = false, langOverride?: string): Promise<boolean> {
  if (isRunning.value) return false
  const target = props.snapshot
  busy.value = true
  localError.value = ''
  localSkippedMessage.value = ''
  localStatusMessage.value = ''
  proPrompt.value = { visible: false, signedIn: true, message: '' }

  try {
    const chosenLang = langOverride ?? targetLang.value
    const result = await nativeCall<SubtitleTranslationResult | undefined>('player_translate_subtitle', {
      sessionId: target.sessionId,
      trackId: primaryTrackId.value,
      targetLang: chosenLang || null,
      mode: activeMode.value,
      force,
      ...timelineArgument(target.timelineRevision),
    })
    if (target.sessionId !== props.snapshot.sessionId) return false
    if (result?.status === 'skipped' && result.reason === 'same_language') {
      localSkippedMessage.value = `当前字幕已是目标语言（${result.targetLang}），无需翻译`
    }
    return true
  } catch (cause) {
    if (target.sessionId !== props.snapshot.sessionId) return false
    const appErr = asAppError(cause)
    if (appErr.code === 'PRO_REQUIRED') {
      const signedIn = aiStatus.value?.signedIn ?? !appErr.message.includes('请先登录')
      proPrompt.value = {
        visible: true,
        signedIn,
        message: appErr.message,
      }
      if (aiEnabled.value) {
        void saveAiPref({ aiSubtitleEnabled: false })
      }
      return false
    }
    localError.value = appErr.message
    return true
  } finally {
    if (target.sessionId === props.snapshot.sessionId) busy.value = false
  }
}

async function switchMode(mode: SubtitleTranslationMode) {
  await saveAiPref({ aiSubtitleMode: mode })
  if (isRunning.value || !isReady.value) return
  const target = props.snapshot
  localError.value = ''
  try {
    await nativeCall('player_set_subtitle_translation_mode', {
      sessionId: target.sessionId,
      mode,
      ...timelineArgument(target.timelineRevision),
    })
  } catch (cause) {
    if (target.sessionId === props.snapshot.sessionId) {
      localError.value = asAppError(cause).message
    }
  }
}

async function toggleTranslatedOnTop(next: boolean) {
  await saveAiPref({ aiSubtitleTranslatedOnTop: next })
  if (isRunning.value || !isReady.value) return
  const target = props.snapshot
  localError.value = ''
  try {
    await nativeCall('player_set_subtitle_translation_mode', {
      sessionId: target.sessionId,
      mode: activeMode.value,
      translatedOnTop: next,
      ...timelineArgument(target.timelineRevision),
    })
  } catch (cause) {
    if (target.sessionId === props.snapshot.sessionId) {
      localError.value = asAppError(cause).message
    }
  }
}

async function cancelTranslation() {
  const target = props.snapshot
  busy.value = false
  localError.value = ''
  await nativeCall('player_cancel_subtitle_translation', {
    sessionId: target.sessionId,
  }).catch(() => undefined)
}

async function clearTranslationCache() {
  const target = props.snapshot
  localError.value = ''
  try {
    await nativeCall('player_clear_subtitle_translation', {
      sessionId: target.sessionId,
      ...timelineArgument(target.timelineRevision),
    })
    localStatusMessage.value = '已清除当前翻译缓存'
  } catch (cause) {
    if (target.sessionId === props.snapshot.sessionId) {
      localError.value = asAppError(cause).message
    }
  }
}

function openSignIn() {
  void openWindow('settings', 'account').catch(() => openWebsite('pro'))
}

function openUpgradePro() {
  void openWebsite('desktop-pro').catch(() => openWebsite('pro'))
}
</script>

<template>
  <div class="ai-subtitle-controls" data-testid="ai-subtitle-controls">
    <label class="ai-subtitle-switch-row">
      <span class="ai-subtitle-title">
        <span>自动翻译字幕</span>
        <span class="ai-subtitle-pro-badge" title="BoxPlayer Pro">
          <Crown :size="11" />
          Pro
        </span>
      </span>
      <BpSwitch
        :model-value="aiEnabled"
        aria-label="自动翻译字幕"
        data-testid="ai-subtitle-toggle"
        :disabled="busy || snapshot.state === 'loading'"
        @update:model-value="toggleEnabled($event)"
      />
    </label>

    <div v-if="isRunning && progressText" class="ai-subtitle-progress" role="status" data-testid="ai-subtitle-progress">
      <div class="ai-subtitle-progress-header">
        <span>{{ progressText }}</span>
        <button
          type="button"
          class="ai-subtitle-link-btn"
          data-testid="ai-subtitle-cancel-btn"
          @click="cancelTranslation"
        >
          取消
        </button>
      </div>
      <progress v-if="translation && translation.totalCues > 0" :value="translation.completedCues" :max="translation.totalCues" />
    </div>

    <div v-if="proPrompt.visible" class="ai-subtitle-pro-prompt" role="alert" data-testid="ai-subtitle-pro-prompt">
      <p>{{ proPrompt.message }}</p>
      <div class="ai-subtitle-pro-actions">
        <button v-if="!proPrompt.signedIn" type="button" @click="openSignIn">登录账号</button>
        <button type="button" class="primary" @click="openUpgradePro">升级 BoxPlayer Pro</button>
      </div>
    </div>

    <div v-else-if="statusError" class="ai-subtitle-hint" role="alert" data-testid="ai-subtitle-error">
      <span class="ai-subtitle-error">{{ statusError }}</span>
      <button type="button" class="ai-subtitle-force-btn" @click="translateSubtitle(true)">
        <RotateCw :size="11" />
        重试
      </button>
    </div>

    <div v-else-if="localSkippedMessage || translation?.status === 'skipped'" class="ai-subtitle-hint" role="status" data-testid="ai-subtitle-skipped">
      <span>{{ localSkippedMessage || translation?.error }}</span>
      <button type="button" class="ai-subtitle-force-btn" @click="translateSubtitle(true)">仍要翻译</button>
    </div>

    <div v-else-if="localStatusMessage" class="ai-subtitle-hint" role="status" data-testid="ai-subtitle-status">
      <span>{{ localStatusMessage }}</span>
    </div>

    <div v-else-if="aiEnabled && isReady && !isRunning" class="ai-subtitle-hint" role="status" data-testid="ai-subtitle-ready">
      <span>已应用 AI 字幕翻译</span>
      <span class="ai-subtitle-actions-inline">
        <button
          type="button"
          class="ai-subtitle-force-btn"
          data-testid="ai-subtitle-retranslate-btn"
          title="重新翻译"
          @click="translateSubtitle(true)"
        >
          <RotateCw :size="11" />
          重新翻译
        </button>
        <button
          type="button"
          class="ai-subtitle-force-btn"
          data-testid="ai-subtitle-clear-btn"
          title="清除翻译缓存"
          @click="clearTranslationCache"
        >
          <Trash2 :size="11" />
          清除缓存
        </button>
      </span>
    </div>

    <div class="ai-subtitle-mode-block">
      <span class="ai-subtitle-section-label">显示模式</span>
      <div class="ai-subtitle-modes" role="group" aria-label="显示模式" data-testid="ai-subtitle-mode-group">
        <button
          v-for="m in modes"
          :key="m.value"
          type="button"
          :aria-pressed="activeMode === m.value"
          :data-mode="m.value"
          @click="switchMode(m.value)"
        >
          {{ m.label }}
        </button>
      </div>
    </div>

    <label v-if="activeMode === 'bilingual'" class="ai-subtitle-switch-row" data-testid="ai-subtitle-top-row">
      <span>译文显示在上方</span>
      <BpSwitch
        :model-value="translatedOnTop"
        aria-label="译文显示在上方"
        data-testid="ai-subtitle-translated-on-top"
        :disabled="isRunning"
        @update:model-value="toggleTranslatedOnTop($event)"
      />
    </label>

    <div class="ai-subtitle-setting-row">
      <span>目标语言</span>
      <select
        :value="targetLang"
        aria-label="目标语言"
        data-testid="ai-subtitle-target-lang"
        class="ai-subtitle-lang-select"
        :disabled="isRunning"
        @change="onTargetLangChange"
      >
        <option v-for="lang in targetLanguages" :key="lang.value" :value="lang.value">{{ lang.label }}</option>
      </select>
    </div>
  </div>
</template>
