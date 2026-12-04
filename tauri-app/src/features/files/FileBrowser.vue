<script setup lang="ts">
import {ref,watch} from 'vue'
import {useAgentContextBridge} from '@/features/netdisk-agent/state/useAgentContextBridge'
import CloudDriveWorkspace from './CloudDriveWorkspace.vue'
import UnifiedFilesPage from './electron/UnifiedFilesPage.vue'
import TauriDirectoryController from './TauriDirectoryController.vue'
import type {FileSidebarEntry} from './sidebar'
import type {BrowseRoute} from '@/features/servers/workspace'
import type {FolderCatalog} from './folderFavorites'
const props=defineProps<{manageDrive?:boolean;source?:FileSidebarEntry;toolbarTarget?:string;searchQuery?:string;searchRevision?:number;folderCatalog?:FolderCatalog}>()
const emit=defineEmits<{selectSource:[id:string];menu:[event:MouseEvent];serverRoute:[accountId:string,route:BrowseRoute];title:[value:string];canGoBack:[value:boolean];goBack:[];openFolder:[folder:{sourceId:string;path:string;local:boolean;favoriteId:string}]}>()
const directory=ref<InstanceType<typeof TauriDirectoryController>>()
const agentBridge=useAgentContextBridge()
watch(()=>props.source,source=>{if(!source)agentBridge.publishContext({kind:'files_root',sourceId:null,providerId:null,sourceName:'全部来源',folderId:null,folderName:null,selectedItems:[],updatedAt:new Date().toISOString()})},{immediate:true})
defineExpose({goBack:()=>directory.value?.goBack(),revealTransferLocation:(value:{fileId:string;parentId:string;isDirectory:boolean;name:string;providerId:string})=>directory.value?.revealTransferLocation(value)})
</script>
<template><CloudDriveWorkspace v-if="manageDrive" :source-id="source?.sourceId" :toolbar-target="toolbarTarget" @title="emit('title',$event)" @can-go-back="emit('canGoBack',$event)"/><TauriDirectoryController v-else-if="source" ref="directory" v-bind="props" @select-source="emit('selectSource',$event)" @menu="emit('menu',$event)" @server-route="(id,route)=>emit('serverRoute',id,route)" @title="emit('title',$event)" @can-go-back="emit('canGoBack',$event)" @go-back="emit('goBack')" @open-folder="emit('openFolder',$event)"/><UnifiedFilesPage v-else :toolbar-target="toolbarTarget" @select-source="emit('selectSource',$event)" @open-folder="emit('openFolder',$event)" @server-route="(id,route)=>emit('serverRoute',id,route)"/></template>
