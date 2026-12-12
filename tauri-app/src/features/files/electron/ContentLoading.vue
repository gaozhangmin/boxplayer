<script setup lang="ts">
import BpLoading from '@/components/bp/BpLoading.vue'

withDefaults(
  defineProps<{
    size?: 'sm' | 'md' | 'lg' | number
    label?: string
  }>(),
  {
    size: 'lg',
    label: undefined,
  },
)
</script>

<template>
  <div class="content-loading">
    <BpLoading :size="size" :label="label" />
  </div>
</template>

<style scoped>
.content-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 160px;
  width: 100%;
  padding: var(--bp-space-6);
}
</style>
