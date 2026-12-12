<script setup lang="ts">
import {nextTick,ref} from 'vue'
import {ChevronDown,ChevronUp,GripVertical} from 'lucide-vue-next'
import ElectronModal from '@/components/dialog/ElectronModal.vue'
const props=defineProps<{choices:{key:string;title:string}[];visible:string[]}>(),emit=defineEmits<{close:[];save:[keys:string[]]}>()
const draft=ref([...props.visible.map(key=>props.choices.find(c=>c.key===key)).filter((v):v is {key:string;title:string}=>!!v),...props.choices.filter(c=>!props.visible.includes(c.key))].map(c=>({...c,visible:props.visible.includes(c.key)}))),dragged=ref('')
const list = ref<HTMLElement>()
const live = ref('')
function move(from: number, to: number) {
  if (from < 0 || to < 0 || to >= draft.value.length || from === to) return
  const item = draft.value.splice(from, 1)[0]!
  draft.value.splice(to, 0, item)
  live.value = item.title + '，第 ' + (to + 1) + ' 项，共 ' + draft.value.length + ' 项'
}
function drop(key: string) {
  move(draft.value.findIndex(c => c.key === dragged.value), draft.value.findIndex(c => c.key === key))
  dragged.value = ''
}
async function step(index: number, delta: -1 | 1) {
  const key = draft.value[index]?.key
  if (!key || index + delta < 0 || index + delta >= draft.value.length) return
  move(index, index + delta)
  await nextTick()
  const row = Array.from(list.value?.querySelectorAll<HTMLElement>('[data-section-key]') || []).find(n => n.dataset.sectionKey === key)
  const same = row?.querySelector<HTMLButtonElement>(delta < 0 ? '.move-up' : '.move-down')
  const next = same && !same.disabled ? same : row?.querySelector<HTMLButtonElement>('button:not(:disabled)')
  next?.focus({ preventScroll: true })
}
</script>
<template><ElectronModal title="媒体管理" :width="560" @close="emit('close')"><div class="home-library-manager-panel"><p class="home-library-manager-hint">勾选要在首页显示的栏目。拖动或使用上下箭头调整顺序。</p><p class="reorder-status" aria-live="polite">{{live}}</p><div ref="list" class="home-library-manager-list"><div v-for="(item,index) in draft" :key="item.key" class="home-library-manager-item" :data-section-key="item.key" draggable="true" @dragstart="dragged=item.key" @dragover.prevent @drop.prevent="drop(item.key)"><GripVertical :size="18"/><label><input v-model="item.visible" type="checkbox"/>{{item.title}}</label><button type="button" class="move-up" :disabled="index===0" :aria-label="'上移：'+item.title" :title="'上移：'+item.title" @click="step(index,-1)"><ChevronUp :size="16"/></button><button type="button" class="move-down" :disabled="index===draft.length-1" :aria-label="'下移：'+item.title" :title="'下移：'+item.title" @click="step(index,1)"><ChevronDown :size="16"/></button></div></div><div class="home-library-manager-footer"><button @click="emit('close')">取消</button><button class="primary" @click="emit('save',draft.filter(c=>c.visible).map(c=>c.key))">保存</button></div></div></ElectronModal></template>
<style scoped src="./workspace.css"></style>
<style scoped>.reorder-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.home-library-manager-item button{display:grid;place-items:center;border:0;background:transparent;color:inherit;border-radius:5px;width:30px;height:30px;flex-shrink:0}.home-library-manager-item button:disabled{opacity:.3}.home-library-manager-item button:focus-visible{outline:2px solid var(--primary);outline-offset:1px}.home-library-manager-item{display:flex;align-items:center;gap:12px;padding:12px;border-radius:10px;background:var(--secondary);margin-bottom:10px}.home-library-manager-item label{display:flex;align-items:center;gap:10px;flex:1}input{accent-color:var(--primary)}.home-library-manager-footer{display:flex;justify-content:flex-end;gap:12px;margin-top:20px}.home-library-manager-footer button{padding:7px 16px;border-radius:4px;background:var(--secondary)}.home-library-manager-footer .primary{background:var(--primary);color:white}</style>
