<script lang="ts">
import type { BrowseRoute, ServerItem } from './workspace'

export interface ServerWorkspaceHomeRow {
  key: string
  title: string
  route: BrowseRoute
  items: ServerItem[]
  viewport: { height?: number; scrollLeft?: number }
  requested: boolean
  loading: boolean
  error?: string
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import HomeShelfViewport from '../library/electron/HomeShelfViewport.vue'
import type { Account } from '../sources/contracts'
import ServerPosterRow from './electron/ServerPosterRow.vue'
import ServerResumeRow from './electron/ServerResumeRow.vue'
import type { HomeArtworkSource } from './homeArtwork'

const props = defineProps<{
  row: ServerWorkspaceHomeRow
  account: Account
  portrait: boolean
  readArtwork: HomeArtworkSource['read']
}>()
const emit = defineEmits<{
  visible: [visible: boolean]
  inViewport: [visible: boolean]
  select: [item: ServerItem]
  play: [item: ServerItem]
  context: [event: MouseEvent, item: ServerItem]
  more: []
  retry: []
}>()
const landscape = computed(() => !props.portrait || props.row.key === 'resume')
</script>

<template>
  <HomeShelfViewport :snapshot="row.viewport" :landscape="landscape"
    :reserve-height="!row.requested || (row.loading && !row.items.length)"
    report-viewport @visible="emit('visible', $event)" @in-viewport="emit('inViewport', $event)">
    <ServerResumeRow v-if="row.key === 'resume' && row.requested && !row.loading && !row.error"
      :title="row.title" :account="account" :items="row.items" :read-artwork="readArtwork"
      @play="emit('play', $event)" @context="(event, item) => emit('context', event, item)" />
    <ServerPosterRow v-else fit-to-card :title="row.title" :items="row.items" :account="account"
      :landscape="landscape" :error="row.error" :loading="row.loading" :read-artwork="readArtwork" more
      @select="emit('select', $event)" @more="emit('more')" @retry="emit('retry')"
      @context="(event, item) => emit('context', event, item)" />
  </HomeShelfViewport>
</template>
