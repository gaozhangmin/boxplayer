<script setup lang="ts">
import { computed } from 'vue'
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui'

const props = withDefaults(
  defineProps<{
    title?: string
    placement?: 'top' | 'bottom' | 'left' | 'right' | string
    delay?: number
  }>(),
  {
    title: '',
    placement: 'top',
    delay: 400,
  },
)

const side = computed<'top' | 'bottom' | 'left' | 'right'>(() => {
  const p = String(props.placement || '')
  if (p.startsWith('bottom')) return 'bottom'
  if (p.startsWith('left')) return 'left'
  if (p.startsWith('right')) return 'right'
  return 'top'
})
</script>

<template>
  <TooltipProvider v-if="title || $slots.title" :delay-duration="delay">
    <TooltipRoot>
      <TooltipTrigger as-child>
        <slot />
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent :side="side" :side-offset="6" class="bp-tooltip">
          <slot name="title">{{ title }}</slot>
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </TooltipProvider>
  <slot v-else />
</template>

<style>
.bp-tooltip {
  z-index: var(--bp-z-tooltip, 1500);
  max-width: 280px;
  padding: 6px 10px;
  border: var(--bp-stroke-hairline, 1px) solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-xs, 6px);
  background: var(--bp-surface-overlay);
  color: var(--bp-text-primary);
  font-family: var(--bp-font-sans);
  font-size: var(--bp-type-caption-size, 11px);
  font-weight: var(--bp-weight-medium, 500);
  line-height: 1.4;
  box-shadow: var(--bp-elevation-overlay);
  pointer-events: none;
  user-select: none;
}
</style>
