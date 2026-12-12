<script setup lang="ts">
import {computed, onMounted, onUnmounted, ref, watch} from 'vue'
import { loadPersonMetadata, personCreditWorks, type PersonProfile, type PersonMetadata } from '../personMetadata'
import {ArrowLeft,Heart} from 'lucide-vue-next'
import type {ServerItem} from '../workspace'
import type {Account} from '../../sources/contracts'
import ServerArtwork from '../ServerArtwork.vue'
import ServerPosterRow from './ServerPosterRow.vue'
const props=defineProps<{person:PersonProfile;account?:Account;items:ServerItem[]}>(),emit=defineEmits<{back:[];select:[item:ServerItem];favorite:[];more:[kind:string]}>()
const sections=computed(()=>[{key:'movie',title:'电影',items:props.items.filter(i=>i.kind==='movie')},{key:'series',title:'电视剧',items:props.items.filter(i=>['series','show'].includes(i.kind))},{key:'episode',title:'剧集',items:props.items.filter(i=>i.kind==='episode')},{key:'other',title:'其他',items:props.items.filter(i=>!['movie','series','show','episode'].includes(i.kind))}].filter(s=>s.items.length))
const extra = ref<PersonMetadata>({})
const lookupState = ref<'loading' | 'done' | 'error'>('done')
const creditWorks = computed(() => props.person.tmdbId ? [] : personCreditWorks(props.items))
watch([() => props.account?.id, () => props.person.id, () => props.person.tmdbId,
  () => creditWorks.value.map(work => work.kind + '/' + work.tmdbId).join(',')], async (_, __, cleanup) => {
  let active = true
  cleanup(() => { active = false })
  extra.value = {}
  lookupState.value = 'loading'
  try {
    const data = await loadPersonMetadata(props.person, creditWorks.value)
    if (active) { extra.value = data; lookupState.value = 'done' }
  } catch {
    if (active) lookupState.value = 'error'
  }
}, { immediate: true })
const bio = computed(() => ({
  birthday: props.person.birthday || extra.value.birthday,
  birthPlace: props.person.birthPlace || extra.value.birthPlace,
  deathDate: props.person.deathDate || extra.value.deathDate,
  overview: props.person.overview?.trim() || extra.value.overview,
}))
function onPersonKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
  if (document.querySelector('.electron-modal, [role="dialog"][aria-modal="true"], .arco-modal-wrapper')) return
  event.preventDefault()
  event.stopPropagation()
  emit('back')
}
onMounted(() => window.addEventListener('keydown', onPersonKeydown))
onUnmounted(() => window.removeEventListener('keydown', onPersonKeydown))
</script>
<template>
  <div class="media-server-workspace">
    <div class="detail-page person-shell">
      <header class="person-nav">
        <button type="button" @click="emit('back')"><ArrowLeft :size="18" />返回</button>
      </header>
      <div class="person-hero">
        <div v-if="person.backdropPath" class="person-hero-backdrop" aria-hidden="true">
          <ServerArtwork :account="account" :path="person.backdropPath" alt="">
            <template #fallback><span /></template>
          </ServerArtwork>
        </div>
        <div class="person-hero-card-row">
          <div class="person-hero-poster media-image-frame">
            <ServerArtwork :account="account" :path="person.imagePath" :alt="person.name" />
          </div>
          <div class="person-info">
            <div class="person-heading">
              <h1>{{ person.name }}</h1>
              <button v-if="account" type="button" :aria-pressed="!!person.favorite" :aria-label="person.favorite ? '取消收藏' : '收藏'" @click="emit('favorite')">
                <Heart :size="19" :fill="person.favorite ? 'currentColor' : 'none'" />
              </button>
            </div>
            <div class="person-shelf-body">
              <div v-if="bio.birthday" class="person-bio-row person-bio-row-inline"><span>出生</span><strong>{{ bio.birthday }}</strong></div>
              <div v-if="bio.birthPlace" class="person-bio-row person-bio-row-inline"><span>出生地</span><strong>{{ bio.birthPlace }}</strong></div>
              <div v-if="bio.deathDate" class="person-bio-row person-bio-row-inline"><span>逝世</span><strong>{{ bio.deathDate }}</strong></div>
              <p v-if="bio.overview" class="person-shelf-overview">{{ bio.overview }}</p>
              <p v-if="!bio.birthday && !bio.birthPlace && !bio.deathDate && !bio.overview" class="person-shelf-overview" role="status">{{ lookupState === 'loading' ? '正在加载人物资料…' : lookupState === 'error' ? '人物资料暂时无法加载' : '暂无人物资料' }}</p>
            </div>
          </div>
        </div>
      </div>
      <div class="person-content">
        <section v-for="section in sections" :key="section.key" class="detail-section person-section">
          <ServerPosterRow :title="section.title" :items="section.items" :account="account" :landscape="section.key === 'episode'" :more="!!account" @more="emit('more', section.key)" @select="emit('select', $event)" />
        </section>
      </div>
    </div>
  </div>
</template>
<style scoped src="./workspace.css"></style>
<style src="./workspace-overrides.css"></style>
