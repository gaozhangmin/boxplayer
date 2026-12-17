<script setup lang="ts">
defineProps<{ label: string }>()
</script>

<template>
  <span class="bp-protocol-badge" aria-hidden="true">
    <svg viewBox="0 0 32 32" class="bp-protocol-badge-svg">
      <rect x="0" y="0" width="32" height="32" rx="7" fill="var(--bp-brand-primary)" />
      <path
        d="M6.5 9.5h6.2l2.1 2.1h10.7A2.2 2.2 0 0 1 27.7 13.8v9.9a2.2 2.2 0 0 1-2.2 2.2h-19a2.2 2.2 0 0 1-2.2-2.2V11.7a2.2 2.2 0 0 1 2.2-2.2Z"
        fill="#ffffff"
      />
      <text
        x="16"
        y="21.4"
        text-anchor="middle"
        fill="var(--bp-brand-primary)"
        :font-size="label.length > 3 ? 6.2 : 7.6"
        font-weight="800"
        font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Rounded', sans-serif"
      >{{ label }}</text>
    </svg>
  </span>
</template>

<style scoped>
.bp-protocol-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  flex-shrink: 0;
}
.bp-protocol-badge-svg {
  width: 100%;
  height: 100%;
  display: block;
}
</style>
