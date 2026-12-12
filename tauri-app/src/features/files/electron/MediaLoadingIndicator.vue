<script setup lang="ts">
import BpLoading from '@/components/bp/BpLoading.vue'

withDefaults(
  defineProps<{
    size?: 'sm' | 'md' | 'lg' | number
    label?: string
  }>(),
  {
    size: 'md',
    label: undefined,
  },
)
</script>

<template>
  <BpLoading :size="size" :label="label" class="media-loading-indicator" />
</template>
