<script setup lang="ts">
import HomeShelfViewport from '../library/electron/HomeShelfViewport.vue'
import UnifiedMediaRow from '../library/electron/UnifiedMediaRow.vue'
import type { ServerHomeRow, ServerHomeShelfDisplay } from './ServerHomeShelfRows.vue'

defineProps<{
  row: ServerHomeRow
  portrait: boolean
  display: ServerHomeShelfDisplay
}>()
</script>

<template>
  <HomeShelfViewport
    report-viewport
    :snapshot="display.snapshot(row.key)"
    :landscape="row.key === 'resume' || !portrait"
    :reserve-height="row.needsPreview && !row.items.length"
    @visible="visible => display.visibility(row, visible, false)"
    @in-viewport="visible => display.visibility(row, visible, true)"
  >
    <UnifiedMediaRow :row="display.row(row)" :retrying="row.loading" />
  </HomeShelfViewport>
</template>
