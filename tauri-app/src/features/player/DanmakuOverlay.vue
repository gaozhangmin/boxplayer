<script setup lang="ts">
import {computed,ref,watch,onMounted,onUnmounted} from 'vue'
import {visibleComments,type Comment} from './danmakuTimeline'
import {danmakuPreferences,initializeDanmakuPreferences} from './danmakuPreferences'
import { defaultDanmakuPresentation, type DanmakuPresentation } from './electronPlaybackModel'
const props=defineProps<{comments:Comment[];position:number;playing:boolean;speed:number;enabled:boolean;filter?:string;presentation?:DanmakuPresentation}>()
const clock=ref(props.position);let anchor=performance.now(),origin=props.position
watch(()=>[props.position,props.playing,props.speed],()=>{origin=props.position;anchor=performance.now();clock.value=origin})
let frame=0;const tick=()=>{clock.value=origin+(props.playing?(performance.now()-anchor)/1000*props.speed:0);frame=requestAnimationFrame(tick)};frame=requestAnimationFrame(tick);onUnmounted(()=>cancelAnimationFrame(frame))
onMounted(()=>{void initializeDanmakuPreferences().catch(()=>{/* The shared error is displayed by settings/player. */})})
const presentation = computed(() => props.presentation ?? defaultDanmakuPresentation())
const rows=computed(()=>props.enabled&&danmakuPreferences.enabled?visibleComments(props.comments,clock.value-presentation.value.delay,[danmakuPreferences.filter,props.filter||''].filter(Boolean).join(','),danmakuPreferences,presentation.value.speed):[])
const fontStyle=computed(()=>({
  ...(danmakuPreferences.font ? { fontFamily: `${JSON.stringify(danmakuPreferences.font)}, sans-serif` } : {}),
  '--danmaku-font-size': presentation.value.fontSize+'px',
  '--danmaku-border': presentation.value.borderSize+'px',
  '--danmaku-opacity': presentation.value.opacity/100,
}))
const lane = (row: typeof rows.value[number]) => {
  const visibleArea = presentation.value.area
  return row.mode === 2 ? 75 - row.lane * visibleArea * .05 : 8 + row.lane * visibleArea * .05
}
</script>
<template><div class="danmaku-overlay" aria-hidden="true" :style="fontStyle"><span v-for="row in rows" :key="row.index" :style="{top:lane(row)+'%',left:row.mode===0?(100-row.progress*135)+'%':'50%',color:row.color,transform:row.mode===0?'none':'translateX(-50%)'}">{{row.text}}</span></div></template>
<style scoped>.danmaku-overlay{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:100}.danmaku-overlay span{position:absolute;white-space:nowrap;font-size:var(--danmaku-font-size);font-weight:600;-webkit-text-stroke:var(--danmaku-border) #000;paint-order:stroke fill;opacity:var(--danmaku-opacity)}</style>
