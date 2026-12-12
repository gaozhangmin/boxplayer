<script setup lang="ts">
import {ref} from 'vue'
import {Cloud,ChevronDown} from 'lucide-vue-next'
import type {FileSidebarEntry} from './sidebar'
import {t} from './electron/i18n'
defineProps<{entries:FileSidebarEntry[];collapsed:boolean;active:boolean;selectedId?:string}>()
const emit=defineEmits<{open:[id?:string]}>()
const expanded=ref(true)
</script>
<template>
<section class="cloud-sidebar" data-sidebar-root="cloud" :class="{collapsed}">
 <div class="group-header"><button class="group-heading" :class="{selected:active}" :aria-current="(active && !selectedId) ? 'page' : undefined" :title="t('filesOverview.cloud')" @click="emit('open')"><Cloud :size="18"/><span>{{t('filesOverview.cloud')}}</span></button><button class="group-toggle" :aria-label="t('unified.expandGroup',{name:t('filesOverview.cloud')})" :aria-expanded="expanded" @click="expanded=!expanded"><ChevronDown :size="14"/></button></div>
 <div v-show="expanded" class="nav-children"><button v-for="entry in entries" :key="entry.id" :class="{selected:active&&entry.id===selectedId}" :aria-current="(active&&entry.id===selectedId) ? 'page' : undefined" @click="emit('open',entry.sourceId)"><img v-if="entry.icon" :src="entry.icon" alt=""/><Cloud v-else :size="18"/><span>{{entry.title}}</span></button></div>
</section>
</template>
<style scoped>
.group-header{display:flex;align-items:center}.group-heading,.nav-children button{display:flex;align-items:center;gap:12px;border:0;background:transparent;color:inherit;width:100%;border-radius:var(--bp-radius-sm);text-align:left;min-height:39px;padding:8px 12px;font-size:15px;cursor:pointer}.group-heading{font-weight:600;margin:12px 0 4px;flex:1}.group-toggle{border:0;background:transparent;color:inherit;padding:8px;cursor:pointer}.nav-children{padding-left:14px}.nav-children img{width:18px;height:18px;object-fit:contain}.nav-children span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}svg{color:var(--primary);flex-shrink:0}.selected{background:var(--muted)!important}.collapsed .nav-children,.collapsed .group-toggle,.collapsed .group-heading span{display:none}.collapsed .group-heading{justify-content:center}.group-heading:focus-visible,.nav-children button:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
</style>
