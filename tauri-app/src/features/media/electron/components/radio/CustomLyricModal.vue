<script setup lang="ts">
import {nextTick,onBeforeUnmount,ref,watch} from 'vue'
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
        <button class="lyric-close" :disabled="busy" :aria-label="t('common.close')" @click="close">×</button>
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
  border-radius: 18px; border: 1px solid rgba(0,245,212,.14);
  background: radial-gradient(ellipse at 10% 0%,#653a3345,transparent 65%),linear-gradient(135deg,#1b171bf5,#070809fa);
  box-shadow: 0 28px 80px rgba(0,0,0,.5), inset 0 1px 0 rgba(255,255,255,.06);
  padding: 24px; color: #eee; box-sizing:border-box; max-height:calc(100% - 32px); overflow:auto;
}
.lyric-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
.lyric-title { font-size: 14px; font-weight: 700; }
.lyric-sub { font-size: 11px; color: rgba(255,255,255,.4); margin-top: 4px; }
.lyric-close {
  width: 28px; height: 28px; border-radius: 8px; border: 1px solid rgba(255,255,255,.1);
  background: rgba(255,255,255,.04); color: rgba(255,255,255,.6); cursor: pointer; font-size: 16px;
}
.lyric-close:hover { background: rgba(255,255,255,.1); color: #fff; }
.lyric-input {
  box-sizing:border-box; width: 100%; height: min(260px,42vh); padding: 12px; border-radius: 12px;
  border: 1px solid rgba(255,255,255,.08); background: rgba(10,11,15,.8);
  color: rgba(255,255,255,.85); font-family: 'JetBrains Mono', monospace; font-size: 12px;
  line-height: 1.6; resize: vertical; outline: none;
}
.lyric-input:focus { border-color: rgba(0,245,212,.3); }
.lyric-input::placeholder { color: rgba(255,255,255,.25); }
.lyric-hint { font-size: 10.5px; color: rgba(255,255,255,.32); margin-top: 6px; }
.lyric-actions { display: flex; gap: 8px; margin-top: 12px; align-items: center; }
.lyric-spacer { flex: 1; }
.lyric-delete, .lyric-cancel, .lyric-save {
  height: 34px; padding: 0 14px; border-radius: 10px; font-family: inherit; font-size: 12px; cursor: pointer;
}
.lyric-delete { border: 1px solid rgba(255,86,100,.24); background: rgba(255,86,100,.08); color: rgba(255,122,144,.8); }
.lyric-delete:hover { background: rgba(255,86,100,.16); color: #ff7a90; }
.lyric-cancel { border: 1px solid rgba(255,255,255,.1); background: rgba(255,255,255,.04); color: rgba(255,255,255,.6); }
.lyric-cancel:hover { background: rgba(255,255,255,.08); color: #fff; }
.lyric-save { border: 1px solid rgba(0,245,212,.32); background: rgba(0,245,212,.1); color: #fff; font-weight: 700; }
.lyric-save:hover { background: rgba(0,245,212,.16); border-color: rgba(0,245,212,.5); }
.lyric-error{margin-top:10px;color:#ffb6a6;font-size:12px;line-height:1.6}.lyric-error button{margin-left:8px;background:none;border:1px solid #ffffff30;border-radius:6px;color:#eee;cursor:pointer}button:disabled{opacity:.45;cursor:default}button:focus-visible{outline:2px solid #b7d7e9;outline-offset:3px}
</style>
