<script setup lang="ts">
import BpEmptyState from '@/components/bp/BpEmptyState.vue'
import { t } from './i18n'

const props = withDefaults(
  defineProps<{
    home?: boolean
  }>(),
  {
    home: false,
  },
)

const emit = defineEmits<{
  add: []
}>()
</script>

<template>
  <BpEmptyState
    class="source-empty-state"
    :icon="props.home ? 'Film' : 'folder-open'"
    :title="props.home ? t('source.emptyHomeTitle') : t('source.emptyFilesTitle')"
    :description="props.home ? t('source.emptyHomeDescription') : t('source.emptyFilesDescription')"
    :action-label="t('source.emptyAdd')"
    action-icon="add"
    @action="emit('add')"
  />
</template>
