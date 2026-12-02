<script setup lang="ts">
import { RotateCw } from 'lucide-vue-next'

defineProps<{ size: number; busy?: boolean }>()
</script>

<template>
  <span
    v-if="busy"
    class="home-refresh-spinner"
    :style="{ width: size + 'px', height: size + 'px' }"
    aria-hidden="true"
  >
    <span
      v-for="spoke in 8"
      :key="spoke"
      class="home-refresh-spoke"
      :style="{ transform: `rotate(${45 * (spoke - 1)}deg)`, opacity: spoke / 8 }"
    />
  </span>
  <RotateCw v-else class="home-refresh-arrow" :size="size" aria-hidden="true" />
</template>

<style scoped>
.home-refresh-spinner {
  position: relative;
  display: inline-block;
  flex: none;
  vertical-align: middle;
  animation: home-refresh-turn .8s steps(8) infinite;
}

.home-refresh-spoke {
  position: absolute;
  inset: 0;
}

.home-refresh-spoke::before {
  position: absolute;
  top: 2%;
  left: 45%;
  width: 10%;
  height: 27%;
  border-radius: 999px;
  background-color: currentColor;
  content: '';
}

@keyframes home-refresh-turn {
  to { transform: rotate(1turn); }
}

@media (prefers-reduced-motion: reduce) {
  .home-refresh-spinner { animation: none; }
}
</style>
