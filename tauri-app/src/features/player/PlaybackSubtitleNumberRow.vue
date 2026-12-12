<script setup lang="ts">
import { Minus, Plus } from 'lucide-vue-next'
const props = withDefaults(defineProps<{ label: string; value: number; min: number; max: number; step: number; unit?: string; digits?: number; editable?: boolean; disabled?: boolean }>(), { unit: '', digits: 0, editable: false, disabled: false })
const emit = defineEmits<{ change: [value: number] }>()
const change = (value: number) => { if (Number.isFinite(value)) emit('change', Math.max(props.min, Math.min(props.max, Number(value.toFixed(3))))) }
</script>
<template>
  <div class="subtitle-number-row" :class="{ 'is-disabled': disabled }">
    <span>{{ label }}</span>
    <input v-if="editable" :disabled="disabled" :value="value.toFixed(digits)" :min="min" :max="max" :step="step" type="number" :aria-label="label" @change="change(Number(($event.target as HTMLInputElement).value))" />
    <span v-else class="subtitle-number-value">{{ value.toFixed(digits) }}{{ unit }}</span>
    <span v-if="editable">{{ unit }}</span>
    <div class="subtitle-stepper">
      <button type="button" :disabled="disabled || value <= min" :aria-label="`减少${label}`" @click="change(value - step)"><Minus :size="16" :stroke-width="1.75" /></button>
      <button type="button" :disabled="disabled || value >= max" :aria-label="`增加${label}`" @click="change(value + step)"><Plus :size="16" :stroke-width="1.75" /></button>
    </div>
  </div>
</template>
<style scoped>
.subtitle-number-row { display:flex; align-items:center; gap:8px; min-height:40px; border-bottom:1px solid #80808022; font-family:inherit; font-size:13px; font-weight:400; color:#e5e6ea; }
.subtitle-number-row > span:first-child { flex:1; }
.subtitle-number-row.is-disabled { opacity:.4; }
.subtitle-number-value { font-size:13px; font-variant-numeric:tabular-nums; color:#f3f3f4; }
input { font:inherit; font-size:12.5px; font-variant-numeric:tabular-nums; width:60px; border:1px solid var(--bp-border-strong, rgba(255,255,255,.18)); border-radius:var(--bp-radius-xs, 6px); padding:4px 6px; background:var(--bp-surface-subtle, #26272b); color:var(--bp-text-primary, #f4f4f6); text-align:right; }
.subtitle-stepper { display:flex; background:#80808022; border-radius:20px; }
button { font:inherit; display:grid; place-items:center; width:34px; height:30px; background:transparent; border:0; color:inherit; cursor:pointer; }
button + button { border-left:1px solid #80808030; }
button:disabled { opacity:.3; cursor:default; }
</style>
