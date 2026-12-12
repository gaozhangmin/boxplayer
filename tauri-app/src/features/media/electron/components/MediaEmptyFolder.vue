<script setup lang="ts">
import MediaEmptyFolder from '@/features/files/electron/MediaEmptyFolder.vue'

defineOptions({ name: 'MediaEmptyFolder' })

defineProps<{
  title?: string
  description?: string
}>()
</script>

<template>
  <MediaEmptyFolder :title="title" :description="description" />
</template>
