<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@/features/files/electron/i18n'
import { retryWithFocus } from '@/lib/retryFocus'
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import BpIcon from '@/components/bp/BpIcon.vue'
import type { TransferReadState } from './transferReadState'

const props = defineProps<{ state: TransferReadState; title: string; retry: () => Promise<unknown> }>()
const region = ref<HTMLElement>()
function retry(event: MouseEvent) {
  if (!props.state.pending) void retryWithFocus(event, region.value, props.retry, '.transfer-queue-content input:not([type=hidden])')
}
</script>
<template>
  <div ref="region" class="transfer-queue-state" tabindex="-1" :aria-label="title">
    <p v-if="state.notice" class="transfer-queue-notice" role="status">{{ state.notice }}
      <button type="button" :aria-label="t('transfer.dismissNotice')" @click="state.notice = ''"><BpIcon name="close" size="xs" /></button>
    </p>
    <div v-if="state.problem" class="transfer-queue-read-error" role="alert">
      <div><strong>{{ t('transfer.readFailed', { title }) }}</strong>
        <p>{{ state.problem }}</p>
        <p v-if="state.confirmedRefresh">{{ t('transfer.committed') }}</p>
        <p v-if="state.hasRead">{{ t('transfer.lastSnapshot') }}</p>
      </div>
      <button type="button" :aria-disabled="state.pending" @click="retry">{{ t('transfer.reread') }}</button>
    </div>
    <ContentLoading v-else-if="!state.hasRead" :label="t('transfer.reading', { title })" />
    <div v-show="state.hasRead" class="transfer-queue-content" :inert="!!state.problem || !state.hasRead"><slot /></div>
  </div>
</template>
<style scoped>
.transfer-queue-state,.transfer-queue-content{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0}
.transfer-queue-state:focus-visible{outline:2px solid var(--primary);outline-offset:-2px}
.transfer-queue-read-error,.transfer-queue-notice{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 16px;margin:8px 0;padding:8px 10px;color:var(--foreground);border-inline-start:3px solid var(--primary);background:var(--secondary);overflow-wrap:anywhere}
.transfer-queue-read-error p{margin:2px 0 0}
.transfer-queue-read-error button,.transfer-queue-notice button{padding:4px 8px;color:inherit;border:1px solid var(--border);background:var(--background);border-radius:4px;cursor:pointer}
.transfer-queue-read-error button:focus-visible,.transfer-queue-notice button:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
</style>
