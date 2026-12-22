<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import SavedPlaylistRecovery from './SavedPlaylistRecovery.vue'
import { ListVideo, Play, Trash2 } from 'lucide-vue-next'
import { Modal } from '@arco-design/web-vue'
import { useI18n } from '@/lib/i18n'
import { asAppError, nativeCall } from '@/platform/native'
import { driver } from '@/features/sources/drivers'
import type { SourceEntry } from '@/features/sources/contracts'
import type { LocalEntry } from '@/platform/contracts'
import { isMountedPlaylist, openMountedPlaylistQueue, resolveMountedPlaylist, type MountedPlaylistEntry } from '@/features/sources/mountedPlaylist'
import { removeVideoPlaylist, restoreVideoPlaylist, type RemovedVideoPlaylist, inspectSavedVideoPlaylists, type PlaylistRead, saveVideoPlaylist, type SavedVideoPlaylist, type VideoPlaylistSource } from '@/features/sources/savedVideoPlaylists'

const props = defineProps<{
  source: VideoPlaylistSource; rows?: (SourceEntry | LocalEntry)[]; folder?: string; embedded?: boolean; hideWebImport?: boolean; refreshKey?: number
}>()
const emit = defineEmits<{ played: [] }>()
const inlineOnly = computed(() => Boolean(props.embedded && props.hideWebImport))
const { t, language } = useI18n()
const visible = ref(inlineOnly.value)
const busy = ref(false)
const error = ref('')
const saved = ref<SavedVideoPlaylist[]>([])
const address = ref('')
const snapshotError=shallowRef<Exclude<PlaylistRead, { kind: 'ready' }>>()
const undo=ref<RemovedVideoPlaylist>(),notice=ref(''),undoButton=ref<HTMLButtonElement>()
const listRoot=ref<HTMLElement>(), triggerButton=ref<HTMLButtonElement>(), retryButton=ref<HTMLButtonElement>()
function readCurrent() {
  const result = inspectSavedVideoPlaylists(props.source)
  saved.value = result.kind === 'ready' ? result.lists : []
  snapshotError.value = result.kind === 'ready' ? undefined : result
  return result.kind === 'ready'
}
async function focusRetry() {
  const before = document.activeElement
  await nextTick()
  if (document.activeElement === before || document.activeElement === document.body)
    retryButton.value?.focus({ preventScroll: true })
}
async function retryRead(event:MouseEvent){
  const before=document.activeElement,button=event.currentTarget
  const useKeys=event.detail===0&&before===button
  if(!readCurrent())return
  await nextTick()
  if(useKeys&&document.activeElement===document.body) {
    const root = listRoot.value
    // Some legacy saved lists have no playable entries. Never hand Enter from
    // Retry to a remove button, even when it is the only enabled row action.
    const target = root?.querySelector<HTMLElement>('input:not(:disabled), [data-list-play]:not(:disabled), .saved-empty') ?? root
    target?.focus({ preventScroll: true })
  }
}

const available = computed(() => (props.rows ?? []).filter(entry => {
  if ('localSourceId' in props.source) return !entry.isDirectory && /\.m3u8?$/i.test(entry.name)
  return !('web' in props.source) && isMountedPlaylist(props.source, entry)
}))
let request = 0

function close() {
  request++
  busy.value = false
  visible.value = false
  saved.value=[];snapshotError.value=undefined;error.value='';notice.value='';undo.value=undefined;address.value=''
}

function collapseEmbedded() {
  // Keep the draft only while this same source and parent dialog remain mounted.
  const draft = address.value
  close()
  address.value = draft
}
async function embeddedKey(event: KeyboardEvent) {
  if (!props.embedded || inlineOnly.value || !visible.value || event.key !== 'Escape'
      || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  event.stopPropagation(); event.preventDefault()
  collapseEmbedded()
  await nextTick()
  triggerButton.value?.focus({ preventScroll: true })
}
watch(inlineOnly, value => {
  if (value) {
    visible.value = true
    error.value = ''
    readCurrent()
  }
}, { immediate: true })
watch(() => props.refreshKey, () => {
  if (inlineOnly.value) readCurrent()
})
watch([() => JSON.stringify(props.source), () => props.folder], () => {
  if (inlineOnly.value) {
    error.value = ''
    notice.value = ''
    undo.value = undefined
    readCurrent()
    return
  }
  close()
})
onBeforeUnmount(close)

function show() {
  visible.value = true
  error.value = ''
  readCurrent()
}

async function run(action: (current: () => boolean, source: VideoPlaylistSource) => Promise<void>) {
  if (busy.value || snapshotError.value || !visible.value) return
  const generation = ++request
  const source = { ...props.source }
  const current = () => visible.value && generation === request
  busy.value = true
  error.value = ''
  try {
    await action(current, source)
    if (current()) readCurrent()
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
      if (!inlineOnly.value) close()
      emit('played')
    }
  })
}

function remove(list:SavedVideoPlaylist,event:MouseEvent){
  const previous=event.currentTarget,byKey=event.detail===0&&document.activeElement===previous
  return run(async(current,source)=>{
    const removed=removeVideoPlaylist(source,list.manifestId)
    if(!current()||!removed)return
    undo.value=removed;notice.value=''
    await nextTick()
    if(byKey&&current()&&(document.activeElement===previous||document.activeElement===document.body))undoButton.value?.focus({preventScroll:true})
  })
}
async function restore(event:MouseEvent){
  const snapshot=undo.value;if(!snapshot)return
  const previous=event.currentTarget,byKey=event.detail===0&&document.activeElement===previous
  let owner:(()=>boolean)|undefined
  await run(async(current,source)=>{
    const restored=restoreVideoPlaylist(source,snapshot)
    if(!current())return
    owner=current;undo.value=undefined
    notice.value=restored?(language.value==='en'?'Playlist restored.':'播放列表已恢复。'):(language.value==='en'?'A newer copy is already saved.':'已保留重新导入的版本。')
  })
  await nextTick()
  if(byKey&&owner?.()&&(document.activeElement===previous||document.activeElement===document.body))
    [...(listRoot.value?.querySelectorAll<HTMLElement>('[data-list-play]')||[])].find(el=>el.dataset.listPlay===snapshot.list.manifestId)?.focus({preventScroll:true})
}
</script>

<template>
  <button v-if="!inlineOnly" ref="triggerButton" type="button" class="playlist-trigger" @keydown="embeddedKey" :title="t('savedM3uPlaylists')"
    :class="{ 'playlist-trigger-embedded': embedded }" :aria-label="t('savedM3uPlaylists')"
    :aria-expanded="embedded ? visible : undefined" @click="embedded && visible ? collapseEmbedded() : show()">
    <ListVideo :size="17" />
    <span v-if="embedded">{{ t('savedM3uPlaylists') }}</span>
  </button>
  <component v-if="!embedded || visible" :is="embedded ? 'section' : Modal"
    v-bind="embedded ? { class: 'playlist-embedded' } : { visible, title: t('savedM3uPlaylists'), footer: false, onCancel: close }">
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="snapshotError" class="playlist-recovery" @keydown="embeddedKey">
      <p role="alert">{{ t(snapshotError.kind === 'damaged' ? 'm3uStorageDamaged' : 'm3uStorageUnavailable') }}</p>
      <button ref="retryButton" type="button" class="playlist-list-retry" @click="retryRead">{{t('retry')}}</button>
      <SavedPlaylistRecovery v-if="snapshotError.kind === 'damaged'" :ticket="snapshotError.ticket" @retry-focus="focusRetry" />
    </div>
    <div v-else ref="listRoot" class="playlist-lists" tabindex="-1" @keydown="embeddedKey">
      <form v-if="'web' in source && !hideWebImport" class="saved-playlist-row" @submit.prevent="importWeb">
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
        <p v-if="!saved.length" class="saved-empty" role="status" tabindex="-1">{{ t('noSavedM3uPlaylists') }}</p>
        <div v-for="list in saved" :key="list.manifestId" class="saved-playlist-row">
          <a-button long :data-list-play="list.manifestId" :disabled="busy||!list.entries.length" @click="play(list)">
            <template #icon><Play :size="15" /></template>
            <span>{{ list.name }} · {{ list.entries.length }}</span>
          </a-button>
          <a-button :disabled="busy" :aria-label="`${t('removeSavedM3uPlaylist')} ${list.name}`" @click="remove(list,$event)">
            <Trash2 :size="15" />
          </a-button>
        </div>
      </section>
      <div v-if="undo" class="playlist-receipt"><span role="status">{{language==='en'?'Removed: ':'已移除：'}}{{undo.list.name}}</span><button ref="undoButton" type="button" class="playlist-undo" @click="restore">{{language==='en'?'Undo':'撤销'}}</button></div><p v-else-if="notice" role="status">{{notice}}</p>
    </div>
  </component>
</template>

<style scoped>
.playlist-trigger {
  display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%;
  border: 1px solid var(--color-border-2); background: var(--color-fill-1); color: inherit;
}
.playlist-trigger-embedded { width: auto; height: 36px; display: inline-flex; align-items: center; gap: 8px; border-radius: 10px; padding: 0 12px; margin-top: 14px; font-size: 13px; font-weight: 500; cursor: pointer; transition: border-color 140ms ease, background 140ms ease; }
.playlist-trigger-embedded:hover { border-color: var(--primary); }
.playlist-embedded { margin-top: 12px; padding: 14px; border: 1px solid var(--border); border-radius: 12px; background: color-mix(in srgb, var(--secondary) 32%, transparent); }
.playlist-lists { display: grid; gap: 16px; max-height: 50vh; overflow-y: auto; }
.playlist-lists section { display: grid; gap: 8px; min-width: 0; }
.saved-playlist-row { display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr) auto; }
.saved-playlist-row span { overflow: hidden; text-overflow: ellipsis; }
</style>

<style scoped>.playlist-recovery,.playlist-receipt{display:flex;align-items:center;gap:8px;flex-wrap:wrap;overflow-wrap:anywhere}.playlist-recovery p{margin:0}.playlist-receipt span{min-width:0}.playlist-undo,.playlist-list-retry{font:inherit;color:var(--primary);border:0;background:transparent;cursor:pointer;padding:5px 8px}.playlist-undo:focus-visible,.playlist-list-retry:focus-visible{outline:2px solid currentColor;outline-offset:2px}</style>
