<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {t} from '@/features/media/electron/i18n'
const props=defineProps<{title:string;disabled?:boolean;status?:string;analyzing?:boolean;failed?:boolean;activeMode?:'mr'|'dj'|null}>()
const emit=defineEmits<{close:[];cancel:[];start:[mode:'mr'|'dj']}>()
const mode=ref<'mr'|'dj'>('mr')
watch(()=>props.activeMode,value=>{if(value)mode.value=value},{immediate:true})
const panel=ref<HTMLElement|null>(null)
let opener:HTMLElement|null=null
onMounted(()=>{opener=document.activeElement as HTMLElement;panel.value?.querySelector<HTMLButtonElement>('button')?.focus()})
onBeforeUnmount(()=>{if(opener?.isConnected)opener.focus()})
function keydown(event:KeyboardEvent){
 if(event.key==='Escape'){event.preventDefault();dismiss()}
 if(event.key!=='Tab')return
 const buttons=Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[])
 const index=buttons.indexOf(document.activeElement as HTMLButtonElement)
 if(!buttons.length)return
 event.preventDefault();buttons[(index+(event.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus()
}
function dismiss(){if(props.analyzing)emit('cancel');else emit('close')}
</script>
<template>
 <div class="beat-modal-mask" @click.self="dismiss" @keydown.stop="keydown">
  <section ref="panel" class="local-beat-modal" role="dialog" aria-modal="true" :aria-busy="!!analyzing" :aria-label="t('music.localBeatTitle')">
   <h2>{{t('music.localBeatTitle')}}</h2>
   <div class="local-beat-track"><div class="local-beat-track-title">{{title}}</div><div class="local-beat-track-sub">{{t('music.localBeatChoose')}}</div></div>
   <div class="local-beat-tabs" role="group" :aria-label="t('music.localBeatChoose')">
    <button v-for="item in (['mr','dj'] as const)" :key="item" class="local-beat-tab" :class="{active:mode===item}" :disabled="analyzing" :aria-pressed="mode===item" @click="mode=item"><b>{{t(item==='mr'?'music.mrAnalysis':'music.djAnalysis')}}</b><span>{{t(item==='mr'?'music.mrAnalysisHint':'music.djAnalysisHint')}}</span></button>
   </div>
   <div class="local-beat-desc">{{t(mode==='mr'?'music.bpBeatDesc':'music.djBeatDesc')}}</div>
   <div class="local-beat-status" :class="{failed}" role="status"><span v-if="analyzing" class="analysis-spinner" aria-hidden="true"></span>{{status}}</div>
   <div class="btn-row"><button v-if="analyzing" class="modal-btn" @click="emit('cancel')">{{t('music.beatCancel')}}</button><button v-else class="modal-btn" @click="emit('close')">{{t('music.beatLater')}}</button><button class="modal-btn primary" :disabled="disabled || analyzing" @click="emit('start',mode)">{{t('music.beatStart')}}</button></div>
  </section>
 </div>
</template>
<style scoped>
.beat-modal-mask{position:absolute;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:#0009;backdrop-filter:blur(3px);padding:18px;box-sizing:border-box}
.local-beat-modal{box-sizing:border-box;width:min(460px,100%);max-height:100%;overflow:auto;padding:28px;text-align:left;color:#eee;border:1px solid #ffffff26;border-radius:22px;background:radial-gradient(ellipse at 10% 0%,#653a3345,transparent 65%),linear-gradient(135deg,#1b171be8,#070809f5);box-shadow:inset 0 1px 2px #ffffff20,0 24px 80px #0008;backdrop-filter:blur(24px)}
.local-beat-modal h2{text-align:center;margin:0 0 14px;font-size:18px;font-weight:600}
.local-beat-track{padding:11px 12px;margin-bottom:14px;border-radius:12px;border:1px solid #ffffff20;background:#ffffff09;box-shadow:inset 0 1px 3px #ffffff17}
.local-beat-track-title{font-size:13px;color:#ffffffeb;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.local-beat-track-sub{margin-top:3px;font-size:10.5px;color:#ffffff6b}
.local-beat-tabs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}
.local-beat-tab{min-height:44px;border-radius:12px;border:1px solid #ffffff17;background:#0005;color:#ffffffad;font-family:inherit;cursor:pointer;transition:background .2s,border-color .2s,color .2s,transform .2s}
.local-beat-tab:hover{transform:translateY(-1px);background:#ffffff12;color:#fff}
.local-beat-tab.active{border-color:#ffffff59;background:linear-gradient(#ffffff24,#ffffff0d);color:#eee;box-shadow:inset 0 0 8px #ffffff24}
.local-beat-tab b{display:block;font-size:12.5px;letter-spacing:.3px}
.local-beat-tab span{display:block;margin-top:3px;font-size:10.5px;color:#ffffff6b}
.local-beat-desc{min-height:44px;margin-bottom:10px;font-size:12px;line-height:1.55;color:#ffffff8c}
.local-beat-status{min-height:18px;font-size:11.5px;color:#7ee2a8d6;letter-spacing:.25px}
.local-beat-status.failed{color:#ffb6a6}.analysis-spinner{display:inline-block;width:10px;height:10px;margin-right:7px;vertical-align:middle;border:1.5px solid #ffffff38;border-top-color:currentColor;border-radius:50%;animation:analysis-spin .9s linear infinite}.local-beat-tab:disabled{opacity:.6;cursor:default;transform:none}@keyframes analysis-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.analysis-spinner{animation:none}}
.btn-row{display:flex;justify-content:center;gap:10px;margin-top:18px}
.modal-btn{padding:8px 20px;font-size:12.5px;border-radius:8px;border:1px solid #ffffff26;background:#0005;color:#fff;cursor:pointer;letter-spacing:.5px;font-family:inherit}
.modal-btn.primary{color:#f4d28a}.modal-btn:hover{background:#ffffff12;border-color:#ffffff4d}.modal-btn:disabled{opacity:.45;cursor:not-allowed}button:focus-visible{outline:2px solid #b7d7e9;outline-offset:3px}
</style>
