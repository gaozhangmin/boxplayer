<script setup lang="ts">
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import AliFile from '../aliapi/file'
import { KeyboardState, useAppStore, useKeyboardStore } from '../store'
import message from '../utils/message'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { BpIcon } from '@/components/bp'
import { TestAlt, TestKey } from '../utils/keyboardhelper'
import { useI18n } from '@/lib/i18n'

const keyboardStore = useKeyboardStore()
keyboardStore.$subscribe((_m: any, state: KeyboardState) => {
  if (TestAlt('f4', state.KeyDownEvent, handleHideClick)) return
  if (TestAlt('m', state.KeyDownEvent, handleMinClick)) return
  if (TestAlt('enter', state.KeyDownEvent, handleMaxClick)) return
  if (TestKey('f11', state.KeyDownEvent, handleMaxClick)) return
})

const onKeyDown = (event: KeyboardEvent) => {
  const ele = (event.srcElement || event.target) as any
  const nodeName = ele && ele.nodeName
  if (document.body.getElementsByClassName('arco-modal-container').length) return
  if (event.key == 'Control' || event.key == 'Shift' || event.key == 'Alt' || event.key == 'Meta') return
  const isInput = nodeName == 'INPUT' || nodeName == 'TEXTAREA' || false
  if (!isInput) {
    keyboardStore.KeyDown(event)
  }
}

const appStore = useAppStore()
const { t } = useI18n()
const codeBlock = ref()
const lang = ref('language-' + (appStore.pageCode?.code_ext || ''))
const codeString = ref('')
const format = ref(false)
const loading = ref(true)
const errorText = ref('')
const previewExt = computed(() => appStore.pageCode?.code_ext?.trim().toUpperCase() || '')

onMounted(() => {
  window.addEventListener('keydown', onKeyDown, true)
  const name = appStore.pageCode?.file_name || '文档在线预览'
  document.title = name

  loadCode()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown, true)
})

const handleHideClick = (_e: any) => {
  if (window.WebToWindow) window.WebToWindow({ cmd: 'close' })
}
const handleMinClick = (_e: any) => {
  if (window.WebToWindow) window.WebToWindow({ cmd: 'minsize' })
}
const handleMaxClick = (_e: any) => {
  if (window.WebToWindow) window.WebToWindow({ cmd: 'maxsize' })
}

const loadCode = async () => {
  const pageCode = appStore.pageCode
  if (!pageCode) {
    loading.value = false
    errorText.value = '预览信息不可用'
    return
  }
  loading.value = true
  errorText.value = ''
  try {
    const raw = await AliFile.ApiFileDownText(pageCode.user_id, pageCode.drive_id, pageCode.file_id, pageCode.file_size, 512 * 1024, pageCode.encType, pageCode.password)
    const data = typeof raw === 'string' ? raw : String(raw ?? '')
    if (pageCode.file_size > 512 * 1024) {
      message.info('文件较大，只显示了前 512KB 的内容')
    }
    let fext = pageCode.code_ext || 'plain'
    const fsub = data.substring(0, Math.min(200, data.length))
    if (fext == 'plain' && fsub.includes('<?xml')) {
      fext = 'xml'
      lang.value = 'language-xml'
    }
    if (fext == 'plain' && fsub.indexOf('{') >= 0 && fsub.indexOf(':') > 0 && fsub.indexOf('}') > 0 && fsub.indexOf('"') > 0) {
      fext = 'json'
      lang.value = 'language-json'
    }

    const nofromate = pageCode.file_size > 512 * 1024 || fext == 'plain'
    codeString.value = data
    format.value = nofromate

    if (nofromate) return
    setTimeout(() => {
      try {
        if (codeBlock.value && window.Prism?.highlightAllUnder) window.Prism.highlightAllUnder(codeBlock.value)
      } catch {
      }
    }, 100)
  } catch (err: any) {
    errorText.value = err?.message || '文本文件读取失败，请重试。'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="code-preview-page">
    <header class="preview-subbar">
      <BpIcon name="Code2" :size="17" v-if="format" />
      <BpIcon name="iconfile-txt" :size="18" v-else />
      <span class="preview-subbar-title" :title="appStore.pageCode?.file_name || '文档在线预览'">{{ appStore.pageCode?.file_name || '文档在线预览' }}</span>
      <span v-if="previewExt" class="preview-subbar-badge">{{ previewExt }}</span>
    </header>
    <div id="doc-preview" class="doc-preview">
      <ContentLoading v-if="loading" class="preview-loading" :size="32" />
      <div v-else-if="errorText" class="document-recovery"><p role="alert">{{ errorText }}</p><button type="button" @click="loadCode">{{ t('retry') }}</button></div>
      <div v-else-if="!codeString" class="preview-empty">暂无可预览文本内容</div>
      <div v-else ref="codeBlock" class="fullwidthcode">
        <pre v-if="format" :class="'line-numbers ' + lang + ' format'"><code>{{ codeString }}</code></pre>
        <p v-else class="noformat">{{ codeString }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.code-preview-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bp-surface-canvas);
  color: var(--bp-text-primary);
}

.preview-subbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  min-height: 40px;
  padding: 6px 18px;
  border-bottom: 1px solid var(--bp-border-subtle);
  background: var(--bp-surface-elevated);
  color: var(--bp-text-primary);
}

.preview-subbar svg {
  flex: none;
  color: var(--bp-brand-primary);
}

.preview-subbar-title {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}

.preview-subbar-badge {
  flex: none;
  padding: 1px 7px;
  border-radius: var(--bp-radius-xs);
  border: 1px solid var(--bp-border-subtle);
  background: var(--bp-surface-subtle);
  color: var(--bp-text-secondary);
  font-size: 11px;
  font-weight: 600;
}

.doc-preview {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px;
}

.preview-loading {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
}

.preview-empty,
.document-recovery {
  margin: 100px auto 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
  color: var(--bp-text-secondary);
  overflow-wrap: anywhere;
}

.document-recovery p {
  margin: 0;
  color: var(--bp-text-primary);
}

.document-recovery button {
  padding: 6px 15px;
  background: var(--bp-surface-subtle);
  color: var(--bp-text-primary);
  border: 1px solid var(--bp-border-strong);
  border-radius: var(--bp-radius-sm);
  font: inherit;
  cursor: pointer;
}
</style>

<style>
.fullwidthcode {
  min-height: 100%;
}

.fullwidthcode .format {
  margin: 0;
  padding: 16px 20px;
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
  font-size: 13.5px;
  line-height: 1.65;
  font-family: var(--bp-font-mono, monospace);
  color: var(--bp-text-primary);
  background-color: var(--bp-surface-elevated);
  user-select: text;
  -webkit-user-drag: auto;
  width: 100%;
  box-sizing: border-box;
  white-space: pre-wrap;
  word-break: break-word;
}

.fullwidthcode .noformat {
  margin: 0;
  padding: 16px 20px;
  border: 1px solid var(--bp-border-subtle);
  border-radius: var(--bp-radius-md);
  font-size: 13.5px;
  line-height: 1.65;
  font-family: var(--bp-font-mono, monospace);
  color: var(--bp-text-primary);
  background-color: var(--bp-surface-elevated);
  user-select: text;
  -webkit-user-drag: auto;
  width: 100%;
  box-sizing: border-box;
  white-space: pre-wrap;
  word-wrap: break-word;
  word-break: break-word;
  display: block;
}

.fullwidthcode pre:focus {
  outline: none;
}

.fullwidthcode pre * {
  user-select: text;
  -webkit-user-drag: auto;
}
</style>
