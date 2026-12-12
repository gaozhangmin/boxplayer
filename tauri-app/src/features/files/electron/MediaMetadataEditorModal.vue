<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Film, Search, Tv } from 'lucide-vue-next'
import { BpButton, BpDialog, BpLoading, BpSearchField, BpSelect } from '@/components/bp'
import type { MediaLibraryItem, MediaLibraryTvSeriesItem, TmdbSearchResult } from './mediaTypes'
import { TmdbService, tmdbImageUrl } from '../adapters/tmdb'
import { applyTmdbMovieMatch, applyTmdbTvEpisodeMatch, applyTmdbTvSeasonMatch, applyTmdbTvWholeMatch } from './mediaMetadataEditor'

const props = defineProps<{
  visible: boolean
  item: MediaLibraryItem
  initialSeasonNumber?: number
  initialEpisodeNumber?: number
  defaultsToWholeTvSeries?: boolean
}>()

const emit = defineEmits<{
  close: []
  save: [item: MediaLibraryItem]
}>()

type SearchType = 'movie' | 'tv'
type TvApplyScope = 'whole' | 'season' | 'episode'
type CandidateSeason = { seasonNumber: number; name: string; episodeCount: number }
const tmdb = TmdbService.getInstance()
const query = ref('')
const searchType = ref<SearchType>('movie')
const loading = ref(false)
const applying = ref(false)
const error = ref('')
const results = ref<TmdbSearchResult[]>([])
const selected = ref<TmdbSearchResult | null>(null)
const scope = ref<TvApplyScope>('whole')
const targetSeasonNumber = ref(1)
const targetEpisodeNumber = ref(1)
const sourceSeasonNumber = ref(1)
const sourceEpisodeNumber = ref(1)
const sourceDetailLoading = ref(false)
const sourceEpisodes = ref<Array<{ episodeNumber: number; name: string }>>([])

const localSeasons = computed(() => [...(props.item.seasons || [])].sort((a, b) => a.seasonNumber - b.seasonNumber))
const targetSeason = computed(() => localSeasons.value.find((season) => season.seasonNumber === targetSeasonNumber.value))
const localEpisodes = computed(() => [...(targetSeason.value?.episodes || [])].sort((a, b) => a.episodeNumber - b.episodeNumber))
const candidateSeasons = computed<CandidateSeason[]>(() => {
  const seasons = (selected.value as any)?.seasons || []
  return seasons.filter((season: any) => Number(season.season_number) > 0).map((season: any) => ({
    seasonNumber: Number(season.season_number),
    name: season.name || `第 ${season.season_number} 季`,
    episodeCount: Number(season.episode_count) || 0
  }))
})
const canApply = computed(() => {
  if (!selected.value || applying.value) return false
  if (searchType.value === 'movie') return true
  if (scope.value === 'whole') return true
  if (!targetSeason.value || !sourceSeasonNumber.value) return false
  if (scope.value === 'episode') return Boolean(localEpisodes.value.some((episode) => episode.episodeNumber === targetEpisodeNumber.value) && sourceEpisodes.value.some((episode) => episode.episodeNumber === sourceEpisodeNumber.value))
  return true
})

const preferredTvScope = (): TvApplyScope => {
  if (props.defaultsToWholeTvSeries) return 'whole'
  if (localEpisodes.value.length > 0) return 'episode'
  if (localSeasons.value.length > 0) return 'season'
  return 'whole'
}

const titleOf = (item: TmdbSearchResult) => item.title || item.name || item.original_title || item.original_name || `TMDB #${item.id}`
const dateOf = (item: TmdbSearchResult) => item.release_date || item.first_air_date || ''
const posterOf = (item: TmdbSearchResult) => tmdbImageUrl(item.poster_path)

const resetTargets = () => {
  targetSeasonNumber.value = props.initialSeasonNumber && localSeasons.value.some((season) => season.seasonNumber === props.initialSeasonNumber)
    ? props.initialSeasonNumber
    : localSeasons.value[0]?.seasonNumber || 1
  targetEpisodeNumber.value = props.initialEpisodeNumber && localEpisodes.value.some((episode) => episode.episodeNumber === props.initialEpisodeNumber)
    ? props.initialEpisodeNumber
    : localEpisodes.value[0]?.episodeNumber || 1
}

const search = async () => {
  const keyword = query.value.trim()
  if (!keyword) return
  loading.value = true
  error.value = ''
  selected.value = null
  results.value = []
  try {
    const response = await tmdb.searchMedia(keyword, searchType.value === 'tv')
    results.value = searchType.value === 'tv' ? response.tv : response.movies
    if (!results.value.length) error.value = '没有找到匹配的 TMDB 条目'
  } catch (searchError: any) {
    error.value = searchError?.message || 'TMDB 搜索失败'
  } finally {
    loading.value = false
  }
}

const loadSourceSeason = async () => {
  if (searchType.value !== 'tv' || !selected.value || !sourceSeasonNumber.value) return
  sourceDetailLoading.value = true
  sourceEpisodes.value = []
  try {
    const detail = await tmdb.getTvByTmdbId(selected.value.id, sourceSeasonNumber.value)
    sourceEpisodes.value = (detail?.current_season?.episodes || []).map((episode) => ({ episodeNumber: episode.episode_number, name: episode.name }))
    sourceEpisodeNumber.value = sourceEpisodes.value[0]?.episodeNumber || 1
  } finally {
    sourceDetailLoading.value = false
  }
}

const selectCandidate = (item: TmdbSearchResult) => {
  selected.value = item
  error.value = ''
  if (searchType.value !== 'tv') return
  scope.value = preferredTvScope()
  sourceSeasonNumber.value = candidateSeasons.value.some((season: CandidateSeason) => season.seasonNumber === targetSeasonNumber.value)
    ? targetSeasonNumber.value
    : candidateSeasons.value[0]?.seasonNumber || 1
  void loadSourceSeason()
}

const applySelection = async () => {
  if (!selected.value || !canApply.value) return
  applying.value = true
  error.value = ''
  try {
    if (searchType.value === 'movie') {
      const movie = await tmdb.getMovieByTmdbId(selected.value.id)
      if (!movie) throw new Error('无法获取电影详情')
      emit('save', applyTmdbMovieMatch(props.item, movie))
      return
    }

    if (scope.value === 'whole') {
      const seasonNumbers = [...new Set((props.item.seasons || []).map((season) => season.seasonNumber).filter((season) => season > 0))]
      if (!seasonNumbers.length) seasonNumbers.push(1)
      const details = (await Promise.all(seasonNumbers.map((season) => tmdb.getTvByTmdbId(selected.value!.id, season)))).filter((detail): detail is MediaLibraryTvSeriesItem => Boolean(detail))
      if (!details.length) throw new Error('无法获取电视剧详情')
      emit('save', applyTmdbTvWholeMatch(props.item, details))
      return
    }

    const detail = await tmdb.getTvByTmdbId(selected.value.id, sourceSeasonNumber.value)
    if (!detail) throw new Error('无法获取所选季详情')
    if (scope.value === 'season') {
      emit('save', applyTmdbTvSeasonMatch(props.item, targetSeasonNumber.value, detail))
    } else {
      emit('save', applyTmdbTvEpisodeMatch(props.item, targetSeasonNumber.value, targetEpisodeNumber.value, detail, sourceEpisodeNumber.value))
    }
  } catch (applyError: any) {
    error.value = applyError?.message || '应用 TMDB 元数据失败'
  } finally {
    applying.value = false
  }
}

watch(() => props.visible, (visible) => {
  if (!visible) return
  query.value = props.item.name
  searchType.value = props.item.type === 'tv' ? 'tv' : 'movie'
  results.value = []
  selected.value = null
  error.value = ''
  resetTargets()
  scope.value = preferredTvScope()
  void search()
})
watch(searchType, () => {
  results.value = []
  selected.value = null
  error.value = ''
})
watch(targetSeasonNumber, () => {
  targetEpisodeNumber.value = localEpisodes.value[0]?.episodeNumber || 1
})
watch(sourceSeasonNumber, () => void loadSourceSeason())
</script>

<template>
  <BpDialog :open="visible" title="编辑元数据" :width="920" modal-class="tmdb-metadata-modal" @close="emit('close')">
    <div class="tmdb-editor">
      <div class="tmdb-search-toolbar">
        <div class="tmdb-segmented" role="radiogroup" aria-label="媒体类型">
          <button type="button" role="radio" :aria-checked="searchType === 'movie'" :class="{ active: searchType === 'movie' }" @click="searchType = 'movie'">
            <Film :size="14" />电影
          </button>
          <button type="button" role="radio" :aria-checked="searchType === 'tv'" :class="{ active: searchType === 'tv' }" @click="searchType = 'tv'">
            <Tv :size="14" />电视剧
          </button>
        </div>
        <div class="tmdb-search-row">
          <BpSearchField v-model="query" placeholder="搜索 TMDB 电影或电视剧" @enter="search" />
          <BpButton variant="primary" :loading="loading" @click="search">
            <Search :size="15" />搜索
          </BpButton>
        </div>
      </div>

      <div class="tmdb-current-path" :title="item.driveFiles?.[0]?.path">
        当前媒体：{{ item.name }}
        <span v-if="item.driveFiles?.[0]?.path">· {{ item.driveFiles[0].path }}</span>
      </div>

      <div v-if="loading" class="tmdb-status"><BpLoading size="sm" />正在搜索 TMDB...</div>
      <div v-else-if="error && !selected" class="tmdb-status error">{{ error }}</div>
      <div v-else-if="results.length" class="tmdb-results">
        <button v-for="result in results" :key="result.id" type="button" class="tmdb-result-card" :class="{ selected: selected?.id === result.id }" @click="selectCandidate(result)">
          <div class="tmdb-result-leading">
            <div class="tmdb-poster">
              <img v-if="posterOf(result)" :alt="titleOf(result)" :src="posterOf(result)" loading="lazy" />
              <component :is="searchType === 'tv' ? Tv : Film" v-else :size="30" />
              <span v-if="selected?.id === result.id" class="tmdb-selected-mark"><Check :size="14" /></span>
            </div>
            <strong>{{ titleOf(result) }}</strong>
            <span>{{ dateOf(result).slice(0, 4) || '年份未知' }}</span>
          </div>
          <div class="tmdb-result-details">
            <div class="tmdb-result-facts">
              <span>{{ searchType === 'tv' ? '电视剧' : '电影' }}</span>
              <span>★ {{ Number(result.vote_average || 0).toFixed(1) }}</span>
              <span>TMDB #{{ result.id }}</span>
            </div>
            <strong v-if="result.original_title || result.original_name" class="tmdb-original-title">
              {{ result.original_title || result.original_name }}
            </strong>
            <p>{{ result.overview || '暂无简介' }}</p>
          </div>
        </button>
      </div>

      <div v-if="selected" class="tmdb-apply-panel">
        <div class="tmdb-selection-summary">
          <img v-if="posterOf(selected)" :alt="titleOf(selected)" :src="posterOf(selected)" />
          <div>
            <span>已选择 TMDB 条目</span>
            <strong>{{ titleOf(selected) }}</strong>
            <small>TMDB #{{ selected.id }} · {{ dateOf(selected).slice(0, 4) || '年份未知' }}</small>
          </div>
        </div>

        <template v-if="searchType === 'tv'">
          <div class="tmdb-scope-row">
            <span>应用范围</span>
            <div class="tmdb-segmented" role="radiogroup" aria-label="应用范围">
              <button type="button" role="radio" :aria-checked="scope === 'whole'" :class="{ active: scope === 'whole' }" @click="scope = 'whole'">整部剧集</button>
              <button type="button" role="radio" :aria-checked="scope === 'season'" :class="{ active: scope === 'season' }" @click="scope = 'season'">单季</button>
              <button type="button" role="radio" :aria-checked="scope === 'episode'" :class="{ active: scope === 'episode' }" @click="scope = 'episode'">单集</button>
            </div>
          </div>

          <div v-if="scope !== 'whole'" class="tmdb-mapping-grid">
            <div class="tmdb-mapping-column">
              <h4>本地目标</h4>
              <label class="tmdb-field-row">
                <span>目标季</span>
                <BpSelect :model-value="targetSeasonNumber" @update:model-value="v => targetSeasonNumber = Number(v)">
                  <option v-for="season in localSeasons" :key="season.seasonNumber" :value="season.seasonNumber">第 {{ season.seasonNumber }} 季 · {{ season.name }}</option>
                </BpSelect>
              </label>
              <label v-if="scope === 'episode'" class="tmdb-field-row">
                <span>目标集</span>
                <BpSelect :model-value="targetEpisodeNumber" @update:model-value="v => targetEpisodeNumber = Number(v)">
                  <option v-for="episode in localEpisodes" :key="episode.episodeNumber" :value="episode.episodeNumber">E{{ episode.episodeNumber }} · {{ episode.name }}</option>
                </BpSelect>
              </label>
            </div>
            <div class="tmdb-mapping-column">
              <h4>TMDB 来源</h4>
              <label class="tmdb-field-row">
                <span>来源季</span>
                <BpSelect :model-value="sourceSeasonNumber" @update:model-value="v => sourceSeasonNumber = Number(v)">
                  <option v-for="season in candidateSeasons" :key="season.seasonNumber" :value="season.seasonNumber">第 {{ season.seasonNumber }} 季 · {{ season.name }}</option>
                </BpSelect>
              </label>
              <label v-if="scope === 'episode'" class="tmdb-field-row">
                <span>来源集</span>
                <BpSelect :model-value="sourceEpisodeNumber" :disabled="sourceDetailLoading" @update:model-value="v => sourceEpisodeNumber = Number(v)">
                  <option v-for="episode in sourceEpisodes" :key="episode.episodeNumber" :value="episode.episodeNumber">E{{ episode.episodeNumber }} · {{ episode.name }}</option>
                </BpSelect>
              </label>
            </div>
          </div>
        </template>

        <div v-if="error" class="tmdb-inline-error">{{ error }}</div>
        <div class="tmdb-actions">
          <span>只替换所选范围的元数据，网盘文件与播放记录保持不变。</span>
          <BpButton variant="secondary" @click="emit('close')">取消</BpButton>
          <BpButton variant="primary" :disabled="!canApply" :loading="applying" @click="applySelection">应用此元数据</BpButton>
        </div>
      </div>
    </div>
  </BpDialog>
</template>

<style scoped>
.tmdb-editor {
  display: grid;
  height: min(680px, calc(100vh - 150px));
  min-height: 440px;
  gap: 14px;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
}

.tmdb-search-toolbar {
  display: grid;
  grid-template-columns: auto minmax(280px, 1fr);
  gap: 12px;
  align-items: center;
}

.tmdb-search-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tmdb-search-row > :first-child {
  flex: 1;
  min-width: 0;
}

.tmdb-segmented {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: var(--bp-radius-sm);
  background: var(--bp-surface-subtle);
  border: 1px solid var(--bp-border-subtle);
}

.tmdb-segmented button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--bp-radius-xs);
  background: transparent;
  color: var(--bp-text-secondary);
  font-size: var(--bp-type-supporting-size);
  font-weight: var(--bp-weight-medium);
  cursor: pointer;
}

.tmdb-segmented button.active {
  background: var(--bp-surface-elevated);
  color: var(--bp-text-primary);
  box-shadow: var(--bp-elevation-sm);
}

.tmdb-field-row {
  display: grid;
  gap: 6px;
  margin-bottom: 10px;
  font-size: var(--bp-type-supporting-size);
  color: var(--bp-text-secondary);
}

.tmdb-current-path {
  overflow: hidden;
  color: var(--bp-text-tertiary);
  font-size: var(--bp-type-supporting-size);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tmdb-status {
  display: flex;
  min-height: 260px;
  gap: 10px;
  align-items: center;
  justify-content: center;
  color: var(--bp-text-secondary);
}

.tmdb-status.error,
.tmdb-inline-error {
  color: var(--bp-status-danger);
}

.tmdb-results {
  display: grid;
  padding: 2px 4px 8px 2px;
  gap: 10px;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  overflow-y: auto;
}

.tmdb-result-card {
  display: grid;
  min-width: 0;
  padding: 10px;
  gap: 16px;
  grid-template-columns: 122px minmax(0, 1fr);
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
  background: var(--bp-surface-elevated);
  color: var(--bp-text-primary);
  cursor: pointer;
  text-align: left;
}

.tmdb-result-card:hover,
.tmdb-result-card.selected {
  border-color: var(--bp-brand-primary);
  background: var(--bp-brand-tint);
}

.tmdb-poster {
  position: relative;
  display: grid;
  width: 100%;
  aspect-ratio: 2 / 3;
  place-items: center;
  border-radius: var(--bp-radius-sm);
  background: var(--bp-surface-subtle);
  color: var(--bp-text-tertiary);
  overflow: hidden;
}

.tmdb-result-leading {
  display: grid;
  min-width: 0;
  gap: 2px;
  align-self: center;
}

.tmdb-result-leading > strong,
.tmdb-result-leading > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tmdb-result-leading > strong {
  margin-top: 4px;
  font-size: var(--bp-type-body-strong-size);
}

.tmdb-result-leading > span {
  color: var(--bp-text-secondary);
  font-size: var(--bp-type-supporting-size);
}

.tmdb-result-details {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
  align-self: center;
  justify-content: center;
}

.tmdb-result-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.tmdb-result-facts span {
  padding: 3px 7px;
  border-radius: var(--bp-radius-xs);
  background: var(--bp-surface-subtle);
  color: var(--bp-text-secondary);
  font-size: var(--bp-type-caption-size);
}

.tmdb-original-title {
  color: var(--bp-text-secondary);
  font-size: var(--bp-type-supporting-size);
  font-weight: var(--bp-weight-semibold);
}

.tmdb-result-details p {
  display: -webkit-box;
  margin: 0;
  color: var(--bp-text-secondary);
  font-size: var(--bp-type-supporting-size);
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 6;
  overflow: hidden;
}

.tmdb-poster img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.tmdb-selected-mark {
  position: absolute;
  top: 6px;
  right: 6px;
  display: grid;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary);
  place-items: center;
}

.tmdb-apply-panel {
  display: grid;
  padding: 14px;
  gap: 14px;
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
  background: var(--bp-surface-subtle);
}

.tmdb-selection-summary {
  display: flex;
  gap: 12px;
  align-items: center;
}

.tmdb-selection-summary img {
  width: 42px;
  height: 63px;
  border-radius: var(--bp-radius-xs);
  object-fit: cover;
}

.tmdb-selection-summary div {
  display: grid;
  gap: 2px;
}

.tmdb-selection-summary span,
.tmdb-selection-summary small {
  color: var(--bp-text-secondary);
}

.tmdb-scope-row,
.tmdb-actions {
  display: flex;
  gap: 12px;
  align-items: center;
}

.tmdb-scope-row > span {
  color: var(--bp-text-secondary);
  font-weight: var(--bp-weight-semibold);
}

.tmdb-mapping-grid {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.tmdb-mapping-column {
  padding: 12px;
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-sm);
  background: var(--bp-surface-elevated);
}

.tmdb-mapping-column h4 {
  margin: 0 0 10px;
}

.tmdb-actions {
  justify-content: flex-end;
}

.tmdb-actions > span {
  margin-right: auto;
  color: var(--bp-text-secondary);
  font-size: var(--bp-type-supporting-size);
}

@media (max-width: 760px) {
  .tmdb-editor {
    height: calc(100vh - 110px);
    min-height: 0;
  }

  .tmdb-search-toolbar,
  .tmdb-mapping-grid {
    grid-template-columns: 1fr;
  }

  .tmdb-result-card {
    gap: 12px;
    grid-template-columns: 92px minmax(0, 1fr);
  }

  .tmdb-result-details p {
    -webkit-line-clamp: 4;
  }
}
</style>
