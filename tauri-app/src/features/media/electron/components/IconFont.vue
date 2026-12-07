<script setup lang="ts">
import { computed } from 'vue'
import { iconFontComponent } from '@/features/files/electron/iconFontComponents'

interface Props {
  name: string
  size?: number | string
  strokeWidth?: number | string
  fill?: string
  color?: string
}
const props = withDefaults(defineProps<Props>(), {
  strokeWidth: 1.8,
  fill: 'none'
})

const Comp = computed(() => iconFontComponent(props.name))
</script>

<template>
  <component
    :is="Comp"
    v-bind="props.size != null ? { size: props.size } : {}"
    :stroke-width="props.strokeWidth"
    :color="props.color"
    :fill="props.fill"
    :class="['iconfont-svg', props.name]"
    :style="props.size != null ? { width: typeof props.size === 'number' ? props.size + 'px' : props.size, height: typeof props.size === 'number' ? props.size + 'px' : props.size } : undefined"
  />
</template>

<style>
.iconfont-svg {
  /* 让 svg 的描述空间按字体大小自适应（兼容老 .iconfont CSS 规则用 font-size 控制大小） */
  width: 1em;
  height: 1em;
  display: inline-block;
  vertical-align: -0.15em;
  flex-shrink: 0;
}
</style>
