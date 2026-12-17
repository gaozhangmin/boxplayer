<script lang="ts">
interface DetailCard {
  id: string
  kind: string
  title: string
  selected?: boolean
  rows: { label: string; value: string }[]
}

</script>
<script setup lang="ts" generic="Card extends DetailCard">
import IconFont from '@/features/files/electron/IconFont.vue'

defineProps<{
  cards: Card[]
  file?: { source: string; name?: string; path?: string; summary?: string }
  interactive?: boolean
  selectable?: boolean
}>()
const emit = defineEmits<{ inspect: [card: Card]; select: [card: Card] }>()
</script>

<template>
  <section v-if="cards.length || file" class="scraped-media-info-section">
    <div class="section-header scraped-media-info-header">
      <h3>媒体</h3>
    </div>
    <div v-if="file" class="detail-file-bar">
      <div class="detail-file-source">在 {{ file.source }} 上</div>
      <div v-if="file.path" class="detail-file-path" :title="file.path">路径：{{ file.path }}</div>
      <div v-if="file.name && file.path?.split(/[/\\]/).pop() !== file.name" class="detail-file-name" :title="file.name">{{ file.name }}</div>
      <div v-if="file.summary" class="detail-file-meta">{{ file.summary }}</div>
    </div>

    <div class="detail-media-card-rail">
      <div v-for="card in cards" :key="card.id" class="detail-media-card-entry" :class="{inspectable:interactive&&selectable}">
      <article
        class="detail-media-card"
        data-glass-control="off"
        :class="[{ selected: card.selected }, `detail-media-card-${card.kind}`]"
        :data-media-kind="card.kind"
        :aria-pressed="selectable ? !!card.selected : undefined"
        :role="interactive ? 'button' : undefined"
        :tabindex="interactive ? 0 : undefined"
        @click="selectable ? emit('select', card) : interactive && emit('inspect', card)"
        @dblclick="selectable && emit('inspect', card)"
        @keydown.enter="selectable ? emit('select', card) : interactive && emit('inspect', card)"
        @keydown.space.prevent="selectable ? emit('select', card) : interactive && emit('inspect', card)"
      >
        <div v-if="card.selected" class="detail-media-card-selected-badge">
          <IconFont name="iconcheck" />
        </div>
        <div class="detail-media-card-title">
          <div class="detail-media-card-heading">
            <span class="detail-media-kind-badge">{{ card.kind === 'video' ? '影' : card.kind === 'audio' ? '声' : '字' }}</span>
            <span class="detail-media-card-title-text" :title="card.title">{{ card.title }}</span>
          </div>
        </div>
        <div class="detail-media-card-body">
          <div v-for="row in card.rows" :key="`${card.id}-${row.label}`" class="detail-media-row">
            <span>{{ row.label }}</span>
            <strong :title="row.value">{{ row.value }}</strong>
          </div>
        </div>
      </article>
      <button v-if="interactive && selectable" type="button" class="detail-media-card-inspect" :aria-label="'查看'+card.title+'详情'" @click="emit('inspect',card)">详情</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* Interactive information cards use a translucent surface so poster ambient hues show through. */
.scraped-media-info-section .detail-media-card[data-glass-control='off'] {
  border-radius: var(--bp-radius-lg);
  box-shadow: none !important;
  background: rgba(255, 255, 255, 0.06) !important;
  border-color: rgba(255, 255, 255, 0.16) !important;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  transition: background 0.18s ease, border-color 0.18s ease;
}
.scraped-media-info-section .detail-media-card[data-glass-control='off']:hover {
  background: rgba(255, 255, 255, 0.11) !important;
  border-color: rgba(255, 255, 255, 0.26) !important;
}
.scraped-media-info-section .detail-media-card[data-glass-control='off'].selected {
  background: rgba(var(--bp-brand-primary-rgb), 0.14) !important;
  border-color: rgba(var(--bp-brand-primary-rgb), 0.65) !important;
}
body:not([arco-theme='dark']) .scraped-media-info-section .detail-media-card[data-glass-control='off'] {
  background: rgba(255, 255, 255, 0.62) !important;
  border-color: rgba(24, 28, 36, 0.12) !important;
}
body:not([arco-theme='dark']) .scraped-media-info-section .detail-media-card[data-glass-control='off']:hover {
  background: rgba(255, 255, 255, 0.80) !important;
  border-color: rgba(24, 28, 36, 0.20) !important;
}
body:not([arco-theme='dark']) .scraped-media-info-section .detail-media-card[data-glass-control='off'].selected {
  background: color-mix(in srgb, var(--bp-brand-tint) 65%, rgba(255, 255, 255, 0.72)) !important;
  border-color: var(--bp-brand-primary) !important;
}
</style>

<style scoped>
.detail-media-card-entry { position:relative; display:flex; flex:0 0 auto; }
.detail-media-card-entry.inspectable .detail-media-card { padding-bottom:46px; }
.detail-media-card-inspect { position:absolute; inset-inline-end:14px; inset-block-end:10px; z-index:1; min-height:28px; padding:2px 10px; border:1px solid rgba(255, 255, 255, 0.18); border-radius:var(--bp-radius-xs); background:rgba(255, 255, 255, 0.10); color:var(--bp-text-primary); font:inherit; cursor:pointer; }
body:not([arco-theme='dark']) .detail-media-card-inspect { border-color:rgba(24, 28, 36, 0.14); background:rgba(255, 255, 255, 0.76); }
.detail-media-card-inspect:focus-visible { outline:var(--bp-stroke-focus) solid var(--bp-border-focus); outline-offset:2px; }
</style>
