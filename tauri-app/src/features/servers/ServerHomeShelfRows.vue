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
import ServerHomeShelfItem from './ServerHomeShelfItem.vue'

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
  <ServerHomeShelfItem
    v-for="row in shownRows"
    :key="row.key"
    :row="row"
    :portrait="portrait"
    :display="display"
  />
</template>
