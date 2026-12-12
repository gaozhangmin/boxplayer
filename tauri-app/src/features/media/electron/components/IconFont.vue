<script setup lang="ts">
import BpIcon from '@/components/bp/BpIcon.vue'

defineOptions({ name: 'IconFont' })

withDefaults(
  defineProps<{
    name?: string
    size?: number
    className?: string
  }>(),
  {
    name: '',
    size: 18,
    className: undefined,
  },
)
</script>

<template>
  <BpIcon v-if="name" :name="name" :size="size" :class="['iconfont', name, className]" />
</template>
