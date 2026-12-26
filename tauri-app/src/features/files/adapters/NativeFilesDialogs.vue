<script setup lang="ts">
import ShareBackupAdvanced from '@/features/sources/ShareBackupAdvanced.vue'
import { asAppError, nativeCall } from '@/platform/native'
import { isCoverDataUri } from '../coverImages'
import { t } from '@/features/files/electron/i18n'
import {Modal as AModal,Input as AInput,InputPassword as AInputPassword,Form as AForm,FormItem as AFormItem,Button as AButton} from '@arco-design/web-vue'
import {computed} from 'vue'
import NativeServerRegistry from './NativeServerRegistry.vue'
import {readPreferences} from '@/features/servers/preferences'
import ServerEndpoints from '@/features/servers/ServerEndpoints.vue'
import type {FilesPorts} from './filesPorts'
const props=defineProps<{ports:FilesPorts}>()
const editingServer=computed(()=>{const account=props.ports.dialogAccount.value,target=props.ports.dialog.value;return account&&target&&['jellyfin','emby','plex'].includes(account.providerId)?{id:account.id,name:target.name,type:account.providerId as 'jellyfin'|'emby'|'plex',baseUrl:account.baseUrl,username:target.username,userAgent:target.userAgent,libraryMode:readPreferences(account.id).libraryMode,createdAt:0,updatedAt:0}:undefined})
const sourceDialog=computed(()=>props.ports.dialog.value),account=computed(()=>props.ports.dialogAccount.value)
async function chooseCover() {
 const target = sourceDialog.value
 if (target?.action !== 'cover' || props.ports.busy.value) return
 props.ports.busy.value = true
 try {
  const image = await nativeCall<string | null>('choose_cover_image')
  if (image && sourceDialog.value === target) {
   if (!isCoverDataUri(image)) throw Error('所选图片格式无效')
   target.name = image
  }
 } catch (cause) { props.ports.error.value = asAppError(cause).message }
 finally { props.ports.busy.value = false }
}
</script>
<template>
 <ServerEndpoints v-if="sourceDialog?.action==='endpoint'&&account" :account="account" @close="ports.dialog.value=undefined"/>
 <a-modal v-else-if="sourceDialog?.action==='editShare'&&editingServer" :visible="true" :footer="false" :closable="false" @cancel="ports.dialog.value=undefined"><NativeServerRegistry v-if="editingServer.userAgent!==undefined" embedded :editing-server="editingServer" @close="ports.dialog.value=undefined" @saved="ports.dialog.value=undefined;ports.refresh()"/></a-modal>
 <a-modal v-else :visible="!!sourceDialog" :title="sourceDialog?.action==='editShare'?'编辑共享':sourceDialog?.action==='renameCollection'?'重命名收藏夹':sourceDialog?.action==='cover'?'选择封面':'添加到收藏夹'" :footer="sourceDialog?.action==='editShare'?false:undefined" :confirm-loading="ports.busy.value" @cancel="ports.dialog.value=undefined" @ok="ports.saveDialog">
  <a-form v-if="sourceDialog?.action==='editShare'" :model="sourceDialog" layout="vertical" @submit-success="ports.saveDialog">
   <a-form-item label="名称"><a-input v-model="sourceDialog.name"/></a-form-item>
   <template v-if="['webdav','smb','nfs','ftp'].includes(account?.providerId||'')"><a-form-item label="地址"><a-input v-model="sourceDialog.url"/></a-form-item><a-form-item v-if="account?.providerId!=='nfs'" label="用户名"><a-input v-model="sourceDialog.username"/></a-form-item><a-form-item v-if="account?.providerId!=='nfs'" label="密码"><a-input-password v-model="sourceDialog.password" placeholder="保留已保存的密码"/></a-form-item><a-form-item label="挂载路径"><a-input v-model="sourceDialog.rootPath"/></a-form-item><ShareBackupAdvanced v-model="sourceDialog.backupAddresses" :disabled="ports.awaitingShareDetails.value" /></template>
   <a-button html-type="submit" type="primary" :loading="ports.busy.value" :disabled="ports.awaitingShareDetails.value">保存</a-button>
  </a-form>
  <div v-else-if="sourceDialog?.action==='cover'" class="source-cover-editor">
   <img v-if="isCoverDataUri(sourceDialog.name)" :src="sourceDialog.name" alt="已选封面"/>
   <a-input v-else v-model="sourceDialog.name" aria-label="封面地址" :disabled="ports.busy.value" @press-enter="ports.saveDialog"/>
   <a-button :disabled="ports.busy.value" @click="chooseCover">选择图片…</a-button>
   <a-button v-if="sourceDialog.name" :disabled="ports.busy.value" @click="sourceDialog.name=''">恢复默认封面</a-button>
  </div>
  <a-input v-else-if="sourceDialog" v-model="sourceDialog.name" @press-enter="ports.saveDialog"/>
  <p v-if="ports.error.value" role="alert">{{ports.error.value}}</p>
 </a-modal>
</template>

<style scoped>
.source-cover-editor { display: grid; gap: 10px; }
.source-cover-editor img { max-width: 100%; max-height: 160px; object-fit: contain; }
</style>
