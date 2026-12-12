<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Play } from 'lucide-vue-next'
import { useI18n } from '@/lib/i18n'
import { useFileSourcesStore } from '@/stores/fileSources'
import { asAppError } from '@/platform/native'
import { message } from '@/features/files/adapters/sourceServices'
import type { DriveFileItem } from '@/features/files/electron/mediaTypes'
import { loadFolderExtras, playFolderExtra, type FolderExtra } from '../folderExtras'

const props = defineProps<{ file: DriveFileItem }>()
const { t } = useI18n()
const sources = useFileSourcesStore()
const account = computed(() => sources.accounts.find(account => account.id === props.file.userId))
const extras = ref<FolderExtra[]>([])
const groups = computed(() => (['trailers', 'specialFeatures'] as const).map(title => ({
  title, items: extras.value.filter(item => item.kind === title),
})).filter(group => group.items.length))

watch([() => props.file, account], async ([file, source], _, onCleanup) => {
  const request = new AbortController()
  onCleanup(() => request.abort())
  extras.value = []
  try {
    const result = await loadFolderExtras(file, source, request.signal)
    if (!request.signal.aborted) extras.value = result
  } catch {
    // A listing failure must not interrupt the main detail page.
  }
}, { immediate: true, flush: 'sync' })

async function play(extra: FolderExtra) {
  try { await playFolderExtra(props.file, extra) }
  catch (error) { message.error(asAppError(error).message) }
}
</script>

<template>
  <section v-for="group in groups" :key="group.title" class="folder-extras">
    <h3>{{ t(group.title) }}</h3>
    <div class="extra-rail">
      <button v-for="extra in group.items" :key="extra.file.id" type="button" @click="play(extra)">
        <Play :size="18" aria-hidden="true" />
        <span :title="extra.file.name">{{ extra.file.name }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.extra-rail { display: flex; gap: 12px; overflow-x: auto; padding: 4px; }
.extra-rail button {
  display: flex; align-items: center; gap: 12px; flex: 0 0 auto; max-width: 280px;
  padding: 12px 16px; border: 1px solid var(--control-border); border-radius: 12px;
  background: var(--control-surface); color: inherit; cursor: pointer; text-align: start;
}
.extra-rail svg { flex: none; }
.extra-rail span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
