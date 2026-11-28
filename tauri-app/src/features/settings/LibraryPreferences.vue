<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { generalPreferences, seriesPreferences, setDisplayPreference } from '@/features/library/displayPreferences'

// Settings hosts can mount either page without changing the main library UI.
const props = withDefaults(defineProps<{ mode?: 'all' | 'library' | 'series'; section?: 'all' | 'library' | 'series'; disabled?: boolean }>(), { disabled: false })
const activeSection = computed(() => props.mode ?? props.section ?? 'all')
const settings = useSettingsStore()
const en = computed(() => settings.value.language === 'en')
const text = (zh: string, english: string) => en.value ? english : zh
const error = ref('')
const generalToggles = [
  { key: 'showFileNames', zh: '显示文件名', en: 'Show file names' },
  { key: 'posterTitles', zh: '显示海报片名', en: 'Show poster titles' },
  { key: 'recentlyPlayed', zh: '最近播放列表', en: 'Recently played' },
  { key: 'watchIndicators', zh: '观看状态指示器', en: 'Watch indicators' },
  { key: 'hideSpoilers', zh: '隐藏剧透', en: 'Hide spoilers' },
  { key: 'showMissingSeasons', zh: '显示缺失季', en: 'Show missing seasons' },
  { key: 'showMissingEpisodes', zh: '显示缺失集', en: 'Show missing episodes' },
] as const
const seriesToggles = [
  { key: 'showMovies', zh: '电影列表中显示系列', en: 'Show series in movie lists' },
  { key: 'showTV', zh: '电视剧列表中显示系列', en: 'Show series in TV lists' },
  { key: 'useTMDB', zh: '使用 TMDB 电影系列', en: 'Use TMDB movie collections' },
  { key: 'useCustom', zh: '自定义系列', en: 'Custom series' },
  { key: 'mergeVersions', zh: '电影多版本合并', en: 'Merge movie versions' },
] as const
const scopeSelects = [
  { key: 'dailyPicks', zh: '每日精选', en: 'Daily picks' },
  { key: 'logo', zh: '显示 Logo', en: 'Show logos' },
  { key: 'ratings', zh: '显示外部评分', en: 'Show external ratings' },
] as const
const versions = [
  { key: 'defaultVersion', zh: '合并后默认选择版本', en: 'Default merged version' },
  { key: 'playbackVersion', zh: '播放版本', en: 'Playback version' },
] as const

function change(group: 'general' | 'series', key: string, event: Event) {
  const target = event.target as HTMLInputElement | HTMLSelectElement
  const value = target instanceof HTMLInputElement ? target.checked : target.value
  try {
    setDisplayPreference(group, key, value)
    error.value = ''
  } catch {
    error.value = text('无法保存设置，请重试。', 'Could not save preferences. Please try again.')
  } finally {
    const saved = (group === 'general' ? generalPreferences : seriesPreferences) as Record<string, string | boolean>
    if (target instanceof HTMLInputElement) target.checked = Boolean(saved[key])
    else target.value = String(saved[key])
  }
}
</script>

<template>
  <div class="library-preferences">
    <p v-if="error" role="alert">{{ error }}</p>
    <fieldset v-if="activeSection !== 'series'" :disabled="disabled" data-testid="library-preferences">
      <legend>{{ text('媒体库', 'Media library') }}</legend>
      <div class="preferences-card">
        <label v-for="item in generalToggles" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <input type="checkbox" role="switch" :data-testid="'general-' + item.key" :checked="generalPreferences[item.key]" @change="change('general', item.key, $event)" />
        </label>
        <label v-for="item in scopeSelects" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <select :data-testid="'general-' + item.key" :value="item.key === 'dailyPicks' && generalPreferences.dailyPicks === 'movies' ? 'movie' : generalPreferences[item.key]" @change="change('general', item.key, $event)">
            <option value="all">{{ item.key === 'dailyPicks' ? text('电影与电视剧', 'Movies and TV') : text('开启', 'On') }}</option>
            <option value="movie">{{ text('仅电影显示', 'Movies only') }}</option>
            <option value="tv">{{ text('仅电视剧显示', 'TV only') }}</option>
            <option v-if="item.key !== 'dailyPicks'" value="off">{{ text('关闭', 'Off') }}</option>
          </select>
        </label>
      </div>
    </fieldset>
    <fieldset v-if="activeSection !== 'library'" :disabled="disabled" data-testid="series-preferences">
      <legend>{{ text('系列与版本', 'Series & versions') }}</legend>
      <div class="preferences-card">
        <label v-for="item in seriesToggles" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <input type="checkbox" role="switch" :data-testid="'series-' + item.key" :checked="seriesPreferences[item.key]" @change="change('series', item.key, $event)" />
        </label>
        <label v-for="item in versions" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <select :data-testid="'series-' + item.key" :value="seriesPreferences[item.key]" :disabled="item.key === 'defaultVersion' && !seriesPreferences.mergeVersions" @change="change('series', item.key, $event)">
            <option value="auto">{{ text('自动', 'Automatic') }}</option>
            <option value="largest">{{ text('优先较大文件', 'Prefer larger files') }}</option>
            <option value="smallest">{{ text('优先较小文件', 'Prefer smaller files') }}</option>
          </select>
        </label>
      </div>
    </fieldset>
  </div>
</template>

<style scoped>
.library-preferences{display:grid;gap:28px;color:var(--foreground)}
fieldset{min-width:0;border:0;padding:0;margin:0}legend{padding:0;margin-bottom:12px;font-size:14px;font-weight:600}
.preferences-card{border:1px solid var(--border);border-radius:12px;overflow:hidden;background:var(--card,var(--background))}
.preference-row{display:flex;align-items:center;justify-content:space-between;gap:20px;min-height:52px;padding:12px 18px;font-size:14px}
.preference-row+.preference-row{border-top:1px solid var(--border)}
select{max-width:55%;padding:6px 10px;border:1px solid var(--border);border-radius:7px;background:var(--background);color:inherit;font:inherit}
input{width:18px;height:18px;flex-shrink:0;accent-color:var(--primary)}
input:focus-visible,select:focus-visible{outline:2px solid var(--primary);outline-offset:3px}
fieldset:disabled{opacity:.55}select:disabled{opacity:.55}p[role=alert]{color:var(--destructive);font-size:13px;margin:0}
@media(max-width:480px){.preference-row{gap:12px;padding:12px}select{max-width:50%}}
</style>
