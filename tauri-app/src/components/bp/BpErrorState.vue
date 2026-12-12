<script setup lang="ts">
import BpButton from './BpButton.vue'
import BpIcon from './BpIcon.vue'

withDefaults(
  defineProps<{
    title?: string
    message: string
    retryLabel?: string
    variant?: 'inline' | 'page'
    retrying?: boolean
  }>(),
  {
    title: '加载失败',
    retryLabel: '重试',
    variant: 'inline',
    retrying: false,
  },
)

const emit = defineEmits<{
  retry: []
}>()
</script>

<template>
  <div v-if="variant === 'inline'" class="bp-error-banner" role="alert">
    <BpIcon name="alert" size="sm" class="bp-error-banner__icon" />
    <span class="bp-error-banner__text">{{ message }}</span>
    <BpButton
      v-if="retryLabel"
      variant="ghost"
      size="sm"
      :loading="retrying"
      class="bp-error-banner__retry"
      @click="emit('retry')"
    >
      {{ retryLabel }}
    </BpButton>
  </div>
  <div v-else class="bp-error-page" role="alert">
    <BpIcon name="alert" size="xl" :stroke-width="1.5" class="bp-error-page__icon" />
    <h3 class="bp-error-page__title">{{ title }}</h3>
    <p class="bp-error-page__desc">{{ message }}</p>
    <BpButton v-if="retryLabel" variant="primary" pill :loading="retrying" @click="emit('retry')">
      {{ retryLabel }}
    </BpButton>
  </div>
</template>

<style scoped>
.bp-error-banner {
  display: flex;
  align-items: center;
  gap: var(--bp-space-3);
  padding: var(--bp-space-3) var(--bp-space-4);
  border-radius: var(--bp-radius-sm);
  background: var(--bp-status-danger-bg);
  color: var(--bp-status-danger);
  font-size: var(--bp-type-supporting-size);
}

.bp-error-banner__icon {
  flex-shrink: 0;
}

.bp-error-banner__text {
  flex: 1;
  min-width: 0;
  line-height: 1.4;
}

.bp-error-banner__retry {
  color: var(--bp-status-danger);
}

.bp-error-page {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 40px var(--bp-space-4);
  max-width: 380px;
}

.bp-error-page__icon {
  color: var(--bp-status-danger);
  margin-bottom: var(--bp-space-4);
}

.bp-error-page__title {
  margin: 0;
  font-size: var(--bp-type-section-title-size);
  font-weight: var(--bp-type-section-title-weight);
  color: var(--bp-text-primary);
}

.bp-error-page__desc {
  margin: var(--bp-space-2) 0 var(--bp-space-5);
  font-size: var(--bp-type-supporting-size);
  color: var(--bp-text-secondary);
  line-height: var(--bp-type-supporting-lh);
}
</style>
