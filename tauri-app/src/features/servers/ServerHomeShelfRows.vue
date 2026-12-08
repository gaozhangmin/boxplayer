<script lang="ts">
import type { BrowseRoute, ServerItem } from './workspace'
import type { UnifiedLibraryRow } from '../library/electron/types'

export interface ServerHomeChoice {
  key: string
  title: string
  route: BrowseRoute
}

export interface ServerHomeRow extends ServerHomeChoice {
  items: ServerItem[]
  error?: string
  loading: boolean
  needsPreview: boolean
}

export interface ServerHomeShelfDisplay {
  row: (row: ServerHomeRow) => UnifiedLibraryRow
  snapshot: (key: string) => { height?: number; scrollLeft?: number }
  visibility: (row: ServerHomeRow, visible: boolean, inViewport: boolean) => void
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import HomeShelfViewport from '../library/electron/HomeShelfViewport.vue'
import UnifiedMediaRow from '../library/electron/UnifiedMediaRow.vue'

const props = defineProps<{
  rows: ServerHomeRow[]
  homeKeys: string[]
  portrait: boolean
  leadKind?: 'resume' | 'latest'
  display: ServerHomeShelfDisplay
}>()

const selectedKeys = computed(() => new Set(props.homeKeys))
const shownRows = computed<ServerHomeRow[]>(previous => {
  const leadKind = props.leadKind
  const selected = leadKind ? selectedKeys.value : undefined
  const next = props.rows.filter(row => {
    if (leadKind && (row.key === 'resume' || row.key === 'latest' && leadKind === 'latest')) {
      return !!row.error && !row.items.length
    }
    return (!selected || selected.has(row.key))
      && (row.items.length > 0 || !!row.error || row.loading || row.needsPreview)
  })
  return previous?.length === next.length && previous.every((row, index) => row === next[index])
    ? previous : next
})
</script>

<template>
  <HomeShelfViewport
    v-for="row in shownRows"
    :key="row.key"
    v-memo="[row, display, portrait, row.needsPreview && !row.items.length]"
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
