<script setup lang="ts">
import BpTooltip from '@/components/bp/BpTooltip.vue'

defineProps<{ title?: string; placement?: string }>()
</script>

<template>
  <BpTooltip :title="title" :placement="placement">
    <slot />
  </BpTooltip>
</template>
