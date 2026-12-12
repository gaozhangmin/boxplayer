<script setup lang="ts">
import TransferQueueState from './TransferQueueState.vue'
import {transferReadState,useVisibleTransferReads} from './transferReadState'
import {t} from '@/features/files/electron/i18n'
import {useNativeTransfers} from './nativeTransfers'
import {onMounted,onUnmounted,reactive,ref,markRaw} from 'vue'
import {createPinia} from 'pinia'
import OriginalDowned from './electron/down/DownDowned.vue'
import useDownedStore from './electron/down/DownedStore'
import {createTaskKeyboard,createTaskMouse} from './taskPorts'
import {provideDownedTaskPane,createDownedDAL,type DownedTaskController,type DownedTaskPane} from './downedTaskPorts'
import {bindCompletedDownloadActions} from './completedDownloadActions'
import {onHideRightMenu} from './electron/utils/keyboardhelper'
const props=withDefaults(defineProps<{active?:boolean;controller?:DownedTaskController;accounts?:DownedTaskPane['accounts']}>(),{active:true})
const native=useNativeTransfers(),selectedController=props.controller??native?.downed
const controller=selectedController?markRaw(selectedController):undefined
const root=ref<HTMLElement>(),store=useDownedStore(createPinia()),keyboard=createTaskKeyboard(),mouse=createTaskMouse()
let disposed=false,observer:ResizeObserver|undefined
const feedback=transferReadState()
const pane=reactive({feedback,store,height:240,controller,accounts:props.accounts??native?.accounts??[],keyboard,mouse,check(){if(disposed)throw Error('下载记录页面已关闭');if((props.controller??native?.downed)!==pane.controller)throw Error('任务数据来源已变化')}})
provideDownedTaskPane(pane)
const dal=createDownedDAL(pane),unbind=bindCompletedDownloadActions(store,dal)
const retry=useVisibleTransferReads(()=>props.active,!!native,feedback,(fresh:boolean)=>dal.read(fresh),dal.invalidate)
function keydown(event:KeyboardEvent){
 if(!feedback.hasRead||feedback.problem)return
 const target=event.target instanceof Element?event.target:null
 if(target?.closest('input,textarea,select,[contenteditable="true"]'))return
 if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&target?.closest('button,a[href],[role="menuitem"],[role="option"]')&&['Enter',' ','ArrowUp','ArrowDown'].includes(event.key))return
 if(event.ctrlKey||event.metaKey||['ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Enter','F5','Backspace',' '].includes(event.key)){
  event.preventDefault();event.stopPropagation();keyboard.KeyDownEvent={Code:event.code,Key:event.key,Ctrl:event.ctrlKey||event.metaKey,Shift:event.shiftKey,Alt:event.altKey,Repeat:event.repeat,IsInput:false,IsEnmpty:false}
 }
}
function pointerdown(event:MouseEvent){mouse.MouseEvent={isTrusted:event.isTrusted,Ctrl:event.ctrlKey||event.metaKey,Shift:event.shiftKey,Alt:event.altKey,button:event.button,buttons:event.buttons,srcElement:event.target}}
onMounted(()=>{observer=new ResizeObserver(()=>{const list=root.value?.querySelector('.toppanlist');if(root.value&&list)pane.height=Math.max(120,root.value.getBoundingClientRect().bottom-list.getBoundingClientRect().top)});if(root.value)observer.observe(root.value)})
onUnmounted(()=>{disposed=true;unbind();observer?.disconnect();onHideRightMenu();store.$dispose()})
</script>
<template><section ref="root" class="source-drive-manager upload-task-pane" tabindex="0" :aria-label="t('transfer.downloaded')" @keydown.capture="keydown" @pointerdown="pointerdown" @click="onHideRightMenu" @contextmenu.prevent><TransferQueueState :state="feedback" :title="t('transfer.downloaded')" :retry="retry"><OriginalDowned/></TransferQueueState></section></template>
<style scoped>
.upload-task-pane{display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;overflow:hidden;outline:none;padding:0 12px 12px}
.upload-task-pane :deep(.toppanlist){flex:1;min-height:0}
</style>
