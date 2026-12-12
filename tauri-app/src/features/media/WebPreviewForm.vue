<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref} from 'vue'
import {nativeCall,asAppError} from '@/platform/native'
const emit=defineEmits<{close:[]}>()
const dialog=ref<HTMLDialogElement>(),url=ref(''),ua=ref(''),referer=ref(''),error=ref(''),busy=ref(false)
let disposed=false
onMounted(()=>dialog.value?.showModal())
onBeforeUnmount(()=>{disposed=true;if(dialog.value?.open)dialog.value.close()})
async function open(){
  if(busy.value||!url.value.trim())return
  busy.value=true;error.value=''
  try {await nativeCall('web_preview_open',{url:url.value.trim(),userAgent:ua.value,referer:referer.value});if(!disposed)emit('close')}
  catch(e){if(!disposed)error.value=asAppError(e).message}
  finally{if(!disposed)busy.value=false}
}
</script>
<template>
  <dialog ref="dialog" class="web-preview-dialog" aria-labelledby="web-preview-heading" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <form class="web-preview-form" @submit.prevent="open">
      <header><h2 id="web-preview-heading">网页预览</h2><button type="button" @click="emit('close')">关闭</button></header>
      <label>网址<input v-model="url" type="url" inputmode="url" placeholder="https://…" required autofocus /></label>
      <details><summary>高级选项</summary>
        <label>User-Agent<input v-model="ua" placeholder="跟随系统" /></label>
        <label>Referer<input v-model="referer" placeholder="可选" /></label>
      </details>
      <p v-if="error" role="alert">{{error}}</p>
      <button type="submit" :disabled="busy||!url.trim()">{{busy?'正在打开…':'打开预览窗口'}}</button>
    </form>
  </dialog>
</template>
<style scoped>
.web-preview-dialog{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:12px;border:0;box-sizing:border-box;background:transparent;color:var(--foreground)}
.web-preview-dialog[open]{display:grid;place-items:center}.web-preview-dialog::backdrop{background:rgb(0 0 0 / 38%)}
.web-preview-form{box-sizing:border-box;width:min(420px,100%);max-height:100%;overflow:auto;background:var(--background);padding:20px;border:1px solid var(--border);border-radius:12px;box-shadow:0 12px 40px #0003}
.web-preview-form header{display:flex;justify-content:space-between;align-items:center;gap:12px}.web-preview-form h2{font-size:18px;margin:0}
.web-preview-form label{display:grid;gap:6px;margin:14px 0}.web-preview-form input{min-width:0;border:1px solid var(--border);padding:8px;border-radius:7px;background:var(--background);color:inherit;font:inherit}
.web-preview-form details{margin:14px 0}.web-preview-form summary{cursor:pointer}.web-preview-form button{padding:7px 13px;border-radius:7px;background:var(--secondary);color:inherit;cursor:pointer;font:inherit}.web-preview-form button:disabled{opacity:.55;cursor:default}
</style>
