<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ChevronDown, Check, Search, X } from 'lucide-vue-next'
import { loadSystemFonts, orderedFontChoices } from './systemFonts'

const props = withDefaults(defineProps<{
  modelValue: string
  defaultLabel: string
  en?: boolean
  disabled?: boolean
  testId?: string
  selectId?: string
}>(), {
  en: false,
  disabled: false,
  testId: undefined,
  selectId: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const available = ref<string[]>([])
const pickerOpen = ref(false)
const search = ref('')

onMounted(() => {
  void loadSystemFonts().then(list => {
    available.value = list
  })
})

const options = computed(() => orderedFontChoices(available.value, props.modelValue))
const filteredOptions = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return options.value
  return options.value.filter(font => font.toLowerCase().includes(q))
})

function onSelectChange(event: Event) {
  const target = event.target as HTMLSelectElement
  emit('update:modelValue', target.value)
}

function chooseFont(value: string) {
  emit('update:modelValue', value)
  pickerOpen.value = false
  search.value = ''
}
</script>

<template>
  <div class="system-font-picker">
    <span class="settings-select system-font-select">
      <select
        :id="selectId"
        :value="modelValue"
        :disabled="disabled"
        :data-testid="testId"
        @change="onSelectChange"
      >
        <option value="">{{ defaultLabel }}</option>
        <option v-for="font in options" :key="font" :value="font">{{ font }}</option>
      </select>
      <ChevronDown :size="14" />
    </span>
    <button
      type="button"
      class="font-picker-trigger"
      data-glass-control="off"
      :disabled="disabled"
      :data-testid="testId ? `${testId}-browse` : undefined"
      @click="pickerOpen = true"
    >
      {{ en ? 'Browse' : '预览' }}
    </button>

    <Teleport to="body">
      <div
        v-if="pickerOpen"
        class="font-picker-backdrop"
        role="dialog"
        aria-modal="true"
        :aria-label="en ? 'Choose font' : '选择字体'"
        @click.self="pickerOpen = false"
      >
        <div class="font-picker-sheet">
          <header class="font-picker-header">
            <h3>{{ en ? 'Choose font' : '选择字体' }}</h3>
            <button type="button" class="font-picker-close" data-glass-control="off" :aria-label="en ? 'Close' : '关闭'" @click="pickerOpen = false">
              <X :size="16" />
            </button>
          </header>
          <div class="font-picker-search">
            <Search :size="14" />
            <input
              v-model="search"
              type="search"
              :placeholder="en ? 'Filter installed fonts…' : '搜索系统已安装字体…'"
              data-testid="font-picker-search"
              autofocus
            />
          </div>
          <div class="font-picker-preview" :style="modelValue ? { fontFamily: modelValue } : undefined">
            <span class="font-picker-preview-tag">{{ modelValue || defaultLabel }}</span>
            <p>{{ en ? 'The quick brown fox · 字幕效果预览 123' : 'BoxPlayer 字幕效果预览 · The quick brown fox 123' }}</p>
          </div>
          <div class="font-picker-list" role="listbox">
            <button
              type="button"
              role="option"
              class="font-picker-item"
              data-glass-control="off"
              :aria-selected="modelValue === ''"
              @click="chooseFont('')"
            >
              <span>{{ defaultLabel }}</span>
              <Check v-if="modelValue === ''" :size="16" class="font-picker-check" />
            </button>
            <button
              v-for="font in filteredOptions"
              :key="font"
              type="button"
              role="option"
              class="font-picker-item"
              data-glass-control="off"
              :aria-selected="modelValue === font"
              @click="chooseFont(font)"
            >
              <span :style="{ fontFamily: font }">{{ font }}</span>
              <Check v-if="modelValue === font" :size="16" class="font-picker-check" />
            </button>
            <p v-if="!filteredOptions.length" class="font-picker-empty">
              {{ en ? 'No matching fonts found' : '未找到匹配的字体' }}
            </p>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.system-font-picker { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.system-font-select select { width: 176px; max-width: 100%; }
.font-picker-trigger { height: 32px; padding: 0 11px; border: 1px solid var(--control-border, var(--border)); border-radius: 6px; background: var(--secondary); color: var(--foreground); font-size: 12px; white-space: nowrap; cursor: pointer; }
.font-picker-trigger:hover:not(:disabled) { opacity: .88; }
.font-picker-trigger:disabled { opacity: .5; cursor: not-allowed; }
.font-picker-backdrop { position: fixed; inset: 0; z-index: 900; display: grid; place-items: center; padding: 24px; background: rgba(0, 0, 0, .42); }
.font-picker-sheet { width: min(520px, 92vw); max-height: min(600px, 84vh); display: flex; flex-direction: column; border-radius: 12px; border: 1px solid var(--border); background: var(--background); color: var(--foreground); box-shadow: 0 18px 48px rgba(0, 0, 0, .28); overflow: hidden; }
.font-picker-header { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid var(--border); }
.font-picker-header h3 { margin: 0; font-size: 15px; font-weight: 600; }
.font-picker-close { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 6px; background: transparent; color: var(--muted-text); cursor: pointer; }
.font-picker-close:hover { background: var(--secondary); color: var(--foreground); }
.font-picker-search { display: flex; align-items: center; gap: 8px; padding: 10px 18px; border-bottom: 1px solid var(--border); color: var(--muted-text); }
.font-picker-search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--foreground); font-size: 13px; }
.font-picker-preview { padding: 12px 18px; border-bottom: 1px solid var(--border); background: var(--secondary); }
.font-picker-preview-tag { display: inline-block; font-size: 11px; color: var(--muted-text); margin-bottom: 4px; }
.font-picker-preview p { margin: 0; font-size: 16px; line-height: 1.5; }
.font-picker-list { flex: 1; overflow: auto; padding: 6px 10px 12px; }
.font-picker-item { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 9px 10px; border: 0; border-radius: 7px; background: transparent; color: var(--foreground); font-size: 15px; text-align: left; cursor: pointer; }
.font-picker-item:hover { background: var(--secondary); }
.font-picker-item[aria-selected=true] { background: color-mix(in srgb, var(--primary) 14%, transparent); }
.font-picker-check { color: var(--primary); flex: none; }
.font-picker-empty { padding: 20px 10px; text-align: center; font-size: 13px; color: var(--muted-text); }
</style>
