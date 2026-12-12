<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ElectronModal from '@/components/dialog/ElectronModal.vue'
import { t } from '@/features/files/electron/i18n'
import { useMediaShareCopy } from '@/features/files/useMediaShareCopy'
import type { ServerItem } from './workspace'

const props = defineProps<{ item: ServerItem }>()
const emit = defineEmits<{ close: [] }>()
const text = computed(() => [props.item.name, props.item.year, props.item.overview].filter(Boolean).join('\n'))
const field = ref<HTMLTextAreaElement>()
const { phase, copy, reset } = useMediaShareCopy()
watch(() => [props.item.id, text.value], reset, { flush: 'sync' })
</script>
<template>
  <ElectronModal :title="t('fileContext.share')" :width="480" @close="emit('close')">
    <div class="media-share">
      <strong>{{ item.name }}</strong>
      <p>{{ t('mediaShare.noFileLink') }}</p>
      <button type="button" @click="copy('details', text, () => field || null)">{{ t('mediaShare.copyInfo') }}</button>
      <label v-if="phase === 'copied' || phase === 'manual'">
        <span>{{ t('mediaShare.detailsField') }}</span>
        <textarea ref="field" :value="text" readonly rows="4" />
      </label>
      <p v-if="phase === 'manual'" role="alert">{{ t('mediaShare.manual') }}</p>
      <p v-else-if="phase === 'copied'" role="status">{{ t('mediaShare.copied') }}</p>
    </div>
  </ElectronModal>
</template>
<style scoped>
.media-share, label { display: flex; flex-direction: column; gap: 12px; min-width: 0; overflow-wrap: anywhere; }
label { gap: 4px; }
.media-share p { margin: 0; color: var(--muted-text); }
button, textarea { padding: 6px 12px; background: var(--secondary); border-radius: 4px; }
textarea { box-sizing: border-box; width: 100%; }
.media-share [role="alert"] { color: var(--destructive, var(--foreground)); }
</style>
