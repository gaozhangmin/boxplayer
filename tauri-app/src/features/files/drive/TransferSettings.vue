<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {SwitchRoot,SwitchThumb} from 'reka-ui'
import {Button} from '@/components/ui/button'
import {nativeCall,isNative,asAppError} from '@/platform/native'
import {useSettingsStore} from '@/stores/settings'
import {toast} from 'vue-sonner'
import type {TransferConfig} from './nativeTransfers'
const store=useSettingsStore(),en=computed(()=>store.value.language==='en'),value=ref<TransferConfig>(),busy=ref(false),error=ref('')
const downloadSpeed=ref(0),taskSpeed=ref(0),uploadSpeed=ref(0),uploadTaskSpeed=ref(0)
async function load(){try{value.value=await nativeCall<TransferConfig>('transfer_config');downloadSpeed.value=value.value.downGlobalSpeed/1024;taskSpeed.value=value.value.downTaskSpeed/1024;uploadSpeed.value=value.value.uploadGlobalSpeed/1024;uploadTaskSpeed.value=value.value.uploadTaskSpeed/1024;error.value=''}catch(cause){error.value=asAppError(cause).message}}
onMounted(()=>{if(isNative())void load()})
async function save(){if(!value.value||busy.value)return;busy.value=true;try{value.value=await nativeCall<TransferConfig>('transfer_configure',{config:{...value.value,downGlobalSpeed:Math.round(downloadSpeed.value*1024),downTaskSpeed:Math.round(taskSpeed.value*1024),uploadGlobalSpeed:Math.round(uploadSpeed.value*1024),uploadTaskSpeed:Math.round(uploadTaskSpeed.value*1024)}});toast.success(en.value?'Saved':'已保存');error.value=''}catch(cause){error.value=asAppError(cause).message;if((cause as {code?:string}).code==='REVISION_CONFLICT')await load()}finally{busy.value=false}}
</script>
<template><section class="settings-section"><h2>{{en?'Transfer queue':'传输队列'}}</h2><p v-if="!isNative()" class="settings-feedback">{{en?'Open the native application to change transfer settings.':'请在原生应用中设置传输任务。'}}</p><p v-if="error" role="alert">{{error}} <button type="button" @click="load">{{en?'Retry':'重试'}}</button></p>
 <form v-if="value" @submit.prevent="save"><fieldset :disabled="busy" class="transfer-settings-fields"><div class="settings-card">
 <label class="setting-row"><span>{{en?'Concurrent downloads':'同时下载文件数'}}</span><input v-model.number="value.downFileMax" type="number" min="1" max="32" required aria-label="同时下载文件数"/></label>
 <label class="setting-row"><span>{{en?'Connections per file':'单文件下载线程数'}}</span><input v-model.number="value.downThreadMax" type="number" min="1" max="32" required aria-label="单文件下载线程数"/></label>
 <label class="setting-row"><span>{{en?'Concurrent uploads':'同时上传文件数'}}</span><input v-model.number="value.uploadFileMax" type="number" min="1" max="32" required aria-label="同时上传文件数"/></label>
 </div><h2 class="settings-subheading">{{en?'Speed limits':'传输限速'}}</h2><div class="settings-card"><p class="settings-card-note">{{en?'KiB/s; 0 means unlimited.':'单位 KiB/s，0 表示不限速。'}}</p>
 <label class="setting-row"><span>{{en?'Total download speed':'下载总限速'}}</span><input v-model.number="downloadSpeed" type="number" min="0" max="104857600" required aria-label="下载总限速"/></label>
 <label class="setting-row"><span>{{en?'Download speed per file':'单文件下载限速'}}</span><input v-model.number="taskSpeed" type="number" min="0" max="104857600" required aria-label="单文件下载限速"/></label>
 <label class="setting-row"><span>{{en?'Total upload speed':'上传总限速'}}</span><input v-model.number="uploadSpeed" type="number" min="0" max="104857600" required aria-label="上传总限速"/></label>
 <label class="setting-row"><span>{{en?'Upload speed per file':'单文件上传限速'}}</span><input v-model.number="uploadTaskSpeed" type="number" min="0" max="104857600" required aria-label="单文件上传限速"/></label>
 </div><h2 class="settings-subheading">{{en?'Background transfers':'后台传输'}}</h2><div class="settings-card">
 <label class="setting-row"><span>{{en?'Notify when completed':'完成后通知'}}</span><SwitchRoot v-model="value.notify" class="settings-switch" aria-label="完成后通知"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
 <label class="setting-row"><span>{{en?'Prevent sleep during transfers':'传输时阻止休眠'}}</span><SwitchRoot v-model="value.preventSleep" class="settings-switch" aria-label="传输时阻止休眠"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
 <label class="setting-row"><span>{{en?'Shut down after completion':'完成后自动关机'}}</span><SwitchRoot v-model="value.shutdownWhenFinished" class="settings-switch" aria-label="完成后自动关机"><SwitchThumb class="settings-switch-thumb"/></SwitchRoot></label>
 <p class="settings-card-note">{{en?'Automatic shutdown starts a cancellable 60-second countdown after all queued transfers succeed.':'所有排队任务成功后，自动关机将显示 60 秒倒计时，可随时取消。'}}</p>
 <div class="setting-row"><span></span><Button type="submit">{{en?'Save':'保存'}}</Button></div>
 </div></fieldset></form>
</section></template>
<style scoped>.transfer-settings-fields{border:0;padding:0;margin:0;min-width:0}.setting-row input{width:100px;text-align:right;border:1px solid var(--border);border-radius:6px;padding:6px;background:var(--background);color:var(--foreground)}[role=alert]{color:var(--destructive);font-size:13px}</style>
