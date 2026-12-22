<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue'
import { Folder, Download } from 'lucide-vue-next'
import FileTypeIcon from './FileTypeIcon.vue'
import { useFilePreviewVisibility } from '../adapters/observeFilePreview'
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

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|heic|heif|avif|tiff?)$/i
const VIDEO_EXT_RE = /\.(mp4|mkv|mov|avi|wmv|flv|webm|m4v|ts|m2ts|rmvb|mpg|mpeg|iso)$/i
const isPreviewableMedia = computed(() => {
  if (props.directory) return false
  if (props.video || props.category === 'video' || props.category === 'image') return true
  const name = props.filename || props.name || ''
  return IMAGE_EXT_RE.test(name) || VIDEO_EXT_RE.test(name)
})

const resolved = ref('')
const { root, showArtwork: mountArtwork, loadPreview, focusIn, focusOut } = useFilePreviewVisibility(() => props.deferArtwork)
let version = 0
async function load() {
  const current = ++version
  resolved.value = ''
  if (!loadPreview.value || poster.value || !isPreviewableMedia.value || !props.sourceId || !props.fileId) return
  const active = () => current === version && loadPreview.value
  let image = nativeImage(props.thumbnail) ? props.thumbnail : await sourceArtwork(props.sourceId, props.fileId, props.thumbnail || '', active)
  if (!image && props.video && active()) image = await remoteThumbnail(props.sourceId, props.fileId, active)
  if (active()) resolved.value = image || ''
}
watch([loadPreview, () => props.sourceId, () => props.fileId, () => props.directory,
  () => props.thumbnail, () => props.video, () => props.category, () => props.filename, () => props.name, poster], () => void load())
onUnmounted(() => { version++ })
const nativeImage=(value:string|undefined)=>!!value&&(/^(data:image\/|mscache:\/\/localhost\/file-thumbnail\?)/.test(value)||/^https?:\/\/mscache\.localhost\/file-thumbnail\?/.test(value))
const image=computed(()=>poster.value||resolved.value||(isPreviewableMedia.value&&nativeImage(props.thumbnail)?props.thumbnail!:''))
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
  <div ref="root" class="folder-browser-entry" :class="{ 'folder-browser-entry-list': mode === 'list' }" @focusin="focusIn" @focusout="focusOut">
  <button type="button" class="folder-browser-card" :class="{ 'folder-browser-card-list': mode === 'list' }" :aria-label="name" @click="emit('open', $event)" @contextmenu.prevent="emit('context', $event)">
    <span class="folder-browser-art" :class="{ selected: selection && selected }">
      <template v-if="mountArtwork">
        <img v-if="showThumbnail" :src="image" loading="lazy" decoding="async" alt="" @error="onImageError" />
        <Folder v-else-if="directory" :size="mode === 'list' ? 26 : 40" aria-hidden="true" />
        <FileTypeIcon v-else :filename="filename || name" :icon="icon" :category="category" :file-size="fileSize" :size="mode === 'list' ? 26 : 40" />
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
.folder-browser-entry{min-width:0}.folder-browser-entry-list{display:flex;align-items:center}.folder-browser-entry-list>.folder-browser-card{flex:1;min-width:0}.folder-browser-download{flex-shrink:0;padding:12px;border:0;background:transparent;color:var(--bp-text-secondary);cursor:pointer}.folder-browser-download:focus-visible{outline:var(--bp-stroke-focus) solid var(--bp-border-focus)}
.folder-browser-card{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;width:100%;max-width:100%;min-width:0;padding:0;border:0;background:transparent;color:var(--bp-text-primary);text-align:left;cursor:pointer}
.folder-browser-art{position:relative;width:100%;aspect-ratio:var(--bp-poster-ratio-portrait);background:var(--bp-surface-subtle);box-shadow:inset 0 0 0 1px var(--bp-border-subtle);border-radius:var(--bp-card-radius-md);display:grid;place-items:center;color:var(--bp-brand-primary);overflow:hidden}
.folder-browser-art img{width:100%;height:100%;object-fit:cover}
.folder-browser-art input{position:absolute;top:8px;right:8px;accent-color:var(--bp-brand-primary)}
.folder-browser-card strong{display:block;width:100%;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.folder-browser-info{width:100%;display:flex;flex-direction:column;gap:4px;min-width:0;max-width:100%}
.folder-browser-info small{font-size:12px;color:var(--bp-text-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.folder-browser-card-list{flex-direction:row;align-items:center;gap:16px;padding:16px;border-bottom:1px solid var(--bp-border-subtle)}
.folder-browser-card-list .folder-browser-art{width:86px;height:129px;flex-shrink:0;border-radius:var(--bp-card-radius-sm)}
.folder-browser-card-list .folder-browser-info{flex:1;width:0}
.folder-browser-card-list strong{font-size:14px;white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.folder-browser-card:hover .folder-browser-art,
.folder-browser-card:focus-visible .folder-browser-art{background:color-mix(in srgb,var(--secondary) 88%,var(--foreground));box-shadow:inset 0 0 0 1px var(--border)}
.folder-browser-art.selected{background:color-mix(in srgb,var(--primary) 16%,var(--secondary));box-shadow:inset 0 0 0 2px var(--primary)}
.folder-browser-card:hover .folder-browser-art.selected{background:color-mix(in srgb,var(--primary) 24%,var(--secondary));box-shadow:inset 0 0 0 2px var(--primary)}
.folder-browser-card:focus-visible{outline:var(--bp-stroke-focus) solid var(--bp-border-focus);outline-offset:-2px}
</style>
