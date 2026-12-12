<script setup lang="ts">
import {nextTick,onBeforeUnmount,ref,watch} from 'vue'
import { X } from 'lucide-vue-next'
import {t} from '../../i18n'
const props=defineProps<{visible:boolean;trackTitle:string;trackKey?:string;initialText?:string;busy?:boolean;loading?:boolean;readFailed?:boolean;error?:string}>()
const emit=defineEmits<{close:[];save:[text:string];delete:[];retry:[]}>()
const text=ref(''),panel=ref<HTMLElement|null>(null),input=ref<HTMLTextAreaElement|null>(null)
let opener:HTMLElement|null=null
watch(()=>[props.visible,props.trackKey,props.initialText] as const,async([visible])=>{
 if(!visible)return
 if(!opener)opener=document.activeElement as HTMLElement
 text.value=props.initialText||''
 await nextTick();if(!props.loading)input.value?.focus()
},{immediate:true})
watch(()=>props.loading,async loading=>{if(!loading&&props.visible){await nextTick();input.value?.focus()}})
watch(()=>props.visible,visible=>{if(!visible){if(opener?.isConnected)opener.focus();opener=null}})
onBeforeUnmount(()=>{if(opener?.isConnected)opener.focus()})
function close(){if(!props.busy)emit('close')}
function keydown(event:KeyboardEvent){
 if(event.key==='Escape'){event.preventDefault();close();return}
 if(event.key!=='Tab')return
 const targets=Array.from(panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled),textarea:not(:disabled)')??[])
 if(!targets.length)return
 const index=targets.indexOf(document.activeElement as HTMLElement)
 event.preventDefault();targets[(index+(event.shiftKey?-1:1)+targets.length)%targets.length]?.focus()
}
function onSave(){if(text.value.trim()&&!props.busy&&!props.loading&&!props.readFailed)emit('save',text.value)}
</script>

<template>
  <div v-if="visible" class="lyric-mask" @click.self="close" @keydown.stop="keydown">
    <div ref="panel" class="lyric-modal" role="dialog" aria-modal="true" :aria-label="t('music.customLyric')" :aria-busy="!!busy || !!loading">
      <div class="lyric-head">
        <div>
          <div class="lyric-title">{{t('music.customLyric')}}</div>
          <div class="lyric-sub">{{ trackTitle || '当前歌曲' }}</div>
        </div>
        <button class="lyric-close" :disabled="busy" :aria-label="t('common.close')" @click="close"><X :size="16" :stroke-width="1.75" /></button>
      </div>
      <textarea
        ref="input" v-model="text" class="lyric-input" spellcheck="false" :disabled="busy || loading || readFailed" :aria-label="t('music.customLyric')"
        placeholder="[00:12.00] 第一行歌词&#10;[00:16.50] 第二行歌词&#10;&#10;没有时间轴也可以，每一行会按歌曲时长自动铺开"
      />
      <div class="lyric-hint">支持 LRC 时间轴，也支持纯文本（自动铺开）</div>
      <div v-if="error" class="lyric-error" role="status">{{error}}<button v-if="readFailed" :disabled="busy || loading" @click="emit('retry')">{{t('music.lyricEditorReload')}}</button></div>
      <div class="lyric-actions">
        <button class="lyric-delete" :disabled="busy || loading || readFailed || !initialText" @click="emit('delete')">删除</button>
        <div class="lyric-spacer" />
        <button class="lyric-cancel" :disabled="busy" @click="close">关闭</button>
        <button class="lyric-save" :disabled="busy || loading || readFailed || !text.trim()" @click="onSave">保存使用</button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="less">
.lyric-mask {
  position: fixed; inset: 0; z-index: 1000;
  background: rgba(0,0,0,.62); backdrop-filter: blur(8px);
  display: flex; align-items: center; justify-content: center;
}
.lyric-modal {
  width: min(560px, calc(100vw - 32px));
  border-radius: var(--bp-radius-xl, 18px); border: 1px solid var(--bp-border-subtle, rgba(255,255,255,.14));
  background: var(--bp-surface-overlay, #181a20);
  box-shadow: var(--bp-shadow-overlay, 0 28px 80px rgba(0,0,0,.5));
  padding: 24px; color: var(--bp-text-primary, #eee); box-sizing:border-box; max-height:calc(100% - 32px); overflow:auto;
}
.lyric-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
.lyric-title { font-size: 16px; font-weight: 600; }
.lyric-sub { font-size: 12px; color: var(--bp-text-secondary, rgba(255,255,255,.55)); margin-top: 4px; }
.lyric-close {
  width: 32px; height: 32px; border-radius: var(--bp-radius-sm, 8px); border: 1px solid var(--bp-border-subtle, rgba(255,255,255,.1));
  background: var(--bp-surface-subtle, rgba(255,255,255,.04)); color: var(--bp-text-secondary, rgba(255,255,255,.65)); cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
}
.lyric-close:hover { background: var(--bp-surface-elevated, rgba(255,255,255,.1)); color: var(--bp-text-primary, #fff); }
.lyric-input {
  box-sizing:border-box; width: 100%; height: min(260px,42vh); padding: 12px; border-radius: var(--bp-radius-md, 12px);
  border: 1px solid var(--bp-border-subtle, rgba(255,255,255,.12)); background: var(--bp-surface-base, rgba(10,11,15,.8));
  color: var(--bp-text-primary, rgba(255,255,255,.9)); font-family: var(--bp-font-mono, monospace); font-size: 12px;
  line-height: 1.6; resize: vertical; outline: none;
}
.lyric-input:focus { border-color: var(--bp-border-focus, #f3903f); }
.lyric-input::placeholder { color: var(--bp-text-muted, rgba(255,255,255,.35)); }
.lyric-hint { font-size: 11px; color: var(--bp-text-muted, rgba(255,255,255,.45)); margin-top: 6px; }
.lyric-actions { display: flex; gap: 8px; margin-top: 12px; align-items: center; }
.lyric-spacer { flex: 1; }
.lyric-delete, .lyric-cancel, .lyric-save {
  height: 34px; padding: 0 14px; border-radius: var(--bp-radius-md, 10px); font-family: inherit; font-size: 13px; cursor: pointer;
}
.lyric-delete { border: 1px solid color-mix(in srgb, var(--bp-status-danger, #ef4444) 32%, transparent); background: color-mix(in srgb, var(--bp-status-danger, #ef4444) 10%, transparent); color: var(--bp-status-danger, #ef4444); }
.lyric-delete:hover { background: color-mix(in srgb, var(--bp-status-danger, #ef4444) 18%, transparent); }
.lyric-cancel { border: 1px solid var(--bp-border-subtle, rgba(255,255,255,.1)); background: var(--bp-surface-subtle, rgba(255,255,255,.04)); color: var(--bp-text-secondary, rgba(255,255,255,.7)); }
.lyric-cancel:hover { background: var(--bp-surface-elevated, rgba(255,255,255,.08)); color: var(--bp-text-primary, #fff); }
.lyric-save { border: 1px solid var(--bp-brand-primary, #f3903f); background: var(--bp-brand-primary, #f3903f); color: var(--bp-brand-on-primary, #1a0d02); font-weight: 600; }
.lyric-save:hover { background: var(--bp-brand-primary-hover, #e07c2b); border-color: var(--bp-brand-primary-hover, #e07c2b); }
.lyric-error{margin-top:10px;color:var(--bp-status-danger, #f87171);font-size:12px;line-height:1.6}.lyric-error button{margin-left:8px;background:none;border:1px solid var(--bp-border-strong, #ffffff30);border-radius:6px;color:inherit;cursor:pointer}button:disabled{opacity:.45;cursor:default}button:focus-visible{outline:2px solid var(--bp-border-focus, #f3903f);outline-offset:3px}
</style>
