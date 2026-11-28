<script setup lang="ts">
import {onMounted} from 'vue'
import OriginalSourceModal from '../electron/AddFileSourceModal.vue'
import {isNative,openWindow,asAppError} from '@/platform/native'
import {toast} from 'vue-sonner'
import type {SavedSource} from './types'
const props=defineProps<{visible:boolean;deviceName:string;sources:SavedSource[]}>()
const emit=defineEmits<{close:[];connected:[];'toggle-root':[id:string]}>()
const native=isNative()
onMounted(async()=>{if(!native)return;try{await openWindow('sources','shares')}catch(error){toast.error(asAppError(error).message)}finally{emit('close')}})
</script>
<template><OriginalSourceModal v-if="!native" v-bind="props" @close="emit('close')" @connected="emit('connected')" @toggle-root="emit('toggle-root',$event)"/></template>
