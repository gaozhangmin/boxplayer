<script setup lang="ts">
import { computed, ref } from 'vue'
import { providerIcon } from '@/features/files/sourcePresentation'
import { Star } from 'lucide-vue-next'
import {libraryCategoryIcon} from './icons'
import ServerArtwork from '@/features/servers/ServerArtwork.vue'
import type {Account} from '@/features/sources/contracts'
const props=defineProps<{route?:string;server?:boolean;folder?:boolean;cover?:string;account?:Account;serverCover?:string}>()
const failedProvider=ref('')
const provider=computed(()=>props.server&&props.account?providerIcon(props.account.providerId):undefined)
</script>
<template><div class="favorite-art" :class="[route?.split('/')[0],{server,folder}]"><ServerArtwork v-if="account&&serverCover" :account="account" :path="serverCover" alt=""/><img v-else-if="cover" :src="cover" alt="" draggable="false"/><img v-else-if="provider&&failedProvider!==provider" class="favorite-provider-icon" :src="provider" alt="" draggable="false" @error="failedProvider=provider"/><component v-else :is="route?libraryCategoryIcon(route):Star" :size="48" :stroke-width="2" aria-hidden="true"/></div></template>
<style scoped>
.favorite-art{position:relative;aspect-ratio:1.8;border-radius:var(--bp-radius-md);border:1px solid var(--bp-fav-stroke);display:flex;align-items:center;justify-content:center;color:var(--bp-fav-icon);background:var(--bp-fav-grad-default);overflow:hidden;transition:transform .18s ease,filter .18s ease,box-shadow .18s ease}
.favorite-art.movies,.favorite-art.series{background:var(--bp-fav-grad-movies)}
.favorite-art.tv{background:var(--bp-fav-grad-tv)}
.favorite-art.music{background:var(--bp-fav-grad-music)}
.favorite-art.server{background:var(--bp-fav-grad-server)}
.favorite-art.folder{background:var(--bp-fav-grad-folder)}
.favorite-art.playlist{background:var(--bp-fav-grad-playlist)}
.favorite-art.other{background:var(--bp-fav-grad-other)}
.favorite-art.books,.favorite-art.book{background:var(--bp-fav-grad-book)}
.favorite-art:hover{transform:translateY(-1px) scale(1.02);filter:brightness(1.06);box-shadow:var(--bp-elevation-sm)}
.favorite-art :deep(img){position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.favorite-art img.favorite-provider-icon{position:static;width:48px;height:48px;object-fit:contain}
.favorite-art :deep(svg){color:inherit;width:48px;height:48px}
</style>
