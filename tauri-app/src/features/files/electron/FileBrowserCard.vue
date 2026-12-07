<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import { Folder, Download } from 'lucide-vue-next'
import FileTypeIcon from './FileTypeIcon.vue'
import { observeFilePreview } from '../adapters/observeFilePreview'
import {sourceArtwork,remoteThumbnail} from '../thumbnails'

const props = withDefaults(defineProps<{
  sourceId?: string
  fileId?: string
  video?: boolean
  filename?: string
  icon?: string
  category?: string
  fileSize?: number
  name: string
  directory: boolean
  poster?: string
  thumbnail?: string
  sizeText?: string
  seasonLabel?: string
  mode?: 'grid' | 'list'
  selection?: boolean
  selected?: boolean
  downloadable?: boolean
  downloadLabel?: string
  deferArtwork?: boolean
}>(), { mode: 'grid', thumbnail: '', sizeText: '', selection: false, selected: false })

const failedPoster = ref<string>()
const poster = computed(() => props.poster && props.poster !== failedPoster.value ? props.poster : '')
watch(() => props.poster, () => { failedPoster.value = undefined })

const root=ref<HTMLElement>(),resolved=ref('')
let stopObserving: (() => void) | undefined
let version = 0
const nearViewport = ref(false)
const artworkFocused = ref(false)
const mountArtwork = computed(() => !props.deferArtwork || nearViewport.value || artworkFocused.value)
async function load(){const current=++version;resolved.value='';if(poster.value||props.directory||!props.sourceId||!props.fileId)return
 const active=()=>current===version
 let image=nativeImage(props.thumbnail)?props.thumbnail!:await sourceArtwork(props.sourceId,props.fileId,props.thumbnail||'',active)
 if(!image&&props.video&&active())image=await remoteThumbnail(props.sourceId,props.fileId,active)
 if(active())resolved.value=image||''
}
watch(()=>[props.sourceId,props.fileId,props.directory,props.thumbnail,poster.value],()=>{if(nearViewport.value)void load()})
onMounted(() => {
  if (!root.value) return
  stopObserving = observeFilePreview(root.value, () => {
    nearViewport.value = true
    void load()
  })
})
onUnmounted(() => { version++; stopObserving?.() })
const nativeImage=(value:string|undefined)=>!!value&&(/^(data:image\/|mscache:\/\/localhost\/file-thumbnail\?)/.test(value)||/^https?:\/\/mscache\.localhost\/file-thumbnail\?/.test(value))
const image=computed(()=>poster.value||resolved.value||(nativeImage(props.thumbnail)?props.thumbnail!:''))
const imageFailed = ref(false)
watch(() => image.value, () => { imageFailed.value = false })
const showThumbnail = computed(() => !!image.value && !imageFailed.value)

function onImageError() {
  if (poster.value) failedPoster.value = poster.value
  else imageFailed.value = true
}

const emit = defineEmits<{ open: [event: MouseEvent]; context: [event: MouseEvent]; download: [] }>()
</script>

<template>
  <div ref="root" class="folder-browser-entry" :class="{ 'folder-browser-entry-list': mode === 'list' }" @focusin="artworkFocused = true">
  <button type="button" class="folder-browser-card" :class="{ 'folder-browser-card-list': mode === 'list' }" :aria-label="name" @click="emit('open', $event)" @contextmenu.prevent="emit('context', $event)">
    <span class="folder-browser-art">
      <template v-if="mountArtwork">
        <img v-if="showThumbnail" :src="image" loading="lazy" alt="" @error="onImageError" />
        <Folder v-else-if="directory" :size="mode === 'list' ? 28 : 56" aria-hidden="true" />
        <FileTypeIcon v-else :filename="filename || name" :icon="icon" :category="category" :file-size="fileSize" :size="mode === 'list' ? 28 : 56" />
      </template>
      <input v-if="selection" type="checkbox" :checked="selected" tabindex="-1" :aria-label="name" />
    </span>
    <span class="folder-browser-info">
      <strong :title="name">{{ name }}</strong>
      <small v-if="seasonLabel" class="folder-browser-season">{{ seasonLabel }}</small>
      <small v-if="mode === 'list' && !directory && sizeText">{{ sizeText }}</small>
    </span>
  </button>
  <button v-if="downloadable && !selection && mode === 'list'" type="button" class="folder-browser-download" data-glass-control="off" :aria-label="downloadLabel" @click.stop="emit('download')"><Download :size="22" /></button>
  </div>
</template>

<style scoped>
.folder-browser-entry{min-width:0}.folder-browser-entry-list{display:flex;align-items:center}.folder-browser-entry-list>.folder-browser-card{flex:1;min-width:0}.folder-browser-download{flex-shrink:0;padding:12px;border:0;background:transparent;color:var(--color-text-2);cursor:pointer}.folder-browser-download:focus-visible{outline:2px solid #ff8b25}
.folder-browser-card{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;width:100%;max-width:100%;min-width:0;padding:0;border:0;background:transparent;color:var(--color-text-1);text-align:left;cursor:pointer}
.folder-browser-art{position:relative;width:100%;aspect-ratio:2/3;background:var(--secondary);box-shadow:inset 0 0 0 1px var(--border);transition:background-color .16s ease,box-shadow .16s ease;border-radius:16px;display:grid;place-items:center;color:#ff8b25;overflow:hidden}
.folder-browser-art img{width:100%;height:100%;object-fit:cover}
.folder-browser-art input{position:absolute;top:8px;right:8px;accent-color:#ff8b25}
.folder-browser-card strong{display:block;width:100%;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.folder-browser-info{width:100%;display:flex;flex-direction:column;gap:4px;min-width:0;max-width:100%}
.folder-browser-info small{font-size:12px;color:var(--color-text-3);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.folder-browser-card-list{flex-direction:row;align-items:center;gap:16px;padding:16px;border-bottom:1px solid var(--color-border-2)}
.folder-browser-card-list .folder-browser-art{width:86px;height:129px;flex-shrink:0;border-radius:8px}
.folder-browser-card-list .folder-browser-info{flex:1;width:0}
.folder-browser-card-list strong{font-size:14px;white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.folder-browser-card:hover .folder-browser-art,
.folder-browser-card:focus-visible .folder-browser-art{background:color-mix(in srgb,var(--secondary) 88%,var(--foreground));box-shadow:inset 0 0 0 1px var(--border)}
.folder-browser-art:has(input:checked){background:color-mix(in srgb,var(--primary) 16%,var(--secondary));box-shadow:inset 0 0 0 2px var(--primary)}
.folder-browser-card:hover .folder-browser-art:has(input:checked){background:color-mix(in srgb,var(--primary) 24%,var(--secondary));box-shadow:inset 0 0 0 2px var(--primary)}
.folder-browser-card:focus-visible{outline:2px solid #ff8b25;outline-offset:-2px}
</style>
