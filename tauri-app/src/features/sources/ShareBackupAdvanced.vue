<script setup lang="ts">
import { t } from '@/features/files/electron/i18n'

const addresses = defineModel<string | undefined>()
defineProps<{ disabled?: boolean }>()
</script>

<template>
  <details class="share-backup-advanced">
    <summary>{{ t('mediaServer.advanced') }}</summary>
    <label>
      {{ t('mediaServer.shareBackupAddresses') }}
      <a-input v-model="addresses" :placeholder="t('mediaServer.shareBackupHint')" :disabled="disabled" />
    </label>
  </details>
</template>

<style scoped>
.share-backup-advanced {
  width: 100%;
}
.share-backup-advanced summary {
  cursor: pointer;
}
.share-backup-advanced label {
  display: grid;
  gap: 6px;
  margin-top: 10px;
}
</style>
