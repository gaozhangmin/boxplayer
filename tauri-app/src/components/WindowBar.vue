<script setup lang="ts">
import { Minus, Square, X } from 'lucide-vue-next'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Button } from '@/components/ui/button'
import { asAppError, isNative } from '@/platform/native'
import { useI18n } from '@/lib/i18n'
import { toast } from 'vue-sonner'
withDefaults(defineProps<{ controls?: boolean; standaloneTitleBar?: boolean }>(), { controls: true })
const { t } = useI18n()
const isMac = /Mac/.test(navigator.platform)
const hasSystemControls = isMac || /Linux/i.test(navigator.platform)
async function action(kind: 'minimize' | 'maximize' | 'close') {
  if (!isNative()) return
  try {
    const win = getCurrentWindow()
    if (kind === 'minimize') await win.minimize()
    if (kind === 'maximize') await win.toggleMaximize()
    if (kind === 'close') await win.close()
  } catch (error) { toast.error(asAppError(error).message) }
}
async function drag(event: MouseEvent) {
  if (event.button !== 0 || (event.target as HTMLElement).closest('button,input,select,a')) return
  if (isNative()) { try { await getCurrentWindow().startDragging() } catch (error) { toast.error(asAppError(error).message) } }
}
</script>
<template>
  <header class="window-bar" :class="{ 'mac-bar': isMac, 'standalone-title-bar': standaloneTitleBar }" @mousedown="drag">
    <div class="window-bar-content"><slot /></div>
    <div v-if="controls && !hasSystemControls && isNative()" class="window-controls">
      <Button variant="ghost" size="icon" :aria-label="t('minimize')" @click="action('minimize')"><Minus :size="standaloneTitleBar ? 20 : 15" /></Button>
      <Button variant="ghost" size="icon" :aria-label="t('maximize')" @click="action('maximize')"><Square :size="standaloneTitleBar ? 19 : 13" /></Button>
      <Button variant="ghost" size="icon" :aria-label="t('close')" @click="action('close')"><X :size="standaloneTitleBar ? 21 : 16" /></Button>
    </div>
  </header>
</template>


<style scoped>
.standalone-title-bar {
  height: 40px;
  padding: 0 0 0 16px;
  background: var(--background);
  border-bottom: 1px solid var(--border);
}
.standalone-title-bar .window-controls > button {
  width: 48px;
  height: 39px;
  border-radius: 0;
}
.standalone-title-bar .window-controls > button:last-child:hover {
  background: #c42b1c;
  color: white;
}
</style>
