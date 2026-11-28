<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { danmakuPreferences as preferences, danmakuPreferencesError, initializeDanmakuPreferences, reloadDanmakuPreferences, setDanmakuPreference, type DanmakuPreferences } from '@/features/player/danmakuPreferences'
import SystemFontPicker from './SystemFontPicker.vue'

const settings = useSettingsStore()
const en = computed(() => settings.value.language === 'en')
const filter = ref(preferences.filter)
const busy = ref(false)
const notice = ref('')

watch(() => preferences.filter, value => { filter.value = value })
onMounted(() => { void initializeDanmakuPreferences().catch(() => { /* Shared error below. */ }) })

async function save<K extends keyof DanmakuPreferences>(key: K, value: DanmakuPreferences[K]) {
  if (busy.value) return
  busy.value = true; notice.value = ''
  try {
    await setDanmakuPreference(key, value)
    notice.value = en.value ? 'Saved' : '已保存'
  } catch {
    /* The helper retains the saved value and exposes the exact storage/sync error. */
  } finally {
    busy.value = false
  }
}

async function toggle(key: 'enabled' | 'topToRolling' | 'bottomToRolling', event: Event) {
  const input = event.target as HTMLInputElement
  await save(key, input.checked)
  input.checked = preferences[key]
}

async function resetDefaults() {
  if (busy.value) return
  busy.value = true; notice.value = ''
  try {
    await setDanmakuPreference('enabled', true)
    await setDanmakuPreference('font', '')
    await setDanmakuPreference('topToRolling', false)
    await setDanmakuPreference('bottomToRolling', false)
    await setDanmakuPreference('filter', '')
    notice.value = en.value ? 'Defaults restored' : '已恢复默认设置'
  } catch {
    /* Shared error below. */
  } finally {
    busy.value = false
  }
}

async function retry() {
  busy.value = true; notice.value = ''
  try { await reloadDanmakuPreferences() } catch { /* Shared error below. */ } finally { busy.value = false }
}
</script>

<template>
  <div class="danmaku-preferences">
    <p v-if="danmakuPreferencesError" role="alert">
      {{ danmakuPreferencesError }}
      <button type="button" :disabled="busy" @click="retry">{{ en ? 'Retry loading' : '重新读取' }}</button>
    </p>
    <p v-if="notice && !danmakuPreferencesError" role="status">{{ notice }}</p>

    <section class="settings-section" aria-labelledby="danmaku-preferences-title">
      <h2 id="danmaku-preferences-title">{{ en ? 'Danmaku settings' : '弹幕显示' }}</h2>
      <fieldset :disabled="busy" :aria-busy="busy" class="settings-card">
        <label class="setting-row">
          <span>{{ en ? 'Enable danmaku' : '启用弹幕' }}</span>
          <input data-testid="danmaku-enabled" class="danmaku-checkbox" type="checkbox" :checked="preferences.enabled" @change="toggle('enabled', $event)" />
        </label>
        <div class="setting-row" data-testid="danmaku-font-form">
          <label for="danmaku-font">{{ en ? 'Danmaku font' : '弹幕字体' }}</label>
          <SystemFontPicker
            select-id="danmaku-font"
            :model-value="preferences.font"
            :default-label="en ? 'Default (player font)' : '默认（跟随播放器字体）'"
            :en="en"
            :disabled="busy"
            test-id="danmaku-font"
            @update:model-value="save('font', $event)"
          />
        </div>
        <label class="setting-row">
          <span>{{ en ? 'Convert top comments to scrolling' : '顶部弹幕转滚动' }}</span>
          <input data-testid="danmaku-top" class="danmaku-checkbox" type="checkbox" :checked="preferences.topToRolling" @change="toggle('topToRolling', $event)" />
        </label>
        <label class="setting-row">
          <span>{{ en ? 'Convert bottom comments to scrolling' : '底部弹幕转滚动' }}</span>
          <input data-testid="danmaku-bottom" class="danmaku-checkbox" type="checkbox" :checked="preferences.bottomToRolling" @change="toggle('bottomToRolling', $event)" />
        </label>
        <div class="setting-row">
          <span>{{ en ? 'Reset danmaku preferences' : '恢复弹幕默认设置' }}</span>
          <button type="button" class="danmaku-btn" data-glass-control="off" data-testid="danmaku-reset" @click="resetDefaults">{{ en ? 'Reset' : '恢复默认' }}</button>
        </div>
      </fieldset>
      <p class="settings-card-note">{{ en ? 'Applies to loaded comments in all player windows. Default follows the current player font.' : '对所有播放器窗口中已加载的弹幕生效。选择“默认”时跟随当前播放器字体。' }}</p>
    </section>

    <section class="settings-section">
      <h2>{{ en ? 'Blocked keywords' : '屏蔽词' }}</h2>
      <fieldset :disabled="busy" :aria-busy="busy" class="settings-card">
        <form class="danmaku-filter-form" data-testid="danmaku-filter-form" @submit.prevent="save('filter', filter)">
          <label for="danmaku-filter">{{ en ? 'Blocked words (comma-separated)' : '屏蔽词（逗号分隔）' }}</label>
          <textarea id="danmaku-filter" v-model="filter" maxlength="1024" rows="4" :placeholder="en ? 'e.g. spoiler, ad' : '例如：剧透, 广告'" />
          <button type="submit" class="danmaku-btn" data-glass-control="off">{{ en ? 'Save blocked words' : '保存屏蔽词' }}</button>
        </form>
      </fieldset>
    </section>
  </div>
</template>

<style scoped>
.danmaku-preferences { min-width: 0; }
.danmaku-preferences fieldset { padding: 0; border: 1px solid var(--border); min-width: 0; }
.danmaku-checkbox { width: 18px; height: 18px; accent-color: var(--primary); cursor: pointer; }
.danmaku-filter-form { display: grid; gap: 10px; padding: 14px 16px; font-size: 13px; }
.danmaku-filter-form textarea { width: 100%; box-sizing: border-box; resize: vertical; border: 1px solid var(--control-border, var(--border)); border-radius: 6px; padding: 8px 10px; background: var(--background); color: var(--foreground); font: inherit; }
.danmaku-filter-form button { justify-self: end; }
.danmaku-btn { border: 1px solid var(--control-border, var(--border)); border-radius: 6px; padding: 6px 12px; background: var(--secondary); color: var(--foreground); font-size: 12px; cursor: pointer; }
.danmaku-preferences [role=alert] { color: var(--destructive, #c33); font-size: 12px; }
.danmaku-preferences [role=status] { color: var(--primary); font-size: 12px; }
</style>
