<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { useSettingsStore } from '@/stores/settings'
import { asAppError } from '@/platform/native'
import { defaultPlaybackPreferences } from '@/platform/contracts'
import { metadataLanguageFromSettings, validateMetadataLanguage } from '@/platform/metadataLanguage'
import { metadataLanguageChoices, trackLanguageChoices } from './trackLanguages'

const settings = useSettingsStore()
const error = ref('')
const status = ref('')
const en = computed(() => settings.value.language === 'en')
const disabled = computed(() => !settings.value || !settings.ready || settings.saving || settings.preview)

const playback = computed(() => ({ ...defaultPlaybackPreferences(), ...settings.value.playbackPreferences }))
const selectedMetadata = computed(() => metadataLanguageFromSettings(settings.value))
const audioOptions = computed(() => trackLanguageChoices(playback.value.audioLanguage, en.value))
const subtitleOptions = computed(() => trackLanguageChoices(playback.value.subtitleLanguage, en.value))
const metadataOptions = computed(() => metadataLanguageChoices(en.value))

async function changeMetadata(event: Event) {
  const select = event.target as HTMLSelectElement
  error.value = ''; status.value = ''
  try {
    const metadataLanguage = validateMetadataLanguage(select.value)
    await settings.save({ metadataLanguage })
    status.value = en.value ? 'Saved' : '已保存'
  } catch (failure) {
    error.value = asAppError(failure).message
  } finally {
    select.value = selectedMetadata.value
  }
}

async function changePosterLanguage(event: Event) {
  const checkbox = event.target as HTMLInputElement
  error.value = ''; status.value = ''
  try {
    await settings.save({ preferOriginalLanguagePosters: checkbox.checked })
    status.value = en.value ? 'Saved' : '已保存'
  } catch (failure) {
    error.value = asAppError(failure).message
  } finally {
    checkbox.checked = settings.value.preferOriginalLanguagePosters === true
  }
}

async function changeTrackLanguage(key: 'audioLanguage' | 'subtitleLanguage', event: Event) {
  const select = event.target as HTMLSelectElement
  error.value = ''; status.value = ''
  try {
    await settings.save({ playbackPreferences: { [key]: select.value } })
    status.value = en.value ? 'Saved' : '已保存'
  } catch (failure) {
    error.value = asAppError(failure).message
  } finally {
    select.value = playback.value[key]
  }
}
</script>

<template>
  <div class="language-preferences">
    <section class="settings-section">
      <h2>{{ en ? 'Preferred languages' : '语言偏好' }}</h2>
      <div class="settings-card">
        <label class="setting-row">
          <span>{{ en ? 'Preferred audio language' : '音频首选语言' }}</span>
          <span class="settings-select language-select">
            <select
              :value="playback.audioLanguage"
              :disabled="disabled"
              data-testid="language-audio"
              @change="changeTrackLanguage('audioLanguage', $event)"
            >
              <option v-for="language in audioOptions" :key="language.value" :value="language.value">{{ language.label }}</option>
            </select>
            <ChevronDown :size="14" />
          </span>
        </label>
        <label class="setting-row">
          <span>{{ en ? 'Preferred subtitle language' : '字幕首选语言' }}</span>
          <span class="settings-select language-select">
            <select
              :value="playback.subtitleLanguage"
              :disabled="disabled"
              data-testid="language-subtitle"
              @change="changeTrackLanguage('subtitleLanguage', $event)"
            >
              <option v-for="language in subtitleOptions" :key="language.value" :value="language.value">{{ language.label }}</option>
            </select>
            <ChevronDown :size="14" />
          </span>
        </label>
        <label class="setting-row">
          <span>{{ en ? 'Metadata language (TMDB)' : '元数据语言（TMDB）' }}</span>
          <span class="settings-select language-select">
            <select
              :value="selectedMetadata"
              :disabled="disabled"
              data-testid="language-metadata"
              @change="changeMetadata"
            >
              <option v-for="language in metadataOptions" :key="language.value" :value="language.value">{{ language.label }}</option>
            </select>
            <ChevronDown :size="14" />
          </span>
        </label>
        <label class="setting-row">
          <span>{{ en ? 'Prefer original-language posters when scraping' : '刮削时优先使用原语言海报' }}</span>
          <input type="checkbox" :disabled="disabled" :checked="settings.value.preferOriginalLanguagePosters === true"
            @change="changePosterLanguage">
        </label>
      </div>
      <div class="settings-card-note language-tips">
        <p>{{ en ? 'Audio, subtitle and metadata languages are configured independently from the app interface language:' : '音频、字幕和元数据语言独立于界面语言设置：' }}</p>
        <p>• {{ en ? 'Audio: automatically selects a matching audio track for newly opened videos.' : '音频：新打开视频时自动匹配首选音轨，选“默认”则遵循媒体文件默认音轨。' }}</p>
        <p>• {{ en ? 'Subtitles: automatically selects a matching subtitle track for newly opened videos.' : '字幕：新打开视频时自动匹配首选字幕，与“字幕设置”中的首选语言同步。' }}</p>
        <p>• {{ en ? 'Metadata: used for new TMDB metadata requests; existing items update on refresh.' : '元数据：用于新的 TMDB 元数据请求；已有媒体库项目在刷新时更新。' }}</p>
      </div>
    </section>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="status && !error" role="status">{{ status }}</p>
  </div>
</template>

<style scoped>
.language-preferences { min-width: 0; }
.language-select select { width: 220px; max-width: 100%; }
.language-tips { padding-left: 4px; padding-right: 4px; }
.language-preferences [role=alert] { color: #c33; font-size: 12px; }
.language-preferences [role=status] { color: var(--primary); font-size: 12px; }
</style>
