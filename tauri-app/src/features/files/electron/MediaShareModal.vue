<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from 'vue'
import { t } from './i18n'
import { mediaShareText, type MediaShareTarget } from './mediaShare'
import type { DriveFileItem } from './mediaTypes'
import { supportsCreateShare, shareAccountLabel, DriveShare } from '../adapters/share'
import { useMediaShareCopy } from '../useMediaShareCopy'

const target = ref<MediaShareTarget | null>(null)
const selected = ref('')
const prepared = ref<Record<string, string>>({})
const creationError = ref('')
const busy = ref(false)
const detailsField = ref<HTMLElement>()
const linkField = ref<HTMLElement>()
const { kind, phase, copy, reset } = useMediaShareCopy()
const candidates = computed(() => {
  const seen = new Set<string>()
  return (target.value?.files || []).filter(file => {
    const key = keyFor(file)
    if (!file.userId || file.driveId === 'local' || file.driveServerId === 'local'
      || seen.has(key) || !supportsCreateShare(file.userId, file.driveId)) return false
    seen.add(key)
    return true
  })
})
// Provider file IDs are account- and drive-scoped, not globally unique.
const keyFor = (file: DriveFileItem) => JSON.stringify([file.userId, file.driveServerId, file.driveId, file.id])
const choiceLabels = computed(() => {
  const counts = new Map<string, number>(), positions = new Map<string, number>()
  const labels = new Map<string, string>()
  for (const file of candidates.value) counts.set(file.name, (counts.get(file.name) || 0) + 1)
  for (const file of candidates.value) {
    const total = counts.get(file.name)!, n = (positions.get(file.name) || 0) + 1
    positions.set(file.name, n)
    labels.set(keyFor(file), total === 1 ? file.name : [file.name, shareAccountLabel(file.userId), n + '/' + total].filter(Boolean).join(' · '))
  }
  return labels
})
const selectedFile = computed(() => candidates.value.find(file => keyFor(file) === selected.value) || candidates.value[0])
const currentKey = computed(() => selectedFile.value ? keyFor(selectedFile.value) : '')
const currentLink = computed(() => prepared.value[currentKey.value] || '')
const details = computed(() => target.value ? mediaShareText(target.value) : '')

watch(currentKey, () => { creationError.value = ''; reset() }, { flush: 'sync' })
function clear() {
  reset()
  prepared.value = {}
  selected.value = ''
  creationError.value = ''
  target.value = null
}
function open(event: Event) {
  if (busy.value) return
  const item = (event as CustomEvent<MediaShareTarget>).detail
  if (!item?.id || !item.title) return
  clear()
  target.value = item
}
function copyDetails() {
  void copy('details', details.value, () => detailsField.value?.querySelector('textarea') || null)
}
function copyLink() {
  void copy('link', currentLink.value, () => linkField.value?.querySelector('textarea') || null)
}
async function create() {
  const file = selectedFile.value, item = target.value, key = currentKey.value
  if (!file?.userId || !item || busy.value) return
  busy.value = true
  creationError.value = ''
  reset()
  try {
    const share = await DriveShare.ApiCreatShare(file.userId, file.driveId, '', '', item.title, [file.id])
    if (typeof share === 'string') throw new Error(share)
    if (!share.share_url) throw new Error(t('mediaShare.createError'))
    if (target.value !== item || !candidates.value.some(candidate => keyFor(candidate) === key)) return
    prepared.value[key] = [mediaShareText(item), share.share_url, share.share_pwd ? t('mediaShare.password', { password: share.share_pwd }) : ''].filter(Boolean).join('\n')
  } catch (failure) {
    if (target.value === item && currentKey.value === key) {
      creationError.value = failure instanceof Error ? failure.message : String(failure)
    }
  } finally {
    busy.value = false
  }
}
onMounted(() => window.addEventListener('boxplayer:media-share', open))
onUnmounted(() => window.removeEventListener('boxplayer:media-share', open))
</script>
<template>
  <a-modal :visible="!!target" :title="t('fileContext.share')" :footer="false" width="min(480px, calc(100vw - 32px))"
    :mask-closable="!busy" :esc-to-close="!busy" :closable="!busy" @cancel="!busy && clear()">
    <div class="media-share">
      <strong>{{ target?.title }}</strong>
      <p>{{ t('mediaShare.infoNote') }}</p>
      <a-button :disabled="busy" @click="copyDetails">{{ t('mediaShare.copyInfo') }}</a-button>
      <p v-if="kind === 'details' && phase === 'manual'" role="alert">{{ t('mediaShare.manual') }}</p>
      <p v-else-if="kind === 'details' && phase === 'copied'" role="status">{{ t('mediaShare.copied') }}</p>
      <label v-if="kind === 'details' && (phase === 'manual' || phase === 'copied')" ref="detailsField" class="share-field">
        <span>{{ t('mediaShare.detailsField') }}</span>
        <a-textarea :model-value="details" readonly :auto-size="{ minRows: 3, maxRows: 8 }" />
      </label>
      <template v-if="candidates.length">
        <p>{{ t('mediaShare.linkNote') }}</p>
        <a-select :model-value="currentKey" :disabled="busy" :aria-label="t('mediaShare.file')" @update:model-value="selected = String($event)">
          <a-option v-for="file in candidates" :key="keyFor(file)" :value="keyFor(file)">{{ choiceLabels.get(keyFor(file)) }}</a-option>
        </a-select>
        <a-button :type="currentLink ? 'text' : 'primary'" :loading="busy" @click="create">{{ currentLink ? t('mediaShare.createAgain') : t('mediaShare.createLink') }}</a-button>
        <template v-if="currentLink && selectedFile">
          <p v-if="kind === 'link' && phase === 'manual'" role="alert">{{ t('mediaShare.manual') }}</p>
          <p v-else-if="kind === 'link' && phase === 'copied'" role="status">{{ t('mediaShare.copied') }}</p>
          <label ref="linkField" class="share-field">
            <span>{{ t('mediaShare.linkFor', { name: choiceLabels.get(currentKey) || selectedFile.name }) }}</span>
            <a-textarea :model-value="currentLink" readonly :auto-size="{ minRows: 3, maxRows: 8 }" />
          </label>
          <a-button type="primary" :disabled="busy" @click="copyLink">{{ t('mediaShare.copyResult') }}</a-button>
        </template>
      </template>
      <p v-else>{{ t('mediaShare.noFileLink') }}</p>
      <p v-if="creationError" role="alert">{{ creationError }}</p>

    </div>
  </a-modal>
</template>
<style scoped>
.media-share, .share-field { display: flex; flex-direction: column; gap: 12px; min-width: 0; overflow-wrap: anywhere; }
.share-field { gap: 4px; }
.media-share p { margin: 0; color: var(--color-text-2); }
.media-share [role="alert"] { color: rgb(var(--danger-6)); }
</style>
