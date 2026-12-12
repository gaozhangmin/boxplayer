<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { isNative } from '@/platform/native'
import { savedPlaylistStorageKey } from '@/features/sources/savedVideoPlaylists'
import { matchesPlaylistBackup, type PlaylistRecoveryTicket, type RecoveryStatus } from '@/features/sources/playlistRecovery'

const props = defineProps<{ ticket: PlaylistRecoveryTicket }>()
const emit = defineEmits<{ retryFocus: [] }>()
const { t } = useI18n()
const section = ref<HTMLElement>(), toggle = ref<HTMLButtonElement>(), manualButton = ref<HTMLButtonElement>()
const textArea = ref<HTMLTextAreaElement>(), fileInput = ref<HTMLInputElement>()
const expanded = ref(false), manual = ref(''), blocked = ref(false), checking = ref(false)
const feedback = ref<MessageKey>()
const id = useId()
const canDownload = !isNative() && typeof URL.createObjectURL === 'function'
let generation = 0

function clear() {
  generation++
  expanded.value = false
  manual.value = ''
  blocked.value = checking.value = false
  feedback.value = undefined
}
watch(() => props.ticket, clear, { flush: 'sync' })
function invalidate(status: Exclude<RecoveryStatus, 'current'>) {
  const ownedFocus = section.value?.contains(document.activeElement)
  clear()
  blocked.value = true
  feedback.value = status === 'changed' ? 'm3uBackupChanged' : 'm3uStorageUnavailable'
  if (ownedFocus) emit('retryFocus')
}
function checkCurrent() {
  const status = props.ticket.status()
  if (status === 'current') return true
  invalidate(status)
  return false
}
function documentText() {
  if (blocked.value) return
  const result = props.ticket.build()
  if (result.kind === 'ready') return result.text
  invalidate(result.kind)
}
function onStorage(event: StorageEvent) {
  if (!blocked.value && (event.key === savedPlaylistStorageKey || event.key === null)) checkCurrent()
}
onMounted(() => window.addEventListener('storage', onStorage))
onBeforeUnmount(() => { window.removeEventListener('storage', onStorage); clear() })
function disclose() {
  if (expanded.value) { clear(); return }
  if (checkCurrent()) { expanded.value = true; feedback.value = undefined }
}
async function showManual() {
  if (manual.value) { manual.value = ''; manualButton.value?.focus({ preventScroll: true }); return }
  const text = documentText()
  if (text === undefined) return
  manual.value = text
  await nextTick()
  textArea.value?.focus({ preventScroll: true })
  textArea.value?.select()
}
function mayCopy(event: ClipboardEvent) {
  // The user copies deliberately using their OS. Never write the clipboard from JS.
  if (!checkCurrent()) event.preventDefault()
}
function download() {
  if (!canDownload) return
  const text = documentText()
  if (text === undefined) return
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const link = document.createElement('a')
    try {
      link.href = url
      link.download = 'BoxPlayer-M3U-recovery-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'
      link.rel = 'noopener'
      document.body.append(link)
      link.click()
    } finally {
      link.remove()
      // Give the browser time to consume the URL even if the disclosure closes.
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
    feedback.value = 'm3uBackupRequested'
  } catch { feedback.value = 'm3uBackupDownloadFailed' }
}
async function verify(event: Event) {
  const picker = event.currentTarget as HTMLInputElement
  const file = picker.files?.[0]
  picker.value = ''
  if (!file) return
  const expected = documentText()
  if (expected === undefined) return
  const task = ++generation
  checking.value = true
  feedback.value = 'm3uBackupChecking'
  try {
    // The envelope is ASCII; allow small editor formatting differences without
    // loading unrelated large files or including private file names in errors.
    const matches = file.size <= expected.length + 4096 && matchesPlaylistBackup(expected, await file.text())
    if (task === generation && checkCurrent()) feedback.value = matches ? 'm3uBackupVerified' : 'm3uBackupMismatch'
  } catch {
    if (task === generation && checkCurrent()) feedback.value = 'm3uBackupVerifyFailed'
  } finally { if (task === generation) checking.value = false }
}
async function keydown(event: KeyboardEvent) {
  if (!expanded.value || event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  event.preventDefault(); event.stopPropagation()
  if (manual.value) {
    manual.value = ''
    await nextTick()
    manualButton.value?.focus({ preventScroll: true })
  } else {
    clear()
    await nextTick()
    toggle.value?.focus({ preventScroll: true })
  }
}
</script>

<template>
  <div ref="section" class="playlist-backup" @keydown="keydown">
    <button v-if="!blocked" ref="toggle" type="button" class="playlist-backup-toggle"
      :aria-expanded="expanded" :aria-controls="expanded ? id : undefined" @click="disclose">{{ t('m3uBackupOptions') }}</button>
    <div v-if="expanded" :id="id" class="playlist-backup-options">
      <p>{{ t('m3uBackupPrivacy') }}</p>
      <div class="playlist-backup-actions">
        <button v-if="canDownload" type="button" class="playlist-backup-download" @click="download">{{ t('m3uBackupDownload') }}</button>
        <button ref="manualButton" type="button" class="playlist-backup-manual" :aria-expanded="!!manual"
          :aria-controls="manual ? id+'-manual' : undefined" @click="showManual">{{ t(manual ? 'm3uBackupHide' : 'm3uBackupManual') }}</button>
      </div>
      <p class="backup-hint">{{ t('m3uBackupClipboard') }}</p>
      <div v-if="manual" :id="id+'-manual'">
        <label :for="id+'-text'">{{ t('m3uBackupText') }}</label>
        <textarea :id="id+'-text'" ref="textArea" class="playlist-backup-text" :value="manual" rows="3" wrap="off"
          readonly spellcheck="false" autocapitalize="off" autocorrect="off" autocomplete="off" @copy="mayCopy" />
      </div>
      <div>
        <button type="button" :aria-disabled="checking || undefined" class="playlist-backup-verify" @click="!checking && checkCurrent() && fileInput?.click()">{{ t('m3uBackupVerify') }}</button>
        <input ref="fileInput" type="file" class="playlist-backup-file" accept=".json,.txt,application/json,text/plain" hidden @change="verify" />
      </div>
    </div>
    <p v-if="feedback" role="status" class="backup-feedback">{{ t(feedback) }}</p>
  </div>
</template>

<style scoped>
.playlist-backup, .playlist-backup-options { min-width: 0; }
.playlist-backup-options { display: grid; gap: 8px; margin-top: 6px; max-width: 65ch; }
.playlist-backup p { margin: 0; overflow-wrap: anywhere; }
.playlist-backup-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.playlist-backup button { font: inherit; color: var(--primary); background: transparent; border: 0; padding: 5px 8px; cursor: pointer; }
.playlist-backup button:focus-visible, textarea:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.backup-hint { color: var(--muted-foreground, currentColor); }
.backup-feedback { margin-top: 4px; }
textarea { display: block; width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box; resize: vertical; }
</style>
