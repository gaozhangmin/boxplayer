<script setup lang="ts">
import MediaAcquisitionTasks from '@/features/media/electron/layout/aisearch/MediaAcquisitionTasks.vue'
import MediaAcquisitionTracking from '@/features/media/electron/layout/aisearch/MediaAcquisitionTracking.vue'
import MediaAcquisitionNotifications from '@/features/media/electron/layout/aisearch/MediaAcquisitionNotifications.vue'
defineProps<{view:string}>()
</script>
<template><section class="acquisition-workspace"><MediaAcquisitionTracking v-if="view==='tracking'"/><MediaAcquisitionNotifications v-else-if="view==='notifications'"/><MediaAcquisitionTasks v-else/></section></template>
<style scoped>
.acquisition-workspace {
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  padding: 18px;
  box-sizing: border-box;
  background: var(--background);
  color: var(--foreground);
}
.na-embedded-acq .acquisition-workspace {
  container: media-acquisition / inline-size;
  padding: 0;
}
.na-embedded-acq .acquisition-workspace :deep(.media-task-head),
.na-embedded-acq .acquisition-workspace :deep(.tracking-head),
.na-embedded-acq .acquisition-workspace :deep(.media-notifications-head) {
  flex-wrap: wrap;
  align-items: flex-start;
}
.na-embedded-acq .acquisition-workspace :deep(.media-task-head > div:first-child),
.na-embedded-acq .acquisition-workspace :deep(.tracking-head > div:first-child),
.na-embedded-acq .acquisition-workspace :deep(.media-notifications-head > div:first-child) {
  flex: 1 1 220px;
  min-width: 0;
}
.na-embedded-acq .acquisition-workspace :deep(.media-task-head-actions),
.na-embedded-acq .acquisition-workspace :deep(.tracking-tools),
.na-embedded-acq .acquisition-workspace :deep(.media-notifications-actions) {
  flex: 0 0 auto;
  flex-wrap: wrap;
}
.na-embedded-acq .acquisition-workspace :deep(button) {
  flex-shrink: 0;
  white-space: nowrap;
  word-break: normal;
}
.na-embedded-acq .acquisition-workspace :deep(button svg) {
  flex-shrink: 0;
}
.na-embedded-acq .acquisition-workspace :deep(.media-task-refresh),
.na-embedded-acq .acquisition-workspace :deep(.tracking-tools button),
.na-embedded-acq .acquisition-workspace :deep(.media-notifications-actions button:not(.media-notifications-clear)) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}
.na-embedded-acq .acquisition-workspace :deep(.media-task-card-head),
.na-embedded-acq .acquisition-workspace :deep(.media-task-actions) {
  flex-wrap: wrap;
}
.na-embedded-acq .acquisition-workspace :deep(.media-task-card-head strong) {
  flex: 1 1 160px;
  min-width: 0;
}
.na-embedded-acq .acquisition-workspace :deep(.media-task-list),
.na-embedded-acq .acquisition-workspace :deep(.tracking-list),
.na-embedded-acq .acquisition-workspace :deep(.media-notifications-list),
.na-embedded-acq .acquisition-workspace :deep(.tracking-main),
.na-embedded-acq .acquisition-workspace :deep(.media-notification > div) {
  min-width: 0;
}
.na-embedded-acq .acquisition-workspace :deep(.media-task-card),
.na-embedded-acq .acquisition-workspace :deep(.tracking-main),
.na-embedded-acq .acquisition-workspace :deep(.media-notification > div),
.na-embedded-acq .acquisition-workspace :deep(header p),
.na-embedded-acq .acquisition-workspace :deep(header h2) {
  overflow-wrap: anywhere;
}
.na-embedded-acq .acquisition-workspace :deep(.media-task-status),
.na-embedded-acq .acquisition-workspace :deep(.tracking-actions) {
  flex-shrink: 0;
  white-space: nowrap;
}
@container media-acquisition (max-width: 600px) {
  .na-embedded-acq .acquisition-workspace :deep(.media-task-page),
  .na-embedded-acq .acquisition-workspace :deep(.tracking-page),
  .na-embedded-acq .acquisition-workspace :deep(.media-notifications-page) {
    padding: 12px;
  }
  .na-embedded-acq .acquisition-workspace :deep(.media-task-head),
  .na-embedded-acq .acquisition-workspace :deep(.tracking-head),
  .na-embedded-acq .acquisition-workspace :deep(.media-notifications-head) {
    gap: 12px;
    padding-bottom: 16px;
  }
}
@container media-acquisition (max-width: 520px) {
  .na-embedded-acq .acquisition-workspace :deep(.media-task-head > div:first-child),
  .na-embedded-acq .acquisition-workspace :deep(.tracking-head > div:first-child),
  .na-embedded-acq .acquisition-workspace :deep(.media-notifications-head > div:first-child) {
    flex-basis: 100%;
  }
  .na-embedded-acq .acquisition-workspace :deep(.tracking-card),
  .na-embedded-acq .acquisition-workspace :deep(.media-notification) {
    grid-template-columns: auto minmax(0, 1fr);
  }
  .na-embedded-acq .acquisition-workspace :deep(.tracking-actions),
  .na-embedded-acq .acquisition-workspace :deep(.media-notification time) {
    grid-column: 2;
  }
}
</style>
