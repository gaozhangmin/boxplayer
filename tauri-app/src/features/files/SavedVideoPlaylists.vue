<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ListVideo, Play, Trash2 } from 'lucide-vue-next'
import { Modal } from '@arco-design/web-vue'
import { useI18n } from '@/lib/i18n'
import { asAppError, nativeCall } from '@/platform/native'
import { driver } from '@/features/sources/drivers'
import type { SourceEntry } from '@/features/sources/contracts'
import type { LocalEntry } from '@/platform/contracts'
import { isMountedPlaylist, openMountedPlaylistQueue, resolveMountedPlaylist, type MountedPlaylistEntry } from '@/features/sources/mountedPlaylist'
import { removeVideoPlaylist, savedVideoPlaylists, saveVideoPlaylist, type SavedVideoPlaylist, type VideoPlaylistSource } from '@/features/sources/savedVideoPlaylists'

const props = defineProps<{
  source: VideoPlaylistSource; rows?: (SourceEntry | LocalEntry)[]; folder?: string; embedded?: boolean
}>()
const emit = defineEmits<{ played: [] }>()
const { t } = useI18n()
const visible = ref(false)
const busy = ref(false)
const error = ref('')
const saved = ref<SavedVideoPlaylist[]>([])
const address = ref('')
const available = computed(() => (props.rows ?? []).filter(entry => {
  if ('localSourceId' in props.source) return !entry.isDirectory && /\.m3u8?$/i.test(entry.name)
  return !('web' in props.source) && isMountedPlaylist(props.source, entry)
}))
let request = 0

function close() {
  request++
  busy.value = false
  visible.value = false
}

watch([() => JSON.stringify(props.source), () => props.folder], close)
onBeforeUnmount(close)

function show() {
  visible.value = true
  error.value = ''
  try { saved.value = savedVideoPlaylists(props.source) }
  catch (failure) { error.value = asAppError(failure).message }
}

async function run(action: (current: () => boolean, source: VideoPlaylistSource) => Promise<void>) {
  if (busy.value) return
  const generation = ++request
  const source = { ...props.source }
  const current = () => visible.value && generation === request
  busy.value = true
  error.value = ''
  try {
    await action(current, source)
    if (current()) saved.value = savedVideoPlaylists(source)
  } catch (failure) {
    if (current()) error.value = asAppError(failure).message
  } finally {
    if (current()) busy.value = false
  }
}

function importList(entry: SourceEntry | LocalEntry) {
  return run(async (current, source) => {
    const manifestId = 'relativePath' in entry ? entry.relativePath : entry.id
    if ('web' in source) return
    const entries = 'localSourceId' in source
      ? await nativeCall<MountedPlaylistEntry[]>('local_video_playlist_entries', {
        sourceId: source.localSourceId, relativePath: manifestId,
      })
      : await resolveMountedPlaylist(source, entry, driver(source), current)
    if (entries && current()) saveVideoPlaylist(source, { manifestId, name: entry.name, entries })
  })
}

function importWeb() {
  const url = address.value.trim()
  if (!url) return
  return run(async (current, source) => {
    const list = await nativeCall<SavedVideoPlaylist>('remote_video_playlist_snapshot', { address: url })
    if (current()) {
      saveVideoPlaylist(source, list)
      address.value = ''
    }
  })
}

function play(list: SavedVideoPlaylist) {
  return run(async (current, source) => {
    if ('web' in source) {
      await nativeCall('player_open_saved_web_playlist', { entries: list.entries })
    } else if ('localSourceId' in source) {
      await nativeCall('player_open_catalog_queue', {
        entries: list.entries.map(entry => ({ ...entry, sourceId: source.localSourceId, local: true })),
        index: 0, loopPlayback: false,
      })
    } else {
      await openMountedPlaylistQueue(source.id, list.entries)
    }
    if (current()) {
      close()
      emit('played')
    }
  })
}

function remove(list: SavedVideoPlaylist) {
  return run(async (_, account) => removeVideoPlaylist(account, list.manifestId))
}
</script>

<template>
  <button type="button" class="playlist-trigger" :title="t('savedM3uPlaylists')"
    :class="{ 'playlist-trigger-embedded': embedded }" :aria-label="t('savedM3uPlaylists')"
    :aria-expanded="embedded ? visible : undefined" @click="embedded && visible ? close() : show()">
    <ListVideo :size="17" />
    <span v-if="embedded">{{ t('savedM3uPlaylists') }}</span>
  </button>
  <component v-if="!embedded || visible" :is="embedded ? 'section' : Modal"
    v-bind="embedded ? { class: 'playlist-embedded' } : { visible, title: t('savedM3uPlaylists'), footer: false, onCancel: close }">
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="playlist-lists">
      <form v-if="'web' in source" class="saved-playlist-row" @submit.prevent="importWeb">
        <a-input v-model="address" inputmode="url" :placeholder="t('m3uAddress')" :aria-label="t('m3uAddress')"
          :disabled="busy" :max-length="4096" />
        <a-button html-type="submit" :disabled="busy || !address.trim()">{{ t('m3uImport') }}</a-button>
      </form>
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
  </component>
</template>

<style scoped>
.playlist-trigger {
  display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%;
  border: 1px solid var(--color-border-2); background: var(--color-fill-1); color: inherit;
}
.playlist-trigger-embedded { width: auto; display: inline-flex; gap: 8px; border-radius: 8px; padding: 0 10px; margin-top: 12px; }
.playlist-embedded { margin-top: 12px; }
.playlist-lists { display: grid; gap: 16px; max-height: 50vh; overflow-y: auto; }
.playlist-lists section { display: grid; gap: 8px; min-width: 0; }
.saved-playlist-row { display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr) auto; }
.saved-playlist-row span { overflow: hidden; text-overflow: ellipsis; }
</style>
