<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, Crown } from 'lucide-vue-next'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { useSettingsStore } from '@/stores/settings'
import { useFileSourcesStore } from '@/stores/fileSources'
import { asAppError, isNative, nativeCall, openFile, openWebsite, openWindow } from '@/platform/native'
import { defaultPlaybackPreferences, type PlaybackPreferences, type SubtitleAiStatus, type SubtitleTranslationMode } from '@/platform/contracts'
import ServerPlaybackSettings from '@/features/sources/ServerPlaybackSettings.vue'
import SystemFontPicker from './SystemFontPicker.vue'
import { trackLanguageChoices } from './trackLanguages'

const props = defineProps<{ mode: 'player' | 'video' | 'audio' | 'subtitle' }>()
const coreAudioFormats = ref<string | null>(null)
const supportsDolby = computed(() => /^(Win|Linux)/i.test(navigator.platform) || coreAudioFormats.value !== null)
watch(() => props.mode, async (mode, _, onCleanup) => {
  if (mode !== 'audio' || !/^Mac/i.test(navigator.platform) || !isNative()) return
  let active = true
  onCleanup(() => { active = false })
  const formats = await nativeCall<string | null>('player_coreaudio_dolby').catch(() => null)
  if (active) coreAudioFormats.value = typeof formats === 'string' ? formats : null
}, { immediate: true })
const settings = useSettingsStore()
const sources = useFileSourcesStore()
const en = computed(() => settings.value.language === 'en')
const text = (zh: string, english: string) => en.value ? english : zh
const preferences = computed(() => ({ ...defaultPlaybackPreferences(), ...settings.value.playbackPreferences }))
const disabled = computed(() => settings.preview || !settings.ready || settings.saving)
const error = ref(''), status = ref(''), sourceError = ref(''), serverId = ref(''), serverOpen = ref(false)
const serverAccounts = computed(() => sources.accounts.filter(account => account.providerId === 'jellyfin' || account.providerId === 'emby'))
const serverAccount = computed(() => serverAccounts.value.find(account => account.id === serverId.value))

const audioLanguageOptions = computed(() => trackLanguageChoices(preferences.value.audioLanguage, en.value))
const subtitleLanguageOptions = computed(() => trackLanguageChoices(preferences.value.subtitleLanguage, en.value))

const aiSubtitleDefaultLangLabel = computed(() => {
  const raw = (preferences.value.subtitleLanguage || settings.value.metadataLanguage || 'zh-CN').toLowerCase()
  if (raw.startsWith('zh-hant') || raw === 'zh-tw' || raw === 'zh-hk') return text('繁體中文', 'Traditional Chinese')
  if (raw.startsWith('zh') || raw === 'chi' || raw === 'zho') return text('简体中文', 'Simplified Chinese')
  if (raw.startsWith('en') || raw === 'eng') return text('英语', 'English')
  if (raw.startsWith('ja') || raw === 'jpn') return text('日语', 'Japanese')
  if (raw.startsWith('ko') || raw === 'kor') return text('韩语', 'Korean')
  if (raw.startsWith('fr') || raw === 'fre' || raw === 'fra') return text('法语', 'French')
  if (raw.startsWith('de') || raw === 'ger' || raw === 'deu') return text('德语', 'German')
  if (raw.startsWith('es') || raw === 'spa') return text('西班牙语', 'Spanish')
  if (raw.startsWith('ru') || raw === 'rus') return text('俄语', 'Russian')
  return text('简体中文', 'Simplified Chinese')
})
const aiTargetLanguageOptions = computed(() => [
  { value: '', label: en.value ? `Follow default (${aiSubtitleDefaultLangLabel.value})` : `跟随默认（${aiSubtitleDefaultLangLabel.value}）` },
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
const aiDisplayModeOptions = computed<Array<{ value: SubtitleTranslationMode; label: string }>>(() => [
  { value: 'bilingual', label: text('双语（译文+原文）', 'Bilingual (Translated + Original)') },
  { value: 'translatedOnly', label: text('仅译文', 'Translated only') },
  { value: 'originalOnly', label: text('仅原文', 'Original only') },
])
const aiProGate = ref<{ visible: boolean; signedIn: boolean; message: string }>({ visible: false, signedIn: true, message: '' })

async function toggleAiSubtitleEnabled(next: boolean) {
  aiProGate.value = { visible: false, signedIn: true, message: '' }
  if (!next) {
    await save('aiSubtitleEnabled', false)
    return
  }
  if (isNative()) {
    try {
      const aiStatus = await nativeCall<SubtitleAiStatus | undefined>('player_subtitle_ai_status')
      if (aiStatus && !aiStatus.isPro) {
        aiProGate.value = {
          visible: true,
          signedIn: aiStatus.signedIn,
          message: aiStatus.signedIn
            ? text('AI 字幕翻译为 BoxPlayer Pro 专属功能，请升级 Pro 后使用', 'AI subtitle translation requires BoxPlayer Pro.')
            : text('AI 字幕翻译为 BoxPlayer Pro 专属功能，请先登录 BoxPlayer 账号', 'Please sign in to your BoxPlayer account to use AI subtitle translation.'),
        }
        return
      }
    } catch {
      // Fall through when status preflight is unavailable.
    }
  }
  await save('aiSubtitleEnabled', true)
}

function openAiSignIn() {
  void openWindow('settings', 'account').catch(() => openWebsite('pro'))
}

function openAiUpgradePro() {
  void openWebsite('desktop-pro').catch(() => openWebsite('pro'))
}

const AUTO_HIDE_PRESETS = [0, 2.5, 3, 5, 10, 15, 20, 30, 40, 50, 60]
const autoHideOptions = computed(() => {
  const current = preferences.value.autoHideSeconds
  const values = AUTO_HIDE_PRESETS.includes(current)
    ? AUTO_HIDE_PRESETS
    : [...AUTO_HIDE_PRESETS, current].sort((a, b) => a - b)
  return values.map(v => ({
    value: v,
    label: v === 0 ? text('永不隐藏', 'Never') : `${v} ${text('秒', 's')}`,
  }))
})

const SUBTITLE_COLOR_PRESETS = [
  { value: '#FFFFFF', zh: '白色', en: 'White' },
  { value: '#FFD60A', zh: '明黄', en: 'Yellow' },
  { value: '#64D2FF', zh: '天蓝', en: 'Cyan' },
  { value: '#30D158', zh: '浅绿', en: 'Green' },
]

type NumericKey = 'seekForwardSeconds' | 'seekBackwardSeconds' | 'resumeOffsetSeconds' | 'skipIntroSeconds' | 'skipOutroSeconds' | 'autoHideSeconds' | 'audioDelay' | 'subtitleDelay' | 'subtitleSize' | 'subtitlePosition'
interface NumberField { key: NumericKey; zh: string; en: string; min: number; max: number; step: number; unit: 'seconds' | 'percent' | 'size' }

const playerControlFields: NumberField[] = [
  { key: 'seekForwardSeconds', zh: '快进时间', en: 'Fast forward step', min: 1, max: 600, step: 1, unit: 'seconds' },
  { key: 'seekBackwardSeconds', zh: '快退时间', en: 'Rewind step', min: 1, max: 600, step: 1, unit: 'seconds' },
]
const playerSeekingFields: NumberField[] = [
  { key: 'skipIntroSeconds', zh: '默认片头时长', en: 'Default intro duration', min: 0, max: 600, step: 1, unit: 'seconds' },
  { key: 'skipOutroSeconds', zh: '默认片尾时长', en: 'Default credits duration', min: 0, max: 600, step: 1, unit: 'seconds' },
]
const resumeOffsetField: NumberField = { key: 'resumeOffsetSeconds', zh: '续播回退', en: 'Resume rewind', min: 0, max: 600, step: 1, unit: 'seconds' }
const skipModeOptions: { value: 'off' | 'button' | 'auto'; zh: string; en: string }[] = [
  { value: 'off', zh: '关闭', en: 'Off' },
  { value: 'button', zh: '显示跳过按钮', en: 'Show skip button' },
  { value: 'auto', zh: '自动跳过', en: 'Auto skip' },
]
const resumeModeOptions: { value: 'auto' | 'ask' | 'fromBeginning'; zh: string; en: string }[] = [
  { value: 'auto', zh: '自动继续播放', en: 'Resume automatically' },
  { value: 'ask', zh: '每次询问', en: 'Ask every time' },
  { value: 'fromBeginning', zh: '始终从头播放', en: 'Always start from beginning' },
]
const audioDelayField: NumberField = { key: 'audioDelay', zh: '音频延迟', en: 'Audio delay', min: -30, max: 30, step: 0.1, unit: 'seconds' }
const subtitleSizeField: NumberField = { key: 'subtitleSize', zh: '字幕字号', en: 'Subtitle size', min: 8, max: 120, step: 1, unit: 'size' }
const subtitlePositionFields: NumberField[] = [
  { key: 'subtitlePosition', zh: '字幕位置', en: 'Subtitle position', min: 0, max: 100, step: 1, unit: 'percent' },
  { key: 'subtitleDelay', zh: '字幕延迟', en: 'Subtitle delay', min: -120, max: 120, step: 0.1, unit: 'seconds' },
]

function restore(target: HTMLInputElement | HTMLSelectElement, key: keyof PlaybackPreferences) {
  if (target instanceof HTMLInputElement && target.type === 'checkbox') target.checked = Boolean(preferences.value[key])
  else target.value = String(preferences.value[key])
}
async function save<K extends keyof PlaybackPreferences>(key: K, value: PlaybackPreferences[K], target?: HTMLInputElement | HTMLSelectElement) {
  error.value = ''; status.value = ''
  if (disabled.value) { if (target) restore(target, key); return }
  try { await settings.save({ playbackPreferences: { [key]: value } }); status.value = text('已保存', 'Saved') }
  catch (cause) { error.value = asAppError(cause).message; if (target) restore(target, key) }
}
async function numberChange(field: NumberField, event: Event) {
  const target = event.target as HTMLInputElement
  const value = target.valueAsNumber
  if (!Number.isFinite(value) || value < field.min || value > field.max || field.step === 1 && !Number.isInteger(value)) {
    error.value = text(`请输入 ${field.min} 至 ${field.max} 的有效数值`, `Enter a valid value from ${field.min} to ${field.max}`)
    status.value = ''; restore(target, field.key); return
  }
  await save(field.key, value, target)
}
async function colorChange(value: string, target?: HTMLInputElement) {
  const normalized = value.trim().toUpperCase()
  if (!/^#[\dA-F]{6}$/.test(normalized)) {
    error.value = text('输入值无效', 'Invalid value'); status.value = ''
    if (target) restore(target, 'subtitleColor')
    return
  }
  await save('subtitleColor', normalized, target)
}
async function fontChange(value: string) {
  const trimmed = value.trim()
  if (new TextEncoder().encode(trimmed).length > 128 || /\p{Cc}/u.test(trimmed)) {
    error.value = text('字体名称无效', 'Invalid font name'); status.value = ''; return
  }
  await save('subtitleFont', trimmed)
}
async function chooseCustomPlayerPath() {
  error.value = ''; status.value = ''
  if (disabled.value || !isNative()) return
  try {
    const picked = await openFile()
    if (!picked) return
    await save('customPlayerPath', picked)
  } catch (cause) {
    error.value = asAppError(cause).message
  }
}
async function customPlayerPathChange(event: Event) {
  const target = event.target as HTMLInputElement
  const trimmed = target.value.trim()
  if (new TextEncoder().encode(trimmed).length > 1024 || /\p{Cc}/u.test(trimmed)) {
    error.value = text('播放器路径无效', 'Invalid player path'); status.value = ''
    restore(target, 'customPlayerPath')
    return
  }
  await save('customPlayerPath', trimmed, target)
}
let sourcesLoaded = false, sourcesLoading = false
async function loadSources() {
  if (sourcesLoaded || sourcesLoading || !isNative()) return
  sourceError.value = ''; sourcesLoading = true
  try { await sources.refresh(); sourcesLoaded = true } catch (cause) { sourceError.value = asAppError(cause).message } finally { sourcesLoading = false }
}
watch(() => props.mode, mode => {
  error.value = ''; status.value = ''; serverOpen.value = false
  aiProGate.value = { visible: false, signedIn: true, message: '' }
  if (mode === 'player') void loadSources()
}, { immediate: true })
</script>

<template>
  <div class="mac-playback-preferences" :data-mode="mode">
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="status" role="status">{{ status }}</p>

    <!-- PLAYBACK (matches macOS MacVideoPlayerSettingsView + Interface controls) -->
    <template v-if="mode === 'player'">
      <section class="settings-section">
        <h2>{{ text('播放方式', 'Playback engine') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('播放器', 'Player') }}</span>
            <span class="settings-select">
              <select
                :value="preferences.playerEngine ?? 'mpv'"
                data-testid="playback-playerEngine"
                @change="save('playerEngine', ($event.target as HTMLSelectElement).value as 'mpv' | 'custom', $event.target as HTMLSelectElement)"
              >
                <option value="mpv">{{ text('内置 MPV 播放器', 'Built-in MPV Player') }}</option>
                <option value="custom">{{ text('自定义播放软件', 'Custom Player App') }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <div v-if="(preferences.playerEngine ?? 'mpv') === 'custom'" class="setting-row playback-custom-player-row">
            <span>{{ text('播放器路径', 'Player path') }}</span>
            <span class="playback-custom-player-controls">
              <input
                type="text"
                :value="preferences.customPlayerPath ?? ''"
                :placeholder="text('例如 /Applications/IINA.app 或播放器可执行文件', 'e.g. /Applications/IINA.app or player binary')"
                data-testid="playback-customPlayerPath"
                @change="customPlayerPathChange"
              />
              <button
                type="button"
                class="playback-server-open"
                data-testid="playback-customPlayerBrowse"
                :disabled="disabled || !isNative()"
                @click="chooseCustomPlayerPath"
              >
                {{ text('选择', 'Browse') }}
              </button>
            </span>
          </div>
        </div>
        <p v-if="(preferences.playerEngine ?? 'mpv') === 'custom' && !(preferences.customPlayerPath || '').trim()" class="settings-card-note playback-custom-player-warning" role="alert" data-testid="playback-customPlayerWarning">
          {{ text('尚未选择自定义播放器路径：请先选择第三方播放器，或切回「内置 MPV 播放器」，否则播放视频时会无法启动。', 'Custom player path is not set yet. Choose an external player or switch back to Built-in MPV Player before playing.') }}
        </p>
        <p class="settings-card-note">{{ text('选择自定义播放软件后，打开本地或网盘视频时将直接拉起指定的第三方播放器（如 IINA、VLC、PotPlayer）。', 'When set to Custom Player App, opening local or cloud videos launches your configured external player directly.') }}</p>
      </section>

      <section class="settings-section">
        <h2>{{ text('播放控制', 'Playback controls') }}</h2>
        <div class="settings-card">
          <label v-for="field in playerControlFields" :key="field.key" class="setting-row">
            <span>{{ text(field.zh, field.en) }}</span>
            <span class="playback-number">
              <input type="number" :data-testid="'playback-' + field.key" :value="preferences[field.key]" :min="field.min" :max="field.max" :step="field.step" @change="numberChange(field, $event)" />
              <span>{{ text('秒', 's') }}</span>
            </span>
          </label>
        </div>
      </section>

      <section class="settings-section">
        <h2>{{ text('跳过设置', 'Skip settings') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('片头', 'Intro') }}</span>
            <span class="settings-select">
              <select
                :disabled="disabled"
                :value="preferences.introSkipMode ?? 'button'"
                data-testid="playback-introSkipMode"
                @change="save('introSkipMode', ($event.target as HTMLSelectElement).value as 'off' | 'button' | 'auto', $event.target as HTMLSelectElement)"
              >
                <option v-for="opt in skipModeOptions" :key="opt.value" :value="opt.value">{{ text(opt.zh, opt.en) }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <label class="setting-row">
            <span>{{ text('前情提要', 'Recap') }}</span>
            <span class="settings-select">
              <select
                :disabled="disabled"
                :value="preferences.recapSkipMode ?? 'button'"
                data-testid="playback-recapSkipMode"
                @change="save('recapSkipMode', ($event.target as HTMLSelectElement).value as 'off' | 'button' | 'auto', $event.target as HTMLSelectElement)"
              >
                <option v-for="opt in skipModeOptions" :key="opt.value" :value="opt.value">{{ text(opt.zh, opt.en) }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <label class="setting-row">
            <span>{{ text('片尾', 'Credits') }}</span>
            <span class="settings-select">
              <select
                :disabled="disabled"
                :value="preferences.outroSkipMode ?? 'button'"
                data-testid="playback-outroSkipMode"
                @change="save('outroSkipMode', ($event.target as HTMLSelectElement).value as 'off' | 'button' | 'auto', $event.target as HTMLSelectElement)"
              >
                <option v-for="opt in skipModeOptions" :key="opt.value" :value="opt.value">{{ text(opt.zh, opt.en) }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
        </div>
      </section>

      <section class="settings-section">
        <h2>{{ text('分段来源', 'Segment sources') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('查询 TheIntroDB 社区片段', 'Look up TheIntroDB segments') }}</span>
            <SwitchRoot class="settings-switch" :disabled="disabled" :model-value="preferences.communitySegments"
                        data-testid="playback-communitySegments" @update:model-value="save('communitySegments', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
        </div>
        <p class="settings-card-note">{{ text('优先使用 Jellyfin / Emby / Plex 服务器分段；服务器未提供时，开启后将查询 TheIntroDB 社区片段。', 'Uses Jellyfin, Emby, or Plex server segments first. When unavailable, queries TheIntroDB community segments if enabled.') }}</p>
      </section>

      <section class="settings-section">
        <h2>{{ text('固定时长兜底', 'Fixed duration fallback') }}</h2>
        <div class="settings-card">
          <label v-for="field in playerSeekingFields" :key="field.key" class="setting-row">
            <span>{{ text(field.zh, field.en) }}</span>
            <span class="playback-number">
              <input type="number" :data-testid="'playback-' + field.key" :value="preferences[field.key]" :min="field.min" :max="field.max" :step="field.step" @change="numberChange(field, $event)" />
              <span>{{ text('秒', 's') }}</span>
            </span>
          </label>
        </div>
        <p class="settings-card-note">{{ text('仅在当前影片没有手动标记且没有服务器或社区分段时生效，设为 0 秒关闭。', 'Applies only when no manual markers, server segments, or community segments exist; set to 0 seconds to turn off.') }}</p>
      </section>

      <section class="settings-section">
        <h2>{{ text('续播设置', 'Resume playback') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('有播放进度时', 'When progress exists') }}</span>
            <span class="settings-select">
              <select
                :disabled="disabled"
                :value="preferences.resumeMode ?? 'auto'"
                data-testid="playback-resumeMode"
                @change="save('resumeMode', ($event.target as HTMLSelectElement).value as 'auto' | 'ask' | 'fromBeginning', $event.target as HTMLSelectElement)"
              >
                <option v-for="opt in resumeModeOptions" :key="opt.value" :value="opt.value">{{ text(opt.zh, opt.en) }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <label class="setting-row">
            <span>{{ text(resumeOffsetField.zh, resumeOffsetField.en) }}</span>
            <span class="playback-number">
              <input type="number" :data-testid="'playback-' + resumeOffsetField.key" :value="preferences[resumeOffsetField.key]" :min="resumeOffsetField.min" :max="resumeOffsetField.max" :step="resumeOffsetField.step" @change="numberChange(resumeOffsetField, $event)" />
              <span>{{ text('秒', 's') }}</span>
            </span>
          </label>
        </div>
        <p class="settings-card-note">{{ text('自动继续播放时会在左下角短暂提示「从头播放」入口；续播回退在恢复播放时向前多退几秒。', 'Auto resume briefly shows a Start Over action; resume rewind steps back a few seconds when resuming.') }}</p>
      </section>

      <section class="settings-section">
        <h2>{{ text('界面偏好', 'Player interface') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('控制栏自动隐藏', 'Auto-hide controls') }}</span>
            <span class="settings-select">
              <select
                :value="preferences.autoHideSeconds"
                data-testid="playback-autoHideSeconds"
                @change="save('autoHideSeconds', Number(($event.target as HTMLSelectElement).value), $event.target as HTMLSelectElement)"
              >
                <option v-for="opt in autoHideOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <label class="setting-row">
            <span>{{ text('播放标题', 'Playback title') }}</span>
            <span class="settings-select">
              <select
                :value="preferences.playbackTitleMode"
                data-testid="playback-playbackTitleMode"
                @change="save('playbackTitleMode', ($event.target as HTMLSelectElement).value as PlaybackPreferences['playbackTitleMode'], $event.target as HTMLSelectElement)"
              >
                <option value="Show">{{ text('显示', 'Show') }}</option>
                <option value="Hidden">{{ text('隐藏', 'Hidden') }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <label class="setting-row">
            <span>{{ text('紧凑模式', 'Compact mode') }}</span>
            <SwitchRoot class="settings-switch" :model-value="preferences.compactModeEnabled" data-testid="playback-compactModeEnabled" @update:model-value="save('compactModeEnabled', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
        </div>
        <p class="settings-card-note" v-if="preferences.playbackTitleMode === 'Editable'">{{ text('已保存的可编辑标题模式保持不变；选择显示或隐藏后才会更改。', 'Your saved editable-title mode is retained. It changes only when you choose Show or Hidden.') }}</p>
      </section>

      <section class="settings-section">
        <h2>{{ text('媒体服务器播放质量', 'Media server playback quality') }}</h2>
        <p v-if="sourceError" role="alert">{{ sourceError }} <button type="button" @click="loadSources">{{ text('重试', 'Retry') }}</button></p>
        <div class="settings-card" v-if="!serverOpen || !serverAccount">
          <label class="setting-row">
            <span>{{ text('测试来源', 'Test source') }}</span>
            <span class="settings-select">
              <select v-model="serverId" data-testid="playback-server-source">
                <option value="">{{ text('请选择已添加的 Jellyfin / Emby', 'Choose an added Jellyfin / Emby source') }}</option>
                <option v-for="account in serverAccounts" :key="account.id" :value="account.id">{{ account.name }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <div class="setting-row">
            <span>{{ text('播放码率与兼容性', 'Playback bitrate and compatibility') }}</span>
            <button type="button" class="playback-server-open" data-glass-control="off" :disabled="!serverAccount" @click="serverOpen = true">{{ text('打开播放质量设置', 'Open playback quality settings') }}</button>
          </div>
        </div>
        <ServerPlaybackSettings v-else :key="serverAccount.id" :account="serverAccount" @back="serverOpen = false" />
      </section>
    </template>

    <!-- VIDEO (matches macOS PlatformPlayerPreferences .video) -->
    <template v-else-if="mode === 'video'">
      <section class="settings-section">
        <h2>{{ text('视频解码', 'Video decoding') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('硬盘缓存', 'Disk cache') }}</span>
            <SwitchRoot class="settings-switch" :model-value="preferences.diskCache" data-testid="playback-diskCache" @update:model-value="save('diskCache', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
          <p class="settings-card-note">{{ text('下次打开网络视频时生效。临时缓存随播放结束释放，长视频可能占用较多磁盘空间。', 'Applies to the next network video. Temporary files are released when playback ends. Long videos may use significant disk space.') }}</p>
          <label class="setting-row">
            <span>{{ text('硬件解码', 'Hardware decoding') }}</span>
            <SwitchRoot class="settings-switch" :model-value="preferences.hardwareDecode" data-testid="playback-hardwareDecode" @update:model-value="save('hardwareDecode', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
          <label class="setting-row">
            <span>{{ text('使用系统代理', 'Use system proxy') }}</span>
            <SwitchRoot class="settings-switch" :model-value="preferences.useSystemProxy" data-testid="playback-useSystemProxy" @update:model-value="save('useSystemProxy', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
          <p class="settings-card-note">{{ text('可解决代理工具未开启 Tun 模式（增强模式）时，无法代理播放内核的问题', 'Routes playback engines through your system proxy when TUN (enhanced) mode is off. Local and LAN addresses always connect directly.') }}</p>
        </div>
        <p class="settings-card-note">{{ text('优先使用硬件解码以降低功耗并提升 4K/HDR 流畅度；如遇少数编码花屏可关闭后改用软件解码。更改将应用于之后打开的视频。', 'Hardware decoding lowers power usage and improves 4K/HDR playback. Turn off for software decoding if a stream renders incorrectly. Applies to newly opened videos.') }}</p>
      </section>
    </template>

    <!-- AUDIO (matches macOS PlatformPlayerPreferences .audio) -->
    <template v-else-if="mode === 'audio'">
      <section v-if="supportsDolby" class="settings-section">
        <h2>{{ text('家庭影院', 'Home theater') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('杜比音频直通', 'Dolby passthrough') }}</span>
            <SwitchRoot class="settings-switch" :model-value="preferences.dolbyPassthrough" data-testid="playback-dolbyPassthrough" @update:model-value="save('dolbyPassthrough', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
        </div>
        <p v-if="coreAudioFormats !== null" class="settings-card-note" data-testid="coreaudio-formats">
          {{ coreAudioFormats
            ? text('当前输出设备支持 ', 'Current output supports ') + coreAudioFormats.split(',').map(f => f === 'eac3' ? 'Dolby Digital Plus' : 'TrueHD').join(' / ')
            : text('当前输出设备未报告可用的杜比直通格式，将使用 PCM。', 'No compatible Dolby formats reported by the current output. Playback will use PCM.') }}
        </p>
        <p class="settings-card-note">{{ text('重新打开视频后，尝试将 Dolby Digital Plus 和 TrueHD（含 Atmos 音轨）交给兼容的 HDMI 音响解码。请先调低音响音量。直通时由音响控制音量，播放器倍速和均衡器不可用。', 'Reopen the video to send Dolby Digital Plus and TrueHD, including Atmos tracks, to compatible HDMI equipment. Lower receiver volume first. During passthrough, use receiver volume controls. Playback speed and EQ are unavailable.') }}</p>
      </section>
      <section class="settings-section">
        <h2>{{ text('音轨与同步', 'Audio track & sync') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('音频首选语言', 'Preferred audio language') }}</span>
            <span class="settings-select playback-lang-select">
              <select
                :value="preferences.audioLanguage"
                data-testid="playback-audioLanguage"
                @change="save('audioLanguage', ($event.target as HTMLSelectElement).value, $event.target as HTMLSelectElement)"
              >
                <option v-for="option in audioLanguageOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <label class="setting-row">
            <span>{{ text(audioDelayField.zh, audioDelayField.en) }}</span>
            <span class="playback-number">
              <input type="number" data-testid="playback-audioDelay" :value="preferences.audioDelay" :min="audioDelayField.min" :max="audioDelayField.max" :step="audioDelayField.step" @change="numberChange(audioDelayField, $event)" />
              <span>{{ text('秒', 's') }}</span>
            </span>
          </label>
        </div>
        <p class="settings-card-note">{{ text('音频首选语言与“语言”页保持同步，应用于之后打开的视频；音频延迟会实时更新当前播放会话，允许负值。', 'Preferred audio language stays in sync with the Language tab and applies to newly opened videos. Audio delay updates the active session and may be negative.') }}</p>
      </section>
    </template>

    <!-- SUBTITLE (matches macOS MacSubtitleSection + PlatformPlayerPreferences .subtitle) -->
    <template v-else-if="mode === 'subtitle'">
      <section class="settings-section">
        <h2>{{ text('语言', 'Language') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('字幕首选语言', 'Preferred subtitle language') }}</span>
            <span class="settings-select playback-lang-select">
              <select
                :value="preferences.subtitleLanguage"
                data-testid="playback-subtitleLanguage"
                @change="save('subtitleLanguage', ($event.target as HTMLSelectElement).value, $event.target as HTMLSelectElement)"
              >
                <option v-for="option in subtitleLanguageOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <label class="setting-row">
            <span>{{ text('Plex 转码使用独立文本字幕', 'Separate text subtitles in Plex transcodes') }}</span>
            <SwitchRoot class="settings-switch" :disabled="disabled" :model-value="preferences.plexTextSubtitles"
                        data-testid="playback-plexTextSubtitles" @update:model-value="save('plexTextSubtitles', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
        </div>
        <p class="settings-card-note">{{ text('新打开视频时优先选择匹配的字幕轨道；选“默认”时使用文件默认轨道，并与“语言”页同步。', 'Automatically picks a matching subtitle track for newly opened videos. Choose Default for standard selection; synced with the Language tab.') }}</p>
      </section>

      <section class="settings-section">
        <h2>{{ text('字体与外观', 'Font & appearance') }}</h2>
        <div class="settings-card">
          <div class="setting-row">
            <span>{{ text('字幕字体', 'Subtitle font') }}</span>
            <SystemFontPicker
              :model-value="preferences.subtitleFont"
              :default-label="text('默认字体', 'Default font')"
              :en="en"
              :disabled="disabled"
              test-id="playback-subtitleFont"
              @update:model-value="fontChange"
            />
          </div>
          <label class="setting-row">
            <span>{{ text(subtitleSizeField.zh, subtitleSizeField.en) }}</span>
            <span class="playback-number">
              <input type="number" data-testid="playback-subtitleSize" :value="preferences.subtitleSize" :min="subtitleSizeField.min" :max="subtitleSizeField.max" :step="subtitleSizeField.step" @change="numberChange(subtitleSizeField, $event)" />
              <span>px</span>
            </span>
          </label>
          <div class="setting-row">
            <span>{{ text('字幕颜色', 'Subtitle color') }}</span>
            <div class="subtitle-color-controls">
              <button
                v-for="preset in SUBTITLE_COLOR_PRESETS"
                :key="preset.value"
                type="button"
                class="color-swatch"
                data-glass-control="off"
                :class="{ active: preferences.subtitleColor.toUpperCase() === preset.value }"
                :style="{ background: preset.value, backgroundColor: preset.value }"
                :title="text(preset.zh, preset.en)"
                :aria-label="text(preset.zh, preset.en)"
                @click="colorChange(preset.value)"
              />
              <input
                type="color"
                :value="preferences.subtitleColor"
                data-testid="playback-subtitleColor"
                :aria-label="text('自定义字幕颜色', 'Custom subtitle color')"
                @change="colorChange(($event.target as HTMLInputElement).value, $event.target as HTMLInputElement)"
              />
            </div>
          </div>
        </div>
      </section>

      <section class="settings-section">
        <h2>{{ text('位置与时间', 'Position & timing') }}</h2>
        <div class="settings-card">
          <label v-for="field in subtitlePositionFields" :key="field.key" class="setting-row">
            <span>{{ text(field.zh, field.en) }}</span>
            <span class="playback-number">
              <input type="number" :data-testid="'playback-' + field.key" :value="preferences[field.key]" :min="field.min" :max="field.max" :step="field.step" @change="numberChange(field, $event)" />
              <span>{{ field.unit === 'seconds' ? text('秒', 's') : '%' }}</span>
            </span>
          </label>
        </div>
        <p class="settings-card-note">{{ text('字体、字号、颜色、位置及字幕延迟均会实时更新当前播放会话。', 'Font, size, color, position and subtitle delay update the current playback session immediately.') }}</p>
      </section>

      <section class="settings-section">
        <h2>{{ text('AI 字幕翻译', 'AI subtitle translation') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span class="ai-setting-title">
              <span>{{ text('自动翻译字幕', 'Auto-translate subtitles') }}</span>
              <span class="ai-pro-pill" title="BoxPlayer Pro">
                <Crown :size="11" />
                PRO
              </span>
            </span>
            <SwitchRoot class="settings-switch" :disabled="disabled" :model-value="preferences.aiSubtitleEnabled ?? false"
                        data-testid="playback-aiSubtitleEnabled" @update:model-value="toggleAiSubtitleEnabled($event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
          <div v-if="aiProGate.visible" class="ai-settings-pro-gate" role="alert" data-testid="playback-ai-pro-gate">
            <p>{{ aiProGate.message }}</p>
            <div class="ai-settings-pro-actions">
              <button v-if="!aiProGate.signedIn" type="button" class="playback-server-open" data-glass-control="off" @click="openAiSignIn">{{ text('登录账号', 'Sign in') }}</button>
              <button type="button" class="playback-server-open primary" data-glass-control="off" @click="openAiUpgradePro">{{ text('升级 BoxPlayer Pro', 'Upgrade to Pro') }}</button>
            </div>
          </div>
          <label class="setting-row">
            <span>{{ text('显示模式', 'Display mode') }}</span>
            <span class="settings-select playback-lang-select">
              <select
                :value="preferences.aiSubtitleMode ?? 'bilingual'"
                data-testid="playback-aiSubtitleMode"
                @change="save('aiSubtitleMode', ($event.target as HTMLSelectElement).value as SubtitleTranslationMode, $event.target as HTMLSelectElement)"
              >
                <option v-for="option in aiDisplayModeOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <label v-if="(preferences.aiSubtitleMode ?? 'bilingual') === 'bilingual'" class="setting-row" data-testid="playback-aiSubtitleTopRow">
            <span>{{ text('译文显示在上方', 'Show translation on top') }}</span>
            <SwitchRoot class="settings-switch" :disabled="disabled" :model-value="preferences.aiSubtitleTranslatedOnTop ?? true"
                        data-testid="playback-aiSubtitleTranslatedOnTop" @update:model-value="save('aiSubtitleTranslatedOnTop', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
          <label class="setting-row">
            <span>{{ text('目标语言', 'Target language') }}</span>
            <span class="settings-select playback-lang-select">
              <select
                :value="preferences.aiSubtitleTargetLang ?? ''"
                data-testid="playback-aiSubtitleTargetLang"
                @change="save('aiSubtitleTargetLang', ($event.target as HTMLSelectElement).value, $event.target as HTMLSelectElement)"
              >
                <option v-for="option in aiTargetLanguageOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
        </div>
        <p class="settings-card-note">{{ text('开启后打开视频时将自动翻译外挂或可提取的文本字幕，选项与播放器内 AI 字幕菜单保持同步。', 'Automatically translates external or extractable text subtitles on playback. Stays synced with the in-player AI subtitle menu.') }}</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.mac-playback-preferences{min-width:0}
.playback-number{display:inline-flex;align-items:center;gap:8px}
.playback-number input{width:90px}
.playback-lang-select select{width:220px;max-width:100%}
.subtitle-color-controls{display:inline-flex;align-items:center;gap:8px}
.color-swatch{width:20px;height:20px;padding:0;border-radius:50%;border:1px solid color-mix(in srgb,var(--foreground) 25%,transparent);cursor:pointer;flex:none}
.color-swatch.active{outline:2px solid var(--primary);outline-offset:2px}
.mac-playback-preferences input:not([type=color]){padding:6px 8px;border:1px solid var(--control-border,var(--border));border-radius:6px;background:var(--background);color:var(--foreground);min-width:0;max-width:100%}
.mac-playback-preferences input[type=color]{width:38px;height:28px;padding:2px;border:1px solid var(--control-border,var(--border));border-radius:6px;background:transparent;cursor:pointer}
.playback-server-open{padding:7px 10px;border:1px solid var(--border);border-radius:7px;background:var(--secondary);color:inherit;white-space:nowrap;cursor:pointer}
.playback-server-open.primary{border-color:transparent;background:var(--primary);color:var(--primary-foreground,#fff)}
.playback-custom-player-controls{display:inline-flex;align-items:center;gap:8px;min-width:0;max-width:340px;flex:1;justify-content:flex-end}
.playback-custom-player-controls input{flex:1;min-width:140px}
.ai-setting-title{display:inline-flex;align-items:center;gap:6px}
.ai-pro-pill{display:inline-flex;align-items:center;gap:3px;padding:2px 6px;border-radius:999px;font-size:10px;font-weight:700;background:color-mix(in srgb,#f59e0b 20%,transparent);color:#f59e0b;border:1px solid color-mix(in srgb,#f59e0b 35%,transparent)}
.ai-settings-pro-gate{padding:10px 16px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:8px;font-size:12px}
.ai-settings-pro-gate p{margin:0;color:var(--muted-foreground)}
.ai-settings-pro-actions{display:flex;gap:8px;flex-wrap:wrap}
.mac-playback-preferences [role=alert]{color:var(--bp-status-danger-text,#ef4444);font-size:12px}
.playback-custom-player-warning{margin-top:8px}
.mac-playback-preferences [role=status]{color:var(--primary);font-size:12px}
</style>
