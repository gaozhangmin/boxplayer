<script setup lang="ts">
import { Primitive, type PrimitiveProps } from 'reka-ui'
import { cva } from 'class-variance-authority'
import { cn } from '@/lib/utils'

interface Props extends PrimitiveProps { variant?: 'default' | 'outline' | 'ghost'; size?: 'default' | 'icon'; class?: string }
const props = withDefaults(defineProps<Props>(), { as: 'button', variant: 'default', size: 'default' })
const variants = cva('inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45', {
  variants: { variant: { default: 'bg-primary text-primary-foreground hover:opacity-90', outline: 'border border-border bg-background hover:bg-muted/30', ghost: 'hover:bg-muted/30' }, size: { default: 'h-[34px] px-3.5', icon: 'size-[34px] p-0' } }
})
</script>
<template><Primitive :as="as" :as-child="asChild" :class="cn(variants({ variant, size }), props.class)" :data-button-variant="variant"><slot /></Primitive></template>
