<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpRight, Cloud, Film, RefreshCw, X } from 'lucide-vue-next'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/lib/i18n'
import { asAppError, nativeCall } from '@/platform/native'

const emit = defineEmits<{ close: []; account: [] }>()
const { language } = useI18n()
const opening = ref(false)
const error = ref('')
const copy = computed(() => language.value === 'en' ? {
  title: 'Upgrade to BoxPlayer Pro',
  description: 'Choose how long you want access to BoxPlayer Pro.',
  account: 'Manage account',
  plans: [['Monthly', 'Billed monthly'], ['Annual', 'Billed annually'], ['Lifetime', 'One-time purchase']],
  benefits: ['HD playback', 'Cloud drives and media servers', 'Account-based access across devices'],
  website: 'See pricing on the website',
  note: 'Current prices and purchase terms are shown on the BoxPlayer website.',
} : {
  title: '升级到 BoxPlayer Pro',
  description: '按需要选择 BoxPlayer Pro 的使用期限。',
  account: '管理账号',
  plans: [['月度', '按月订阅'], ['年度', '按年订阅'], ['终身', '一次性购买']],
  benefits: ['高清播放', '网盘和媒体服务器', '同一账号跨设备使用'],
  website: '前往官网查看价格',
  note: '最新价格和购买条款以 BoxPlayer 官网为准。',
})
const benefitIcons = [Film, Cloud, RefreshCw]

async function openPricing() {
  opening.value = true
  error.value = ''
  try {
    await nativeCall('open_website', { target: 'pro' })
  } catch (cause) {
    error.value = asAppError(cause).message
  } finally {
    opening.value = false
  }
}
</script>

<template>
  <DialogRoot :open="true" @update:open="open => { if (!open) emit('close') }">
    <DialogPortal>
      <DialogOverlay class="pro-overlay" />
      <DialogContent class="pro-dialog">
        <header class="pro-header">
          <DialogClose as-child><Button variant="ghost" size="icon" :aria-label="language === 'en' ? 'Close' : '关闭'"><X :size="20" /></Button></DialogClose>
          <Button variant="ghost" @click="emit('account')">{{ copy.account }}</Button>
        </header>
        <div class="pro-body">
          <DialogTitle class="pro-title">{{ copy.title }}</DialogTitle>
          <DialogDescription class="pro-description">{{ copy.description }}</DialogDescription>
          <ul class="pro-plans">
            <li v-for="[title, detail] in copy.plans" :key="title"><strong>{{ title }}</strong><span>{{ detail }}</span></li>
          </ul>
          <ul class="pro-benefits">
            <li v-for="(benefit, index) in copy.benefits" :key="benefit"><component :is="benefitIcons[index]" :size="21" aria-hidden="true" />{{ benefit }}</li>
          </ul>
          <footer class="pro-checkout">
            <Button :disabled="opening" @click="openPricing">{{ copy.website }}<ArrowUpRight :size="16" aria-hidden="true" /></Button>
            <p>{{ copy.note }}</p>
            <p v-if="error" role="alert">{{ error }}</p>
          </footer>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.pro-overlay { position: fixed; inset: 0; z-index: 110; background: #10181965; }
.pro-dialog { position: fixed; z-index: 111; top: 50%; left: 50%; transform: translate(-50%, -50%); width: min(720px, calc(100vw - 28px)); max-height: calc(100dvh - 28px); overflow: auto; border: 1px solid var(--control-border); border-radius: 22px; background: var(--background); color: var(--foreground); box-shadow: 0 24px 72px #0004; }
.pro-header { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; }
.pro-body { padding: 0 clamp(18px, 5vw, 38px) 28px; }
.pro-title { margin: 0; font-size: clamp(22px, 4vw, 30px); font-weight: 700; }
.pro-description, .pro-checkout p { color: var(--muted-text); font-size: 13px; }
.pro-description { margin: 6px 0 20px; }
.pro-plans, .pro-benefits { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; list-style: none; padding: 0; }
.pro-plans li { display: grid; align-content: center; gap: 6px; min-height: 96px; padding: 14px; border-radius: 14px; background: var(--muted); border: 1px solid var(--control-border); }
.pro-plans strong { font-size: 19px; }
.pro-plans span { color: var(--muted-text); font-size: 13px; }
.pro-benefits { margin: 20px 0; }
.pro-benefits li { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.pro-benefits svg { flex: none; color: var(--primary); }
.pro-checkout { border-top: 1px solid var(--control-border); padding-top: 18px; }
.pro-checkout p { margin: 8px 0 0; }
.pro-checkout [role='alert'] { color: var(--destructive); }
@media (max-width: 500px) {
  .pro-benefits { grid-template-columns: 1fr; }
  .pro-plans { gap: 6px; }
  .pro-plans li { padding: 8px; }
}
</style>
