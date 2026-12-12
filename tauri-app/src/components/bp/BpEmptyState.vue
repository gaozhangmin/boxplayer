<script setup lang="ts">
import BpButton from './BpButton.vue'
import BpIcon from './BpIcon.vue'

withDefaults(
  defineProps<{
    icon?: string
    title: string
    description?: string
    actionLabel?: string
    actionIcon?: string
    compact?: boolean
  }>(),
  {
    icon: 'folder-open',
    description: undefined,
    actionLabel: undefined,
    actionIcon: undefined,
    compact: false,
  },
)

const emit = defineEmits<{
  action: []
}>()
</script>

<template>
  <div class="bp-empty" :class="{ 'is-compact': compact }">
    <div class="bp-empty__icon" aria-hidden="true">
      <slot name="icon">
        <BpIcon :name="icon" size="xl" :stroke-width="1.5" />
      </slot>
    </div>
    <h3 class="bp-empty__title">{{ title }}</h3>
    <p v-if="description" class="bp-empty__desc">{{ description }}</p>
    <div v-if="$slots.actions || actionLabel" class="bp-empty__actions">
      <slot name="actions">
        <BpButton v-if="actionLabel" variant="primary" pill :icon="actionIcon" @click="emit('action')">
          {{ actionLabel }}
        </BpButton>
      </slot>
    </div>
  </div>
</template>

<style scoped>
.bp-empty {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 40px var(--bp-space-4);
  max-width: 380px;
}

.bp-empty.is-compact {
  padding: var(--bp-space-6) var(--bp-space-4);
}

.bp-empty__icon {
  color: var(--bp-text-tertiary);
  margin-bottom: var(--bp-space-4);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bp-empty__title {
  margin: 0;
  font-size: var(--bp-type-section-title-size);
  font-weight: var(--bp-type-section-title-weight);
  line-height: var(--bp-type-section-title-lh);
  color: var(--bp-text-primary);
}

.bp-empty__desc {
  margin: var(--bp-space-2) 0 0;
  font-size: var(--bp-type-supporting-size);
  line-height: var(--bp-type-supporting-lh);
  color: var(--bp-text-secondary);
}

.bp-empty__actions {
  margin-top: var(--bp-space-5);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--bp-space-2);
}
</style>
