<script setup lang="ts">
import {Image as ImageIcon} from 'lucide-vue-next'
import {t} from '@/features/media/electron/i18n'
import {archiveCodec} from './visualArchives'
import {personalVisualsEnabled} from './personalVisuals'
defineProps<{value:number;playerInterface?:'particleStage'|'fresh'}>()
const emit=defineEmits<{change:[value:number];fresh:[]}>()
// External Sonic layers are added when their renderers are connected; no fake selections.
const order=archiveCodec.order.filter(id=>id!==8&&(id!==7||personalVisualsEnabled))
</script>
<template>
 <div class="preset-grid" aria-label="视觉预设">
  <button class="preset-card" :class="{active:playerInterface==='fresh'}" data-preset="fresh" :aria-pressed="playerInterface==='fresh'" @click="emit('fresh')">
   <span class="pc-icon" aria-hidden="true"><ImageIcon :size="24" :stroke-width="1.75" /></span>
   <span class="pc-name">{{ t('music.cleanPlaybackInterface') }}</span>
  </button>
  <button v-for="id in order" :key="id" class="preset-card" :class="{active:playerInterface!=='fresh'&&value===id,premium:!!archiveCodec.presets[id].accent}" :data-preset="id" :style="{'--preset-accent':archiveCodec.presets[id].accent,'--preset-accent-2':archiveCodec.presets[id].accent2}" :aria-pressed="playerInterface!=='fresh'&&value===id" @click="emit('change',id)">
   <span class="pc-icon" aria-hidden="true" v-html="archiveCodec.icons[id]"/>
   <span class="pc-name" v-html="archiveCodec.presets[id].nameHtml||archiveCodec.presets[id].name"/>
   <span class="pc-desc">{{id===5?'粒子星河 · 音乐律动':archiveCodec.presets[id].desc}}</span>
  </button>
 </div>
</template>
<style scoped>
.preset-card{font:inherit;text-align:left;min-width:0;color:#edf1f7}.preset-card .pc-icon{pointer-events:none}.preset-card .pc-name,.preset-card .pc-desc{display:block}.preset-card.active{border-color:color-mix(in srgb,var(--bp-brand-primary, #f3903f) 55%,transparent);background:color-mix(in srgb,var(--bp-brand-primary, #f3903f) 14%,transparent);box-shadow:0 0 0 1px color-mix(in srgb,var(--bp-brand-primary, #f3903f) 28%,transparent)}.preset-card.premium{background:linear-gradient(135deg,color-mix(in srgb,var(--preset-accent) 8%,transparent),color-mix(in srgb,var(--preset-accent-2) 5%,transparent))}.preset-card:focus-visible{outline:2px solid var(--bp-border-focus, #f3903f);outline-offset:2px}.pc-name:deep(.pc-name-en){display:block;font-size:11px;opacity:.7;letter-spacing:.4px;margin-top:2px}.pc-desc{font-size:11px}
</style>
