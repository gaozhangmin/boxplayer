<script setup lang="ts">
import {computed,onBeforeUnmount,ref,shallowRef,watch} from 'vue'
import {drawSonicAudioFrame,type SonicAudioCapture} from './sonic-audio-upstream'
const props=defineProps<{active:boolean;automatic:boolean;read?:()=>SonicAudioCapture|null}>()
const open=ref(false),canvas=ref<HTMLCanvasElement>(),snapshot=shallowRef<SonicAudioCapture|null>(null),failed=ref(false)
let raf=0,lastDraw=-Infinity,disposed=false
const clamp=(value:unknown)=>Math.max(0,Math.min(1,Number(value)||0))
const label=computed(()=>{
 if(failed.value)return '频谱暂不可用'
 if(!snapshot.value)return '等待实时频谱'
 const frame=snapshot.value.frame,start=Math.round(Number(frame.triggerHzStart)||Number(frame.kickHzStart)||0),end=Math.round(Number(frame.triggerHzEnd)||Number(frame.kickHzEnd)||0)
 const range=start&&end?`${start}-${end}Hz`:`${frame.triggerBandStart??1}-${frame.triggerBandEnd??4}`
 return `${props.automatic?'AUTO':'MANUAL'} ${range} / ${frame.kickWindowName||'Classic'}`
})
function stop(){if(raf)cancelAnimationFrame(raf);raf=0}
function tick(time:number){
 raf=0;if(disposed||!props.active||!open.value)return
 if(time-lastDraw>=48){
  lastDraw=time
  try{
   snapshot.value=props.read?.()||null;failed.value=false
   const ctx=canvas.value?.getContext('2d')
   if(ctx&&canvas.value){if(snapshot.value)drawSonicAudioFrame(ctx,canvas.value,snapshot.value);else ctx.clearRect(0,0,canvas.value.width,canvas.value.height)}
  }catch{snapshot.value=null;failed.value=true;if(canvas.value)canvas.value.width=320;return}
 }
 raf=requestAnimationFrame(tick)
}
function start(){stop();lastDraw=-Infinity;if(props.active&&open.value)raf=requestAnimationFrame(tick)}
watch(()=>[props.active,open.value],()=>{start();if(!props.active||!open.value)snapshot.value=null})
onBeforeUnmount(()=>{disposed=true;stop()})
</script>
<template>
 <div class="sonic-audio-monitor">
  <div class="sonic-audio-monitor-head"><button type="button" class="fx-mini-btn ghost" :class="{active:open}" :aria-expanded="open" @click="open=!open">频谱面板</button><div class="sonic-audio-meter"><span :style="{transform:`scaleX(${clamp(snapshot?.frame.kickEnvelope).toFixed(3)})`}"></span></div><small class="sonic-audio-monitor-label" role="status">{{label}}</small><button v-if="failed" type="button" class="fx-mini-btn" aria-label="重试频谱" @click="start">重试</button></div>
  <div v-show="open" class="sonic-audio-monitor-panel" :class="{open}" :aria-hidden="!open"><canvas ref="canvas" class="sonic-audio-monitor-canvas" width="320" height="108" role="img" aria-label="实时频谱、选定频段和触发阈值"/></div>
 </div>
</template>
