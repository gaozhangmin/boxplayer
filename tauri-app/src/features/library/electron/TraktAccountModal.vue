<script setup lang="ts">
import { ref, watch } from 'vue'
import { t } from '@/features/files/electron/i18n'
import MediaLoadingIndicator from '@/features/files/electron/MediaLoadingIndicator.vue'
import { traktStatus, traktAccount, loadTraktStatus, loadTraktAccount, traktSyncEnabled, setTraktSyncEnabled, traktSyncRange, setTraktSyncRange, syncTraktPlaybackProgress, openTraktVip, logoutTrakt, traktError } from '../adapters/traktClient'
import { useTraktWebLogin } from '@/features/trakt/useTraktWebLogin'
import TraktAvatar from './TraktAvatar.vue'
import { IconExport, IconClose } from '@arco-design/web-vue/es/icon'
const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: [] }>()
const busy = ref(false)
const error = ref('')
const { authorization, starting, start, cancel, openVerification } = useTraktWebLogin(async () => {
  error.value = ''
  await refreshAccount()
  await setTraktSyncEnabled(true)
}, cause => { error.value = traktError(cause) })
async function close() { await cancel(); emit('close') }
async function disconnect() { busy.value = true; error.value = ''; try { await logoutTrakt() } catch (e) { error.value = traktError(e) } finally { busy.value = false } }
async function refreshAccount() { busy.value = true; try { await loadTraktAccount() } catch (e) { error.value = traktError(e) } finally { busy.value = false } }
watch(() => props.visible, async visible => {
  if (!visible) { void cancel(); return }
  error.value = ''; busy.value = true
  try { await loadTraktStatus(); if (props.visible && traktStatus.value.connected) { await refreshAccount(); if (traktSyncEnabled.value) void syncTraktPlaybackProgress().catch(e => error.value = traktError(e)) } } catch (e) { error.value = traktError(e) } finally { busy.value = false }
}, {immediate:true})
</script>
<template>
  <a-modal :visible="visible" :title="traktStatus.connected ? undefined : 'Trakt'" :width="384" :footer="false" :modal-class="traktStatus.connected ? 'trakt-profile-modal' : ''" @cancel="close">
    <div class="trakt-account">
      <template v-if="traktStatus.connected">
        <button class="profile-close" :aria-label="t('common.cancel')" @click="close"><IconClose /></button>
        <div class="profile-avatar"><TraktAvatar :src="traktAccount?.avatar" :size="118" /><span v-if="traktAccount?.vip" class="vip-badge">Trakt VIP</span><button v-else-if="traktAccount" class="vip-badge" @click="openTraktVip().catch(e => error = traktError(e))">{{ t('trakt.vipUpgrade') }}</button></div>
        <h2>{{ traktAccount?.name || traktStatus.username || 'Trakt' }}</h2>
        <div class="profile-stats" :aria-busy="busy">
          <div><strong>{{ traktAccount?.episodes ?? '—' }}</strong><span>{{ t('trakt.episodes') }}</span></div>
          <div><strong>{{ traktAccount?.shows ?? '—' }}</strong><span>{{ t('trakt.shows') }}</span></div>
          <div><strong>{{ traktAccount?.movies ?? '—' }}</strong><span>{{ t('trakt.movies') }}</span></div>
        </div>
        <MediaLoadingIndicator v-if="busy" class="profile-loading" :size="24" />
        <label class="profile-sync" :title="t('trakt.syncNote')"><span>{{ t('trakt.syncRecords') }}</span><input type="checkbox" :checked="traktSyncEnabled" @change="setTraktSyncEnabled(($event.target as HTMLInputElement).checked)" /></label>
        <label class="profile-sync"><span>{{ t('trakt.syncRange') }}</span><select :value="traktSyncRange" @change="setTraktSyncRange(Number(($event.target as HTMLSelectElement).value))"><option :value="-1">{{ t('trakt.rangeAll') }}</option><option :value="7">{{ t('trakt.rangeWeek') }}</option><option :value="30">{{ t('trakt.rangeMonth') }}</option><option :value="180">{{ t('trakt.rangeHalfYear') }}</option><option :value="365">{{ t('trakt.rangeYear') }}</option></select></label>
        <div class="profile-footer"><a-button size="small" :loading="busy" @click="disconnect"><IconExport />{{ t('trakt.disconnect') }}</a-button></div>
      </template>
      <template v-else-if="authorization">
        <p>{{ t('trakt.browserAuthorization') }}</p>
        <div class="trakt-wait" role="status"><MediaLoadingIndicator :size="24" /><span>{{ t('trakt.waiting') }}</span></div>
        <a-button type="primary" @click="error = ''; openVerification()">{{ t('trakt.openBrowser') }}</a-button>
        <a-button @click="close">{{ t('common.cancel') }}</a-button>
      </template>
      <template v-else>
        <p>{{ t('trakt.description') }}</p>
        <p v-if="!traktStatus.configured">{{ t('trakt.configRequired') }}</p>
        <a-button type="primary" :loading="busy || starting" :disabled="busy || starting || !traktStatus.configured" @click="error = ''; start()">{{ t('trakt.connect') }}</a-button>
      </template>
      <p v-if="error" role="alert" class="trakt-error">{{ error }}<button v-if="traktStatus.connected" @click="error = ''; refreshAccount()">{{ t('trakt.retry') }}</button></p>
    </div>
  </a-modal>
</template>
<style scoped>
.trakt-account{display:flex;flex-direction:column;gap:16px}.trakt-account p{margin:0;color:var(--bp-text-secondary);line-height:1.6}.trakt-wait{display:flex;align-items:center;justify-content:center;gap:12px}.trakt-account .trakt-error{color:var(--bp-status-danger)}
.profile-avatar{position:relative;align-self:center;margin-top:-76px;margin-bottom:12px}.vip-badge{position:absolute;bottom:-12px;left:50%;transform:translateX(-50%);border-radius:var(--bp-radius-pill);background:var(--bp-brand-primary);color:var(--bp-brand-on-primary);padding:5px 9px;white-space:nowrap;font-size:12px;font-weight:600}.trakt-account h2{margin:0;text-align:center;font-size:36px;line-height:1.2;font-weight:700;overflow-wrap:anywhere}.profile-stats{display:grid;grid-template-columns:repeat(3,1fr);margin-top:5px;text-align:center}.profile-stats div{display:flex;flex-direction:column;gap:6px}.profile-stats strong{font-size:21px}.profile-stats span{font-size:15px}.profile-sync{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--bp-border-subtle);padding-bottom:8px;font-size:18px;cursor:pointer}.profile-sync select{height:var(--bp-select-height);padding:0 10px;border:1px solid var(--bp-border-strong);border-radius:var(--bp-radius-sm);background:var(--bp-surface-subtle);color:var(--bp-text-primary);font-size:var(--bp-type-compact-size)}.profile-sync input{width:17px;height:17px;accent-color:var(--bp-brand-primary)}.profile-footer{margin-top:-8px}.profile-footer .arco-btn{background:var(--bp-surface-subtle);color:var(--bp-text-primary);border-radius:var(--bp-radius-xs)}.profile-loading{position:absolute;right:18px;top:18px}.trakt-error button{margin-left:8px;cursor:pointer}
</style>
<style>
.profile-close{position:absolute;right:10px;top:10px;border:0;background:transparent;color:var(--bp-text-secondary);cursor:pointer;padding:6px;display:grid;place-items:center}.profile-close:focus-visible{outline:var(--bp-stroke-focus) solid var(--bp-border-focus);border-radius:50%}
.trakt-profile-modal.arco-modal{background:var(--bp-surface-overlay);color:var(--bp-text-primary);border-radius:var(--bp-radius-md);overflow:visible}.trakt-profile-modal .arco-modal-body{padding:16px 17px 28px;overflow:visible}.trakt-profile-modal .arco-modal-close-btn{top:10px;right:10px;color:var(--bp-text-secondary)}.trakt-profile-modal .arco-modal-header{display:none}
</style>
