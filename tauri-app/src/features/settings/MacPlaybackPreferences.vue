<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { useSettingsStore } from '@/stores/settings'
import { useFileSourcesStore } from '@/stores/fileSources'
import { asAppError, isNative, openFile } from '@/platform/native'
import { defaultPlaybackPreferences, type PlaybackPreferences } from '@/platform/contracts'
import ServerPlaybackSettings from '@/features/sources/ServerPlaybackSettings.vue'
import SystemFontPicker from './SystemFontPicker.vue'
import { trackLanguageChoices } from './trackLanguages'

const props = defineProps<{ mode: 'player' | 'video' | 'audio' | 'subtitle' }>()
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
  { key: 'skipIntroSeconds', zh: '跳过片头', en: 'Skip intro', min: 0, max: 600, step: 1, unit: 'seconds' },
  { key: 'skipOutroSeconds', zh: '跳过片尾', en: 'Skip outro', min: 0, max: 600, step: 1, unit: 'seconds' },
  { key: 'resumeOffsetSeconds', zh: '续播回退', en: 'Resume rewind', min: 0, max: 600, step: 1, unit: 'seconds' },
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
async function customPlayerPathChange(event: Event) {
  const input = event.target as HTMLInputElement
  const raw = input.value.trim()
  const unwrapped =
    raw.length >= 2 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))
      ? raw.slice(1, -1).trim()
      : raw
  if (new TextEncoder().encode(unwrapped).length > 1024 || /\p{Cc}/u.test(unwrapped)) {
    error.value = text('播放器路径无效', 'Invalid player path')
    status.value = ''
    restore(input, 'customPlayerPath')
    return
  }
  await save('customPlayerPath', unwrapped, input)
}
async function browseCustomPlayer() {
  if (disabled.value || !isNative()) return
  error.value = ''; status.value = ''
  try {
    const selected = await openFile()
    if (selected && selected.trim()) {
      await save('customPlayerPath', selected.trim())
    }
  } catch (cause) {
    error.value = asAppError(cause).message
  }
}
let sourcesLoaded = false, sourcesLoading = false
async function loadSources() {
  if (sourcesLoaded || sourcesLoading || !isNative()) return
  sourceError.value = ''; sourcesLoading = true
  try { await sources.refresh(); sourcesLoaded = true } catch (cause) { sourceError.value = asAppError(cause).message } finally { sourcesLoading = false }
}
watch(() => props.mode, mode => {
  error.value = ''; status.value = ''; serverOpen.value = false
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
        <h2>{{ text('跳转与续播', 'Seeking & resume') }}</h2>
        <div class="settings-card">
          <label v-for="field in playerSeekingFields" :key="field.key" class="setting-row">
            <span>{{ text(field.zh, field.en) }}</span>
            <span class="playback-number">
              <input type="number" :data-testid="'playback-' + field.key" :value="preferences[field.key]" :min="field.min" :max="field.max" :step="field.step" @change="numberChange(field, $event)" />
              <span>{{ text('秒', 's') }}</span>
            </span>
          </label>
          <label class="setting-row">
            <span>{{ text('查询 TheIntroDB 社区片段', 'Look up TheIntroDB segments') }}</span>
            <SwitchRoot class="settings-switch" :disabled="disabled" :model-value="preferences.communitySegments"
                        data-testid="playback-communitySegments" @update:model-value="save('communitySegments', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
        </div>
        <p class="settings-card-note">{{ text('续播回退和片头片尾设置用于之后打开的视频，设为 0 秒时关闭对应行为。', 'Resume rewind and intro/outro skipping apply to videos opened afterwards. Set to 0 to turn off.') }}</p>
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
        <h2>{{ text('播放引擎', 'Player engine') }}</h2>
        <div class="settings-card">
          <label class="setting-row">
            <span>{{ text('播放器类型', 'Playback engine') }}</span>
            <span class="settings-select">
              <select
                :value="preferences.playerEngine"
                :disabled="disabled"
                data-testid="playback-playerEngine"
                @change="save('playerEngine', ($event.target as HTMLSelectElement).value as PlaybackPreferences['playerEngine'], $event.target as HTMLSelectElement)"
              >
                <option value="embedded">{{ text('内置播放器 (libmpv)', 'Built-in player (libmpv)') }}</option>
                <option value="custom">{{ text('自定义外部播放器（PotPlayer 等）', 'Custom external player (PotPlayer, etc.)') }}</option>
              </select>
              <ChevronDown :size="14" />
            </span>
          </label>
          <div v-if="preferences.playerEngine === 'custom'" class="setting-row custom-player-row">
            <span>{{ text('播放器路径', 'Player executable path') }}</span>
            <span class="custom-player-controls">
              <input
                type="text"
                data-testid="playback-customPlayerPath"
                :disabled="disabled"
                :value="preferences.customPlayerPath"
                :placeholder="text('例如 PotPlayerMini64.exe 或 /Applications/IINA.app', 'e.g. PotPlayerMini64.exe or /Applications/IINA.app')"
                @change="customPlayerPathChange($event)"
              />
              <button
                type="button"
                class="playback-server-open"
                data-testid="playback-browseCustomPlayer"
                :disabled="disabled"
                @click="browseCustomPlayer"
              >
                {{ text('浏览…', 'Browse…') }}
              </button>
            </span>
          </div>
        </div>
        <p class="settings-card-note">{{ text('切换为自定义外部播放器后，播放本地、网盘或媒体库视频将直接调起外部应用（内置进度与字幕面板不适用）。', 'When using a custom external player, videos open directly in the configured app without the built-in overlay or progress sync.') }}</p>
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
            <span>{{ text('硬件解码', 'Hardware decoding') }}</span>
            <SwitchRoot class="settings-switch" :model-value="preferences.hardwareDecode" data-testid="playback-hardwareDecode" @update:model-value="save('hardwareDecode', $event)">
              <SwitchThumb class="settings-switch-thumb" />
            </SwitchRoot>
          </label>
        </div>
        <p class="settings-card-note">{{ text('优先使用硬件解码以降低功耗并提升 4K/HDR 流畅度；如遇少数编码花屏可关闭后改用软件解码。更改将应用于之后打开的视频。', 'Hardware decoding lowers power usage and improves 4K/HDR playback. Turn off for software decoding if a stream renders incorrectly. Applies to newly opened videos.') }}</p>
      </section>
    </template>

    <!-- AUDIO (matches macOS PlatformPlayerPreferences .audio) -->
    <template v-else-if="mode === 'audio'">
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
.custom-player-controls{display:inline-flex;align-items:center;gap:8px;min-width:0;max-width:65%}
.custom-player-controls input{width:260px}
.mac-playback-preferences [role=alert]{color:#c33;font-size:12px}
.mac-playback-preferences [role=status]{color:var(--primary);font-size:12px}
</style>
