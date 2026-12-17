<script setup lang="ts">
import { generalPreferences, displayScopeAllows } from './seriesVersionPreferences'
import { computed, ref, watch } from 'vue'
import tmdbVerticalLogo from './tmdb_vertical_logo.svg'
import { t } from '@/features/files/electron/i18n'
import { fetchExternalRatings, type ExternalRatings } from '@/components/media-detail/externalRatings'

const props = defineProps<{
  rating?: number
  criticRating?: number
  isMovie?: boolean
  serverRating?: boolean
  imdbId?: string
  tmdbId?: number
}>()

const external = ref<ExternalRatings>({})

watch(
  () => [props.imdbId, props.tmdbId, props.isMovie] as const,
  async ([imdbId, tmdbId, isMovie], _, onCleanup) => {
    external.value = {}
    if (!imdbId && !tmdbId) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    const fetched = await fetchExternalRatings({ imdbId, tmdbId, isMovie: isMovie === true }, controller.signal)
    if (!controller.signal.aborted) external.value = fetched
  },
  { immediate: true },
)

const community = computed(() => Number.isFinite(props.rating) && (props.rating || 0) > 0 ? props.rating : undefined)
const critic = computed(() => {
  if (Number.isFinite(props.criticRating) && (props.criticRating || 0) > 0) return Math.round(props.criticRating!)
  return external.value.rottenTomatoesCritic
})
const imdb = computed(() => external.value.imdb)
const trakt = computed(() => external.value.trakt)
const audience = computed(() => external.value.rottenTomatoesAudience)
const visible = computed(() => displayScopeAllows(generalPreferences.ratings, props.isMovie === true)
  && (community.value !== undefined || critic.value !== undefined || imdb.value !== undefined || trakt.value !== undefined || audience.value !== undefined))
</script>

<template>
  <div v-if="visible" class="media-source-ratings" aria-label="媒体评分">
    <span v-if="community !== undefined" class="media-source-rating" :aria-label="`${serverRating ? t('mediaServer.communityRating') : 'TMDB'} ${community.toFixed(1)}`">
      <span v-if="serverRating">{{ t('mediaServer.communityRating') }}</span>
      <img v-else class="media-source-rating-logo tmdb" :src="tmdbVerticalLogo" alt="" />
      <strong>{{ community.toFixed(1) }}</strong>
    </span>
    <span v-if="imdb !== undefined" class="media-source-rating" :aria-label="`IMDb ${imdb.toFixed(1)}`">
      <span class="media-source-rating-pill imdb" aria-hidden="true">IMDb</span>
      <strong>{{ imdb.toFixed(1) }}</strong>
    </span>
    <span v-if="trakt !== undefined" class="media-source-rating" :aria-label="`Trakt ${trakt.toFixed(1)}`">
      <svg class="media-source-rating-logo" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10.5" fill="#9f42c6" />
        <path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m7.5 12.2 3 3 6-6.2" />
      </svg>
      <strong>{{ trakt.toFixed(1) }}</strong>
    </span>
    <span v-if="critic !== undefined" class="media-source-rating" :aria-label="`烂番茄 ${critic}%`">
      <svg v-if="critic >= 60" class="media-source-rating-logo" viewBox="0 0 100 100" aria-hidden="true">
        <path fill="#24a148" d="M49 18 39 5l-3 18c-9-7-18-8-25-6 8 4 13 9 15 15C9 39 3 51 5 65c3 20 21 33 45 33s42-13 45-33c2-17-8-31-29-36 7-5 12-10 15-17-9 0-19 3-27 11z" />
        <path fill="#f04438" d="M50 25c27 0 43 14 40 38-3 18-19 29-40 29S13 81 10 63c-3-24 13-38 40-38z" />
      </svg>
      <svg v-else class="media-source-rating-logo" viewBox="0 0 100 100" aria-hidden="true">
        <path fill="#47a447" d="M50 12c12 10 24 6 34 16-4 14 10 24 6 38-12 6-18 20-34 22-12-8-26 2-36-10 2-14-14-24-8-38 12-6 20-18 38-28z" />
      </svg>
      <strong>{{ critic }}%</strong>
    </span>
    <span v-if="audience !== undefined" class="media-source-rating" :aria-label="`爆米花 ${audience}%`">
      <svg class="media-source-rating-logo" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#facc15" d="M7.5 9.5a2.8 2.8 0 0 1 2.2-3.4 3 3 0 0 1 4.8-.2 2.7 2.7 0 0 1 2.5 3.6H7.5z" />
        <path fill="#ef4444" d="M6.8 9.5h10.4l-1.3 11a1.5 1.5 0 0 1-1.5 1.3H9.6a1.5 1.5 0 0 1-1.5-1.3l-1.3-11z" />
        <path fill="#fff" d="M9.6 9.5h1.5l.4 12.3h-1.3zm3.3 0h1.5l-.6 12.3h-1.3z" />
      </svg>
      <strong>{{ audience }}%</strong>
    </span>
  </div>
</template>

<style scoped>
.media-source-ratings { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; min-height: 26px; }
.media-source-rating { display: inline-flex; align-items: center; gap: 6px; color: inherit; font-size: 15px; line-height: 1; }
.media-source-rating-logo { display: block; width: 20px; height: 20px; object-fit: contain; flex: 0 0 auto; }
.media-source-rating-logo.tmdb { width: 30px; height: 22px; }
.media-source-rating-pill.imdb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 5px;
  border-radius: 4px;
  background: #f5c518;
  color: #111;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.1;
}
</style>
