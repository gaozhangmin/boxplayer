<script setup lang="ts">
import BpEmptyState from '@/components/bp/BpEmptyState.vue'
import { useI18n } from '@/lib/i18n'

defineOptions({ name: 'MediaEmptyFolder' })

const props = withDefaults(
  defineProps<{
    title?: string
    description?: string
  }>(),
  {
    title: undefined,
    description: undefined,
  },
)

const { language } = useI18n()
</script>

<template>
  <BpEmptyState
    icon="folder-open"
    :title="props.title || (language === 'en' ? 'Empty folder' : '空文件夹')"
    :description="props.description"
    class="empty-folder"
  />
</template>
