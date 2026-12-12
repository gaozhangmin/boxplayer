<script setup lang="ts">
import BpIcon from './BpIcon.vue'

withDefaults(
  defineProps<{
    title: string
    subtitle?: string
    imageUrl?: string
    ratio?: '2:3' | '16:9' | '1:1'
    badge?: string
    unwatched?: boolean
    watched?: boolean
    progress?: number
    placeholderIcon?: string
    showMoreButton?: boolean
  }>(),
  {
    subtitle: undefined,
    imageUrl: undefined,
    ratio: '2:3',
    badge: undefined,
    unwatched: false,
    watched: false,
    progress: undefined,
    placeholderIcon: 'Film',
    showMoreButton: false,
  },
)

const emit = defineEmits<{
  open: []
  play: []
  more: [event: MouseEvent]
}>()
</script>

<template>
  <article class="bp-poster-card" :class="`is-${ratio.replace(':', '-')}`" @click="emit('open')">
    <div class="bp-poster-card__media">
      <img v-if="imageUrl" :src="imageUrl" :alt="title" loading="lazy" class="bp-poster-card__img" />
      <div v-else class="bp-poster-card__placeholder" aria-hidden="true">
        <BpIcon :name="placeholderIcon" size="lg" />
      </div>
      <div class="bp-poster-card__frame" aria-hidden="true" />
      <span v-if="unwatched" class="bp-poster-card__unwatched" title="未观看" />
      <span v-else-if="watched" class="bp-poster-card__badge is-watched">
        <BpIcon name="check" :size="12" :stroke-width="2.5" />
      </span>
      <span v-if="badge" class="bp-poster-card__badge">{{ badge }}</span>
      <div v-if="progress !== undefined && progress > 0 && progress < 1" class="bp-poster-card__progress">
        <div class="bp-poster-card__progress-fill" :style="{ width: `${Math.round(progress * 100)}%` }" />
      </div>
      <button
        v-if="showMoreButton"
        type="button"
        class="bp-poster-card__more"
        aria-label="更多操作"
        @click.stop="emit('more', $event)"
      >
        <BpIcon name="more" size="sm" />
      </button>
    </div>
    <div class="bp-poster-card__meta">
      <div class="bp-poster-card__title">{{ title }}</div>
      <div v-if="subtitle" class="bp-poster-card__subtitle">{{ subtitle }}</div>
    </div>
  </article>
</template>

<style scoped>
.bp-poster-card {
  display: flex;
  flex-direction: column;
  gap: var(--bp-space-2);
  cursor: pointer;
  min-width: 0;
}

.bp-poster-card__media {
  position: relative;
  width: 100%;
  overflow: hidden;
  border-radius: var(--bp-card-radius-md);
  background: var(--bp-surface-subtle);
}

.bp-poster-card.is-2-3 .bp-poster-card__media {
  aspect-ratio: var(--bp-poster-ratio-portrait);
}

.bp-poster-card.is-16-9 .bp-poster-card__media {
  aspect-ratio: var(--bp-poster-ratio-landscape);
}

.bp-poster-card.is-1-1 .bp-poster-card__media {
  aspect-ratio: var(--bp-poster-ratio-square);
}

.bp-poster-card__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.2s ease;
}

.bp-poster-card:hover .bp-poster-card__img {
  transform: scale(1.02);
}

.bp-poster-card__placeholder {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--bp-text-tertiary);
  opacity: 0.45;
}

.bp-poster-card__frame {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  border: 1px solid var(--bp-border-subtle);
  pointer-events: none;
}

.bp-poster-card__unwatched {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 10px;
  height: 10px;
  border-radius: var(--bp-radius-pill);
  background: var(--bp-media-unwatched);
  box-shadow: 0 0 0 2px var(--bp-surface-elevated);
}

.bp-poster-card__badge {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 6px;
  border-radius: var(--bp-radius-xs);
  background: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary);
  font-size: var(--bp-type-caption-size);
  font-weight: var(--bp-weight-semibold);
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.bp-poster-card__progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: rgba(255, 255, 255, 0.24);
}

.bp-poster-card__progress-fill {
  height: 100%;
  background: var(--bp-brand-primary);
}

.bp-poster-card__more {
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: var(--bp-radius-pill);
  background: var(--bp-surface-player);
  color: var(--bp-text-on-media);
  display: grid;
  place-items: center;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.bp-poster-card:hover .bp-poster-card__more,
.bp-poster-card__more:focus-visible {
  opacity: 1;
}

.bp-poster-card__meta {
  display: flex;
  flex-direction: column;
  gap: var(--bp-space-0-5);
  min-width: 0;
}

.bp-poster-card__title {
  font-size: var(--bp-type-body-strong-size);
  font-weight: var(--bp-type-body-strong-weight);
  line-height: var(--bp-type-body-strong-lh);
  color: var(--bp-text-primary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.bp-poster-card__subtitle {
  font-size: var(--bp-type-supporting-size);
  line-height: var(--bp-type-supporting-lh);
  color: var(--bp-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
