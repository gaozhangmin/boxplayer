<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ListVideo, Play, Trash2 } from 'lucide-vue-next'
import { useI18n } from '@/lib/i18n'
import { asAppError } from '@/platform/native'
import { driver } from '@/features/sources/drivers'
import type { Account, SourceEntry } from '@/features/sources/contracts'
import { isMountedPlaylist, openMountedPlaylistQueue, resolveMountedPlaylist } from '@/features/sources/mountedPlaylist'
import { removeVideoPlaylist, savedVideoPlaylists, saveVideoPlaylist, type SavedVideoPlaylist } from '@/features/sources/savedVideoPlaylists'

const props = defineProps<{ account: Account; rows: SourceEntry[]; folder: string }>()
const { t } = useI18n()
const visible = ref(false)
const busy = ref(false)
const error = ref('')
const saved = ref<SavedVideoPlaylist[]>([])
const available = computed(() => props.rows.filter(entry => isMountedPlaylist(props.account, entry)))
let request = 0

function close() {
  request++
  busy.value = false
  visible.value = false
}

watch([() => props.account.id, () => props.account.providerId, () => props.account.baseUrl, () => props.account.userId, () => props.folder], close)
onBeforeUnmount(close)

function show() {
  visible.value = true
  error.value = ''
  try { saved.value = savedVideoPlaylists(props.account) }
  catch (failure) { error.value = asAppError(failure).message }
}

async function run(action: (current: () => boolean, account: Account) => Promise<void>) {
  if (busy.value) return
  const generation = ++request
  const account = { ...props.account }
  const current = () => visible.value && generation === request
  busy.value = true
  error.value = ''
  try {
    await action(current, account)
    if (current()) saved.value = savedVideoPlaylists(account)
  } catch (failure) {
    if (current()) error.value = asAppError(failure).message
  } finally {
    if (current()) busy.value = false
  }
}

function importList(entry: SourceEntry) {
  return run(async (current, account) => {
    const resolved = await resolveMountedPlaylist(account, entry, driver(account), current)
    if (resolved && current()) {
      saveVideoPlaylist(account, { manifestId: entry.id, name: entry.name, entries: resolved })
    }
  })
}

function play(list: SavedVideoPlaylist) {
  return run(async (current, account) => {
    await openMountedPlaylistQueue(account.id, list.entries)
    if (current()) close()
  })
}

function remove(list: SavedVideoPlaylist) {
  return run(async (_, account) => removeVideoPlaylist(account, list.manifestId))
}
</script>

<template>
  <button type="button" class="playlist-trigger" :title="t('savedM3uPlaylists')"
    :aria-label="t('savedM3uPlaylists')" @click="show">
    <ListVideo :size="17" />
  </button>
  <a-modal :visible="visible" :title="t('savedM3uPlaylists')" :footer="false" @cancel="close">
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="playlist-lists">
      <section v-if="available.length">
        <h3>{{ t('importM3uPlaylist') }}</h3>
        <a-button v-for="entry in available" :key="entry.id" long :disabled="busy" @click="importList(entry)">
          {{ entry.name }}
        </a-button>
      </section>
      <section>
        <h3>{{ t('savedM3uPlaylists') }}</h3>
        <p v-if="!saved.length">{{ t('noSavedM3uPlaylists') }}</p>
        <div v-for="list in saved" :key="list.manifestId" class="saved-playlist-row">
          <a-button long :disabled="busy" @click="play(list)">
            <template #icon><Play :size="15" /></template>
            <span>{{ list.name }} · {{ list.entries.length }}</span>
          </a-button>
          <a-button :disabled="busy" :aria-label="`${t('removeSavedM3uPlaylist')} ${list.name}`" @click="remove(list)">
            <Trash2 :size="15" />
          </a-button>
        </div>
      </section>
    </div>
  </a-modal>
</template>

<style scoped>
.playlist-trigger {
  display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%;
  border: 1px solid var(--color-border-2); background: var(--color-fill-1); color: inherit;
}
.playlist-lists { display: grid; gap: 16px; max-height: 50vh; overflow-y: auto; }
.playlist-lists section { display: grid; gap: 8px; min-width: 0; }
.saved-playlist-row { display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr) auto; }
.saved-playlist-row span { overflow: hidden; text-overflow: ellipsis; }
</style>
