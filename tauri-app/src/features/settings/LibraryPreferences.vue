<script setup lang="ts">
import { computed, ref } from 'vue'
import BpSwitch from '@/components/bp/BpSwitch.vue'
import { useSettingsStore } from '@/stores/settings'
import { generalPreferences, seriesPreferences, setDisplayPreference } from '@/features/library/displayPreferences'
import { resourceModulePrefs, setResourceModulePref, type ResourceModulePrefs } from '@/features/files/resourceModulePreferences'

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
  { key: 'showFavoriteFlag', zh: '显示收藏标记', en: 'Show favorite mark' },
  { key: 'watchIndicators', zh: '显示未观看标志', en: 'Show unwatched indicator' },
  { key: 'hideSpoilers', zh: '隐藏剧透', en: 'Hide spoilers' },
  { key: 'showMissingSeasons', zh: '显示缺失季', en: 'Show missing seasons' },
  { key: 'showMissingEpisodes', zh: '显示缺失集', en: 'Show missing episodes' },
] as const
const rememberToggles = [
  { key: 'rememberLayout', zh: '记住布局', en: 'Remember layout' },
  { key: 'rememberFilter', zh: '记住筛选', en: 'Remember filtering' },
  { key: 'rememberSort', zh: '记住排序', en: 'Remember sorting' },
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
const optionalModuleToggles = [
  { key: 'recordsTab', zh: '记录', en: 'Records' },
  { key: 'searchTab', zh: '搜索', en: 'Search' },
] as const
const resourceModuleToggles = [
  { key: 'localFiles', zh: '本地文件', en: 'Local Files' },
  { key: 'mediaLibrary', zh: '媒体库', en: 'Media Library' },
  { key: 'privateSpace', zh: '本地私密', en: 'Private Space' },
  { key: 'photoVideos', zh: '相册视频', en: 'Photo Videos' },
  { key: 'networkLinks', zh: '网络链接', en: 'Network Links' },
  { key: 'iptv', zh: 'IPTV', en: 'IPTV' },
] as const
const recordsModuleToggles = [
  { key: 'recordsGeneral', zh: '通用（截图与视频笔记）', en: 'General (Screenshots & Notes)' },
  { key: 'recordsWatched', zh: '媒体观看', en: 'Watch History' },
  { key: 'recordsFavorites', zh: '媒体收藏', en: 'Favorites' },
] as const

function toggleResourceModule(key: keyof ResourceModulePrefs, value: boolean) {
  const ok = setResourceModulePref(key, value)
  if (!ok) {
    error.value = text('至少保留一个记录子模块。', 'Keep at least one Records module enabled.')
    return
  }
  error.value = ''
}

function toggleSwitch(group: 'general' | 'series', key: string, value: boolean) {
  try {
    setDisplayPreference(group, key, value)
    error.value = ''
  } catch {
    error.value = text('无法保存设置，请重试。', 'Could not save preferences. Please try again.')
  }
}

function changeSelect(group: 'general' | 'series', key: string, event: Event) {
  const target = event.target as HTMLSelectElement
  try {
    setDisplayPreference(group, key, target.value)
    error.value = ''
  } catch {
    error.value = text('无法保存设置，请重试。', 'Could not save preferences. Please try again.')
  } finally {
    const saved = (group === 'general' ? generalPreferences : seriesPreferences) as Record<string, string | boolean>
    target.value = String(saved[key])
  }
}
</script>

<template>
  <div class="library-preferences">
    <p v-if="error" role="alert">{{ error }}</p>
    <fieldset v-if="activeSection !== 'series'" :disabled="disabled" data-testid="library-preferences">
      <legend>{{ text('媒体库', 'Media library') }}</legend>
      <div class="preferences-card">
        <div v-for="item in generalToggles" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <BpSwitch
            :model-value="Boolean(generalPreferences[item.key])"
            :data-testid="'general-' + item.key"
            :aria-label="text(item.zh, item.en)"
            :disabled="disabled"
            @update:model-value="value => toggleSwitch('general', item.key, value)"
          />
        </div>
        <label v-for="item in scopeSelects" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <select :data-testid="'general-' + item.key" :value="item.key === 'dailyPicks' && generalPreferences.dailyPicks === 'movies' ? 'movie' : generalPreferences[item.key]" @change="changeSelect('general', item.key, $event)">
            <option value="all">{{ item.key === 'dailyPicks' ? text('电影与电视剧', 'Movies and TV') : text('开启', 'On') }}</option>
            <option value="movie">{{ text('仅电影显示', 'Movies only') }}</option>
            <option value="tv">{{ text('仅电视剧显示', 'TV only') }}</option>
            <option v-if="item.key !== 'dailyPicks'" value="off">{{ text('关闭', 'Off') }}</option>
          </select>
        </label>
        <label class="preference-row">
          <span>{{ text('媒体排序', 'Media sort order') }}</span>
          <select
            data-testid="general-sort"
            :value="generalPreferences.sort"
            @change="changeSelect('general', 'sort', $event)"
          >
            <option value="title">{{ text('名称', 'Name') }}</option>
            <option value="added">{{ text('添加时间', 'Added time') }}</option>
            <option value="rating">{{ text('评分', 'Rating') }}</option>
          </select>
        </label>
        <label class="preference-row">
          <span>{{ text('文件排序', 'File sort order') }}</span>
          <select
            data-testid="general-fileSort"
            :value="generalPreferences.fileSort"
            @change="changeSelect('general', 'fileSort', $event)"
          >
            <option value="name">{{ text('名称', 'Name') }}</option>
            <option value="modified">{{ text('修改时间', 'Modified time') }}</option>
            <option value="created">{{ text('创建时间', 'Created time') }}</option>
            <option value="size">{{ text('大小', 'Size') }}</option>
          </select>
        </label>
        <label class="preference-row">
          <span>{{ text('默认布局', 'Default layout') }}</span>
          <select
            data-testid="general-defaultLayout"
            :value="generalPreferences.defaultLayout === 'list' ? 'list' : 'grid'"
            @change="changeSelect('general', 'defaultLayout', $event)"
          >
            <option value="grid">{{ text('网格', 'Grid') }}</option>
            <option value="list">{{ text('列表', 'List') }}</option>
          </select>
        </label>
        <div v-for="item in rememberToggles" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <BpSwitch
            :model-value="Boolean(generalPreferences[item.key])"
            :data-testid="'general-' + item.key"
            :aria-label="text(item.zh, item.en)"
            :disabled="disabled"
            @update:model-value="value => toggleSwitch('general', item.key, value)"
          />
        </div>
      </div>
    </fieldset>
    <fieldset v-if="activeSection !== 'library'" :disabled="disabled" data-testid="series-preferences">
      <legend>{{ text('系列与版本', 'Series & versions') }}</legend>
      <div class="preferences-card">
        <div v-for="item in seriesToggles" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <BpSwitch
            :model-value="Boolean(seriesPreferences[item.key])"
            :data-testid="'series-' + item.key"
            :aria-label="text(item.zh, item.en)"
            :disabled="disabled"
            @update:model-value="value => toggleSwitch('series', item.key, value)"
          />
        </div>
        <label v-for="item in versions" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <select :data-testid="'series-' + item.key" :value="seriesPreferences[item.key]" :disabled="item.key === 'defaultVersion' && !seriesPreferences.mergeVersions" @change="changeSelect('series', item.key, $event)">
            <option value="auto">{{ text('自动', 'Automatic') }}</option>
            <option value="largest">{{ text('优先较大文件', 'Prefer larger files') }}</option>
            <option value="smallest">{{ text('优先较小文件', 'Prefer smaller files') }}</option>
          </select>
        </label>
      </div>
    </fieldset>
    <fieldset v-if="activeSection !== 'series'" :disabled="disabled" data-testid="optional-module-preferences">
      <legend>{{ text('可选模块', 'Optional Modules') }}</legend>
      <div class="preferences-card">
        <div v-for="item in optionalModuleToggles" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <BpSwitch
            :model-value="resourceModulePrefs[item.key]"
            :data-testid="'optional-module-' + item.key"
            :aria-label="text(item.zh, item.en)"
            :disabled="disabled"
            @update:model-value="value => toggleResourceModule(item.key, value)"
          />
        </div>
      </div>
    </fieldset>
    <fieldset v-if="activeSection !== 'series'" :disabled="disabled" data-testid="resource-module-preferences">
      <legend>{{ text('资源库 - 可选模块', 'Library - Optional Modules') }}</legend>
      <div class="preferences-card">
        <div v-for="item in resourceModuleToggles" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <BpSwitch
            :model-value="resourceModulePrefs[item.key]"
            :data-testid="'resource-module-' + item.key"
            :aria-label="text(item.zh, item.en)"
            :disabled="disabled"
            @update:model-value="value => toggleResourceModule(item.key, value)"
          />
        </div>
      </div>
    </fieldset>
    <fieldset v-if="activeSection !== 'series'" :disabled="disabled" data-testid="records-module-preferences">
      <legend>{{ text('记录 - 可选模块', 'Records - Optional Modules') }}</legend>
      <div class="preferences-card">
        <div v-for="item in recordsModuleToggles" :key="item.key" class="preference-row">
          <span>{{ text(item.zh, item.en) }}</span>
          <BpSwitch
            :model-value="resourceModulePrefs[item.key]"
            :data-testid="'records-module-' + item.key"
            :aria-label="text(item.zh, item.en)"
            :disabled="disabled"
            @update:model-value="value => toggleResourceModule(item.key, value)"
          />
        </div>
      </div>
    </fieldset>
  </div>
</template>

<style scoped>
.library-preferences {
  display: grid;
  gap: 28px;
  color: var(--bp-text-primary);
}
fieldset {
  min-width: 0;
  border: 0;
  padding: 0;
  margin: 0;
}
legend {
  padding: 0;
  margin-bottom: 12px;
  font-size: var(--bp-type-supporting-size);
  font-weight: var(--bp-weight-semibold);
  color: var(--bp-text-secondary);
}
.preferences-card {
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
  overflow: hidden;
  background: var(--bp-surface-elevated);
}
.preference-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  min-height: var(--bp-settings-row-min);
  padding: 12px 18px;
  font-size: var(--bp-type-body-size);
}
.preference-row + .preference-row {
  border-top: 1px solid var(--bp-border-subtle);
}
select {
  max-width: 55%;
  height: var(--bp-input-height);
  padding: 0 10px;
  border: 1px solid var(--bp-border-strong);
  border-radius: var(--bp-radius-sm);
  background: var(--bp-surface-subtle);
  color: var(--bp-text-primary);
  font: inherit;
  font-size: var(--bp-type-supporting-size);
}
select:focus-visible {
  outline: var(--bp-stroke-focus) solid var(--bp-border-focus);
  outline-offset: 2px;
}
fieldset:disabled,
select:disabled {
  opacity: var(--bp-disabled-opacity);
}
p[role='alert'] {
  color: var(--bp-status-danger);
  font-size: var(--bp-type-supporting-size);
  margin: 0;
}
@media (max-width: 480px) {
  .preference-row {
    gap: 12px;
    padding: 12px;
  }
  select {
    max-width: 50%;
  }
}
</style>
