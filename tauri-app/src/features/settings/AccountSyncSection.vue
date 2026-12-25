<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { CloudDownload, CloudUpload, Copy, History, KeyRound, RefreshCw } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { useSettingsStore } from '@/stores/settings'
import {
  accountSyncOverwriteCloud,
  accountSyncPrepareRecovery,
  accountSyncCancelRecovery,
  accountSyncOverwriteDevice,
  accountSyncRollbackCloud,
  accountSyncStatus,
  accountSyncUnlock,
  asAppError,
  isNative,
} from '@/platform/native'
import type { AccountSyncPreparedRecovery, AccountSyncStatus } from '@/platform/contracts'
import { useFileSourcesStore } from '@/stores/fileSources'
import { useVideoCatalog } from '@/features/library/catalog'

const props = defineProps<{ refreshTrigger?: number }>()
const emit = defineEmits<{ 'open-account': [] }>()

const settings = useSettingsStore()
const sources = useFileSourcesStore()
const catalog = useVideoCatalog()
const en = computed(() => settings.value.language === 'en')

const status = ref<AccountSyncStatus | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const feedback = ref('')

type ConfirmKind = 'overwrite-cloud' | 'overwrite-device' | 'rollback'
const pendingConfirm = ref<ConfirmKind | null>(null)
const uploadPassphrase = ref('')

const unlockOpen = ref(false)
const unlockAfterSuccess = ref<'overwrite-cloud' | 'overwrite-device' | null>(null)
const unlockMode = ref<'recovery' | 'passphrase'>('recovery')
const unlockSecret = ref('')

const preparedRecovery = ref<AccountSyncPreparedRecovery | null>(null)
const createdRecoveryKey = computed(() => preparedRecovery.value?.recoveryKey ?? '')
let disposed = false
const recoveryPanel = ref<HTMLDivElement | null>(null)
const uploadButton = ref<HTMLButtonElement | null>(null)

function discardPreparation() {
  const id = preparedRecovery.value?.id
  preparedRecovery.value = null
  if (id) void accountSyncCancelRecovery(id).catch(() => {})
}
async function cancelRecovery() {
  discardPreparation()
  pendingConfirm.value = null
  uploadPassphrase.value = ''
  await nextTick()
  uploadButton.value?.focus()
}

const disabled = computed(() => settings.preview || busy.value)

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const summaryText = computed(() => {
  const s = status.value
  if (!s || !s.signedIn) return ''
  if (!s.cloudExists) {
    return en.value
      ? `Signed in (${s.email}) · No cloud snapshot yet`
      : `已登录 (${s.email}) · 云端暂无快照`
  }
  const used = formatBytes(s.usedBytes)
  const limit = formatBytes(s.maxSnapshotBytes)
  return en.value
    ? `Rev #${s.revision} · ${s.cloudSourceCount} sources · ${s.cloudMediaCount} media · ${used} / ${limit}`
    : `版本 #${s.revision} · ${s.cloudSourceCount} 个来源 · ${s.cloudMediaCount} 部已刮削媒体 · ${used} / ${limit}`
})

const isEmptyDeviceOverwrite = computed(() => {
  const s = status.value
  return Boolean(s && s.cloudExists && s.localSourceCount === 0 && s.localMediaCount === 0)
})

async function refresh() {
  if (!isNative() || loading.value) return
  loading.value = true
  error.value = ''
  try {
    const next = await accountSyncStatus()
    if (preparedRecovery.value && (next.userId !== preparedRecovery.value.userId || next.cloudExists)) {
      discardPreparation()
      pendingConfirm.value = null
      uploadPassphrase.value = ''
    }
    status.value = next
  } catch (cause) {
    if (preparedRecovery.value) { discardPreparation(); pendingConfirm.value = null; uploadPassphrase.value = '' }
    error.value = asAppError(cause).message
  } finally {
    loading.value = false
  }
}

function requestAction(kind: ConfirmKind) {
  if (disabled.value) return
  error.value = ''
  feedback.value = ''
  discardPreparation()
  if (!status.value?.signedIn) {
    emit('open-account')
    return
  }
  if ((kind === 'overwrite-device' || (kind === 'overwrite-cloud' && status.value.cloudExists)) && !status.value.hasLocalDek && status.value.cloudExists) {
    unlockAfterSuccess.value = kind
    unlockMode.value = status.value.hasPassphrase ? 'passphrase' : 'recovery'
    unlockSecret.value = ''
    unlockOpen.value = true
    return
  }
  uploadPassphrase.value = ''
  pendingConfirm.value = kind
}

async function submitUnlock() {
  if (disabled.value) return
  const secret = unlockSecret.value.trim()
  if (!secret) {
    error.value = en.value ? 'Enter your recovery key or sync passphrase' : '请输入恢复密钥或同步密码'
    return
  }
  busy.value = true
  error.value = ''
  try {
    await accountSyncUnlock(secret, unlockMode.value === 'passphrase')
    unlockOpen.value = false
    unlockSecret.value = ''
    await refresh()
    const nextAction = unlockAfterSuccess.value
    unlockAfterSuccess.value = null
    if (nextAction) {
      pendingConfirm.value = nextAction
    } else {
      feedback.value = en.value ? 'Sync key unlocked for this device.' : '已在本设备解锁账号同步密钥。'
    }
  } catch (cause) {
    error.value = asAppError(cause).message
    toast.error(error.value)
  } finally {
    busy.value = false
  }
}

async function confirmAction(backupAcknowledged = false) {
  backupAcknowledged = backupAcknowledged === true
  const kind = pendingConfirm.value
  if (!kind || disabled.value) return
  busy.value = true
  error.value = ''
  feedback.value = ''
  try {
    if (kind === 'overwrite-cloud') {
      const current = status.value
      if (!current?.cloudExists) {
        if (!backupAcknowledged) {
          const prepared = await accountSyncPrepareRecovery()
          if (disposed) { void accountSyncCancelRecovery(prepared.id).catch(() => {}); return }
          if (status.value?.userId !== prepared.userId || status.value?.cloudExists) {
            void accountSyncCancelRecovery(prepared.id).catch(() => {})
            pendingConfirm.value = null
            return
          }
          preparedRecovery.value = prepared
          await nextTick()
          recoveryPanel.value?.focus()
          return
        }
        if (!preparedRecovery.value || current?.userId !== preparedRecovery.value.userId) return
      } else if (backupAcknowledged) {
        return
      }
      const acknowledgement = backupAcknowledged ? preparedRecovery.value?.id : undefined
      // The upload consumes its native preparation token. Failed or lost replies
      // require a refreshed state and, only if still first upload, a new backup.
      preparedRecovery.value = null
      const passphrase = uploadPassphrase.value.trim() || undefined
      const remoteFavorites = sources.preferences.favorites
        .filter(f => !f.local)
        .map(f => ({ sourceId: f.sourceId, path: f.path, name: f.name, local: false }))
      const result = acknowledgement
        ? await accountSyncOverwriteCloud(passphrase, remoteFavorites.length ? remoteFavorites : undefined, acknowledgement)
        : remoteFavorites.length ? await accountSyncOverwriteCloud(passphrase, remoteFavorites)
          : await accountSyncOverwriteCloud(passphrase)
      pendingConfirm.value = null
      uploadPassphrase.value = ''
      feedback.value = en.value
        ? `Uploaded cloud snapshot Rev #${result.revision} (${result.sourceCount} sources, ${result.mediaWorkCount} media).`
        : `已上传覆盖账号云端（版本 #${result.revision}，${result.sourceCount} 个来源，${result.mediaWorkCount} 部已刮削媒体）。`
      toast.success(feedback.value)
    } else if (kind === 'overwrite-device') {
      const result = await accountSyncOverwriteDevice()
      pendingConfirm.value = null
      try {
        await sources.refresh()
        const restoredFavorites = (result.favoriteFolders ?? []).map(folder => ({
          id: JSON.stringify([folder.sourceId, folder.path]),
          sourceId: folder.sourceId,
          path: folder.path,
          name: folder.name,
          local: false,
        }))
        const localFavorites = sources.preferences.favorites.filter(f => f.local)
        const mergedFavorites = [...localFavorites]
        const seenIds = new Set(mergedFavorites.map(f => f.id))
        const nextTimes = { ...sources.preferences.times }
        const now = Date.now()
        for (const fav of restoredFavorites) {
          if (!seenIds.has(fav.id)) {
            seenIds.add(fav.id)
            mergedFavorites.push(fav)
          }
          if (!nextTimes[fav.id]?.added) {
            nextTimes[fav.id] = { ...nextTimes[fav.id], added: now }
          }
        }
        sources.preferences = { ...sources.preferences, favorites: mergedFavorites, times: nextTimes }
        if (typeof catalog.load === 'function') {
          await catalog.load()
        }
        window.dispatchEvent(new Event('boxplayer:server-home-changed'))
      } catch { /* Non-fatal UI refresh after backend overwrite succeeded. */ }
      feedback.value = en.value
        ? `Applied cloud snapshot Rev #${result.revision} (${result.sourceCount} sources, ${result.mediaWorkCount} video entries, ${result.musicTrackCount ?? 0} tracks).`
        : `已使用云端数据覆盖本设备（版本 #${result.revision}，${result.sourceCount} 个来源，${result.mediaWorkCount} 条视频，${result.musicTrackCount ?? 0} 首音乐）。`
      toast.success(feedback.value)
    } else if (kind === 'rollback') {
      const result = await accountSyncRollbackCloud()
      pendingConfirm.value = null
      feedback.value = en.value
        ? `Restored previous cloud snapshot (Rev #${result.revision}).`
        : `已恢复云端上一版本快照（版本 #${result.revision}）。`
      toast.success(feedback.value)
    }
    await refresh()
  } catch (cause) {
    const appErr = asAppError(cause)
    if (appErr.code === 'SYNC_KEY_REQUIRED') {
      pendingConfirm.value = null
      unlockAfterSuccess.value = kind === 'rollback' ? null : kind
      unlockMode.value = status.value?.hasPassphrase ? 'passphrase' : 'recovery'
      unlockSecret.value = ''
      unlockOpen.value = true
    } else {
      if (kind === 'overwrite-cloud' && (backupAcknowledged || appErr.code === 'SYNC_RECOVERY_CHANGED')) {
        pendingConfirm.value = null
        await refresh()
      }
      error.value = appErr.message
      toast.error(error.value)
    }
  } finally {
    busy.value = false
  }
}

async function copyRecoveryKey() {
  if (!createdRecoveryKey.value) return
  try {
    await navigator.clipboard.writeText(createdRecoveryKey.value)
    toast.success(en.value ? 'Recovery key copied' : '已复制恢复密钥')
  } catch {
    toast.error(en.value ? 'Copy failed, please copy manually' : '复制失败，请手动保存恢复密钥')
  }
}

let unlistenAccount: UnlistenFn | undefined
watch(() => props.refreshTrigger, () => { void refresh() })
onMounted(async () => {
  if (isNative()) {
    unlistenAccount = await listen('boxplayer:account-changed', () => {
      if (preparedRecovery.value) { discardPreparation(); pendingConfirm.value = null; uploadPassphrase.value = '' }
      void refresh()
    })
  }
  void refresh()
})
onUnmounted(() => { disposed = true; discardPreparation(); unlistenAccount?.() })
</script>

<template>
  <section class="settings-section" data-testid="account-sync-section">
    <div class="account-sync-heading">
      <h2>{{ en ? 'Sync BoxPlayer Account Data' : '同步 BoxPlayer 账号数据' }}</h2>
      <button
        type="button"
        class="account-sync-refresh"
        :disabled="loading || busy || !isNative()"
        :aria-label="en ? 'Refresh sync status' : '刷新同步状态'"
        data-testid="account-sync-refresh"
        @click="refresh()"
      >
        <RefreshCw :size="14" />
      </button>
    </div>

    <div class="settings-card">
      <div v-if="status && !status.signedIn" class="setting-row" data-testid="account-sync-signin-row">
        <span>{{ en ? 'Sign in to BoxPlayer account to sync' : '登录后可使用账号云端加密同步' }}</span>
        <Button data-testid="account-sync-open-account" :disabled="settings.preview" @click="emit('open-account')">
          {{ en ? 'Sign in' : '登录账号' }}
        </Button>
      </div>
      <div v-else-if="summaryText" class="settings-card-note account-sync-status-bar" data-testid="account-sync-summary">
        <span>{{ summaryText }}</span>
        <button v-if="status?.cloudExists && !status?.hasLocalDek" type="button" class="account-sync-locked-pill" data-testid="account-sync-locked-badge" :disabled="disabled"
          @click="unlockAfterSuccess = null; unlockMode = status?.hasPassphrase ? 'passphrase' : 'recovery'; unlockSecret = ''; unlockOpen = true">
          <KeyRound :size="12" />{{ en ? 'Unlock sync key' : '解锁同步密钥' }}
        </button>
      </div>

      <button
        type="button"
        class="setting-row account-sync-action-row"
        :disabled="disabled"
        ref="uploadButton"
        data-testid="account-sync-overwrite-cloud"
        @click="requestAction('overwrite-cloud')"
      >
        <span>{{ en ? 'Overwrite Account Cloud with This Device' : '以此设备数据覆盖账号云端' }}</span>
        <CloudUpload :size="16" class="account-sync-row-icon" />
      </button>

      <button
        type="button"
        class="setting-row account-sync-action-row"
        :disabled="disabled"
        data-testid="account-sync-overwrite-device"
        @click="requestAction('overwrite-device')"
      >
        <span>{{ en ? 'Overwrite This Device with Account Cloud' : '以此账号云端数据覆盖此设备' }}</span>
        <CloudDownload :size="16" class="account-sync-row-icon" />
      </button>

      <button
        v-if="status?.hasRollback"
        type="button"
        class="setting-row account-sync-action-row"
        :disabled="disabled"
        data-testid="account-sync-rollback"
        @click="requestAction('rollback')"
      >
        <span>{{ en ? 'Restore Previous Cloud Snapshot (N-1)' : '恢复云端上一个版本 (N-1)' }}</span>
        <History :size="16" class="account-sync-row-icon" />
      </button>
    </div>

    <p class="settings-card-note account-sync-footnote" data-testid="account-sync-scope-note">
      {{ en
        ? 'Synced data includes signed-in cloud drives, media servers, network shares, and scraped media (excluding local folders), encrypted end-to-end.'
        : '同步的数据包含已登录网盘、媒体服务器、网络共享服务器及已刮削媒体（不含本机文件夹），端到端加密。' }}
    </p>

    <div v-if="pendingConfirm && !preparedRecovery" class="settings-card account-sync-dialog" data-testid="account-sync-confirm-dialog">
      <div class="settings-card-note">
        <p class="account-sync-dialog-title">
          <template v-if="pendingConfirm === 'overwrite-cloud'">{{ en ? 'Overwrite Account Cloud?' : '覆盖账号云端数据？' }}</template>
          <template v-else-if="pendingConfirm === 'overwrite-device'">{{ en ? 'Overwrite This Device?' : '覆盖此设备数据？' }}</template>
          <template v-else>{{ en ? 'Restore Previous Cloud Snapshot?' : '恢复上一版本云端快照？' }}</template>
        </p>
        <p v-if="pendingConfirm === 'overwrite-cloud'">
          {{ en
            ? 'This replaces the encrypted BoxPlayer account cloud snapshot with this device’s cloud drives, media servers, network shares, and scraped media.'
            : '此操作将使用当前设备的已登录网盘、媒体服务器、网络共享服务器及已刮削媒体，替换 BoxPlayer 账号云端加密快照。' }}
        </p>
        <p v-else-if="pendingConfirm === 'overwrite-device'">
          {{ en
            ? 'This replaces this device’s remote sources and scraped media library with your encrypted BoxPlayer account cloud snapshot. Local folders are preserved.'
            : '此操作将使用 BoxPlayer 账号云端快照替换当前设备的远端来源与已刮削媒体库（本机文件夹不会受影响）。' }}
        </p>
        <p v-else>
          {{ en
            ? 'This swaps the active cloud snapshot back to the previous (N-1) snapshot.'
            : '此操作会将账号云端当前快照回退至上一次覆盖前的版本 (N-1)。' }}
        </p>
        <p v-if="pendingConfirm === 'overwrite-cloud' && isEmptyDeviceOverwrite" class="account-sync-warning" data-testid="account-sync-empty-warning">
          {{ en
            ? `Warning: This device currently has 0 remote sources and 0 scraped works, while cloud holds ${status?.cloudSourceCount} sources and ${status?.cloudMediaCount} works.`
            : `注意：当前设备有 0 个远端来源和 0 部已刮削媒体，而云端现有 ${status?.cloudSourceCount} 个来源与 ${status?.cloudMediaCount} 部媒体，确认后将覆盖为空。` }}
        </p>
        <label v-if="pendingConfirm === 'overwrite-cloud'" class="account-sync-field">
          <span>{{ en ? 'Optional sync passphrase (leave blank to keep existing)' : '可选同步密码（留空则保持当前设置）' }}</span>
          <input
            v-model="uploadPassphrase"
            type="password"
            autocomplete="new-password"
            :placeholder="en ? 'Optional passphrase for cross-device unlock' : '用于其他设备备选解锁的可选密码'"
            data-testid="account-sync-passphrase-input"
          />
        </label>
      </div>
      <div class="account-sync-dialog-actions">
        <Button variant="outline" :disabled="busy" data-testid="account-sync-confirm-cancel" @click="pendingConfirm = null">
          {{ en ? 'Cancel' : '取消' }}
        </Button>
        <Button :disabled="busy" data-testid="account-sync-confirm-submit" @click="confirmAction(false)">
          {{ busy ? (en ? 'Processing…' : '处理中…') : (en ? 'Confirm' : '确认') }}
        </Button>
      </div>
    </div>

    <div v-if="unlockOpen" class="settings-card account-sync-dialog" data-testid="account-sync-unlock-dialog">
      <div class="settings-card-note">
        <p class="account-sync-dialog-title">{{ en ? 'Unlock Account Sync Key' : '解锁账号同步密钥' }}</p>
        <p>
          {{ en
            ? 'Enter the recovery key (BPXK-...) or sync passphrase to decrypt your cloud data on this device.'
            : '请输入首次开启同步时保存的恢复密钥（BPXK-...）或同步密码，在本设备解锁云端数据。' }}
        </p>
        <div class="account-sync-mode-tabs">
          <button type="button" :class="{ active: unlockMode === 'recovery' }" @click="unlockMode = 'recovery'">
            {{ en ? 'Recovery key' : '恢复密钥' }}
          </button>
          <button type="button" :class="{ active: unlockMode === 'passphrase' }" @click="unlockMode = 'passphrase'">
            {{ en ? 'Sync passphrase' : '同步密码' }}
          </button>
        </div>
        <input
          v-model="unlockSecret"
          :type="unlockMode === 'passphrase' ? 'password' : 'text'"
          :placeholder="unlockMode === 'passphrase' ? (en ? 'Enter sync passphrase' : '输入同步密码') : 'BPXK-...'"
          class="account-sync-unlock-input"
          data-testid="account-sync-unlock-input"
        />
      </div>
      <div class="account-sync-dialog-actions">
        <Button variant="outline" :disabled="busy" data-testid="account-sync-unlock-cancel" @click="unlockOpen = false; unlockAfterSuccess = null">
          {{ en ? 'Cancel' : '取消' }}
        </Button>
        <Button :disabled="busy" data-testid="account-sync-unlock-submit" @click="submitUnlock()">
          {{ busy ? (en ? 'Unlocking…' : '解锁中…') : (en ? 'Unlock' : '解锁') }}
        </Button>
      </div>
    </div>

    <div v-if="createdRecoveryKey" ref="recoveryPanel" tabindex="-1" role="group" aria-labelledby="account-sync-recovery-title" class="settings-card account-sync-dialog" data-testid="account-sync-recovery-key">
      <div class="settings-card-note">
        <p id="account-sync-recovery-title" class="account-sync-dialog-title">{{ en ? 'Save Your Recovery Key Before Upload' : '上传前请妥善保存恢复密钥' }}</p>
        <p>{{ en ? 'Save this key before uploading. BoxPlayer cannot recover it for you. You will need it, a passphrase or an unlocked device to decrypt cloud data on new devices.' : '请先保存密钥再上传。BoxPlayer 无法代您找回此密钥；换设备时需使用恢复密钥、同步密码或已解锁设备才能解密。' }}</p>
        <code class="account-sync-recovery-code">{{ createdRecoveryKey }}</code>
      </div>
      <div class="account-sync-dialog-actions">
        <Button variant="outline" @click="copyRecoveryKey()"><Copy :size="14" />{{ en ? 'Copy' : '复制' }}</Button>
        <Button variant="outline" :disabled="busy" data-testid="account-sync-recovery-cancel" @click="cancelRecovery()">{{ en ? 'Cancel' : '取消' }}</Button>
        <Button :disabled="busy" data-testid="account-sync-recovery-confirm" @click="confirmAction(true)">{{ en ? 'I saved the key — upload' : '已保存密钥，开始上传' }}</Button>
      </div>
    </div>

    <p v-if="error" class="account-sync-error" role="alert" data-testid="account-sync-error">{{ error }}</p>
    <p v-if="feedback" class="settings-feedback" role="status" data-testid="account-sync-feedback">{{ feedback }}</p>
  </section>
</template>

<style scoped>
.account-sync-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.account-sync-refresh {
  border: 0;
  background: transparent;
  color: var(--muted-text);
  cursor: pointer;
  padding: 4px;
  border-radius: 6px;
}
.account-sync-refresh:hover:not(:disabled) {
  color: var(--text);
  background: var(--fill-2, rgba(128, 128, 128, 0.12));
}
.account-sync-status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.account-sync-locked-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--bp-status-warning-bg);
  color: var(--bp-status-warning);
}
.account-sync-action-row {
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.account-sync-action-row:hover:not(:disabled) {
  background: var(--fill-1, rgba(128, 128, 128, 0.06));
}
.account-sync-action-row:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.account-sync-row-icon {
  color: var(--muted-text);
  flex-shrink: 0;
}
.account-sync-footnote {
  padding-top: 8px;
  padding-bottom: 4px;
}
.account-sync-dialog {
  margin-top: 12px;
}
.account-sync-dialog-title {
  font-weight: 600;
  color: var(--text);
  margin-bottom: 6px !important;
}
.account-sync-warning {
  margin-top: 8px !important;
  color: var(--bp-status-warning);
}
.account-sync-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
}
.account-sync-field input,
.account-sync-unlock-input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface, transparent);
  color: var(--text);
  font: inherit;
}
.account-sync-mode-tabs {
  display: flex;
  gap: 8px;
  margin: 10px 0 8px;
}
.account-sync-mode-tabs button {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--muted-text);
  cursor: pointer;
  font-size: 12px;
}
.account-sync-mode-tabs button.active {
  color: var(--bp-text-primary, var(--text));
  border-color: var(--bp-brand-primary);
}
.account-sync-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 0 16px 14px;
}
.account-sync-recovery-code {
  display: block;
  margin-top: 10px;
  padding: 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  word-break: break-all;
  user-select: all;
}
.account-sync-error {
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--bp-status-danger);
}
</style>
