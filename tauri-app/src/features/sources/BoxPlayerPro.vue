<script setup lang="ts">
import { usage } from '@/platform/usage'
import { computed, ref } from 'vue'
import { ArrowUpRight, MonitorSmartphone, Sparkles, BookOpen, Headphones, X } from 'lucide-vue-next'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/lib/i18n'
import { asAppError, nativeCall } from '@/platform/native'

const emit = defineEmits<{ close: []; account: [] }>()
const { language } = useI18n()
const opening = ref(false)
const props = defineProps<{ entry?: 'hosted_ai' }>()
const wall = usage(props.entry ?? 'wall')
const error = ref('')
const copy = computed(() => language.value === 'en' ? {
  title: 'Upgrade to BoxPlayer Pro',
  allPlatforms: 'All-platform Pro', description: 'One account for Windows, macOS, Linux, iPhone, iPad, Apple TV and Android devices.',
  limited: 'Platform-specific lifetime Pro',
  account: 'Account & purchases', periods: ['Monthly', 'Yearly', 'All-platform lifetime Pro'],
  units: ['/ month', '/ year', 'one-time'], offer: 'Launch offer · 30% off',
  free: 'Free', freeDetail: 'Playback, library and your own AI key',
  desktop: 'Desktop Pro', desktopDetail: 'Windows, macOS and Linux computers only', buyDesktop: 'Buy Desktop Pro',
  androidDetail: 'Android phones, tablets and Android TV only',
  benefits: [['Hosted AI', 'Use BoxPlayer’s fair-use AI allowance.'], ['Reading & discovery', 'Translate, search and identify your media with AI.'], ['Cross-platform access', 'Sign in with the same account on supported devices.'], ['Priority support', 'Get priority assistance with your Pro account.']],
  review: 'Review plan', website: 'View all-platform plans', note: 'Choose your plan and review payment and renewal terms on the website.',
} : {
  title: '升级到 BoxPlayer Pro',
  allPlatforms: '全平台 Pro', description: '同一账号可在 Windows、macOS、Linux、iPhone、iPad、Apple TV 和 Android 设备上使用。',
  limited: '指定平台终身 Pro',
  account: '账号与已购权益', periods: ['包月', '包年', '全平台终身 Pro'],
  units: ['/ 月', '/ 年', '一次购买'], offer: '首发 7 折',
  free: '免费版', freeDetail: '播放、媒体库、自带密钥使用 AI',
  desktop: '桌面 Pro', desktopDetail: '仅限 Windows、macOS 和 Linux 电脑', buyDesktop: '购买桌面 Pro',
  androidDetail: '仅限 Android 手机、平板和 Android TV',
  benefits: [['托管 AI 额度', '使用 BoxPlayer 提供的 AI 公平使用额度。'], ['阅读与影视发现', '用 AI 翻译、搜索资源和刮削影片信息。'], ['跨设备使用', '在支持的平台登录同一账号，即可使用会员权益。'], ['优先支持', '会员账号可获得优先支持。']],
  review: '查看此方案', website: '查看全平台方案', note: '在官网选择方案，并在付款前确认结算价格和续费条款。',
})
// Corresponds to boxplayer-site PricingSection. Dollar amounts are USD in both locales.
const prices = [
  { period: 'monthly', current: '$1.40', original: '$2' },
  { period: 'yearly', current: '$13.30', original: '$19' },
  { period: 'lifetime', current: '$139', original: '$199' },
] as const
const benefitIcons = [Sparkles, BookOpen, MonitorSmartphone, Headphones]

async function openPricing(target: 'pro' | 'desktop-pro' | typeof prices[number]['period'] = 'pro') {
  if (opening.value) return
  opening.value = true
  error.value = ''
  try {
    const view = await wall
    const attempt = view ? await usage('tap', { view }) : ''
    await nativeCall('open_website', { target, attempt: attempt || null })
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
          <Button variant="ghost" @click="emit('account')">{{ copy.account }}</Button>
          <DialogClose as-child><Button variant="ghost" size="icon" :aria-label="language === 'en' ? 'Close' : '关闭'"><X :size="20" :stroke-width="1.75" /></Button></DialogClose>
        </header>
        <div class="pro-body">
          <DialogTitle class="pro-title">{{ copy.title }}</DialogTitle>
          <section aria-labelledby="all-platform-title">
            <div class="plan-heading"><h3 id="all-platform-title">{{ copy.allPlatforms }}</h3><span class="pro-offer">{{ copy.offer }}</span></div>
            <DialogDescription class="pro-description">{{ copy.description }}</DialogDescription>
            <ul class="pro-plans">
              <li v-for="(price, index) in prices" :key="price.current" :class="{ 'all-lifetime': price.period === 'lifetime' }">
                <button type="button" :disabled="opening" @click="openPricing(price.period)">
                  <strong>{{ copy.periods[index] }}</strong>
                  <div class="pro-price">{{ price.current }}</div>
                  <span><del>{{ price.original }}</del> · USD {{ copy.units[index] }}</span>
                  <span>{{ copy.review }} ↗</span>
                </button>
              </li>
            </ul>
          </section>
          <section aria-labelledby="limited-platform-title">
            <h3 id="limited-platform-title">{{ copy.limited }}</h3>
            <div class="pro-alternatives">
              <div class="desktop-offer">
                <strong>{{ copy.desktop }}</strong><b>¥90</b><span>{{ copy.desktopDetail }}</span>
                <Button :disabled="opening" @click="openPricing('desktop-pro')">{{ copy.buyDesktop }}<ArrowUpRight :size="15" /></Button>
              </div>
              <div><strong>Android Pro</strong><b>¥90</b><span>{{ copy.androidDetail }}</span></div>
            </div>
          </section>
          <p class="free-plan"><strong>{{ copy.free }} · $0</strong><span>{{ copy.freeDetail }}</span></p>
          <ul class="pro-benefits">
            <li v-for="([title, detail], index) in copy.benefits" :key="title">
              <component :is="benefitIcons[index]" :size="22" aria-hidden="true" />
              <div><strong>{{ title }}</strong><p>{{ detail }}</p></div>
            </li>
          </ul>
          <footer class="pro-checkout">
            <Button :disabled="opening" @click="openPricing()">{{ copy.website }}<ArrowUpRight :size="16" aria-hidden="true" /></Button>
            <p>{{ copy.note }}</p>
            <p v-if="error" role="alert">{{ error }}</p>
          </footer>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.pro-overlay { position: fixed; inset: 0; z-index: var(--bp-z-modal); background: var(--bp-surface-scrim); }
.pro-dialog { position: fixed; z-index: calc(var(--bp-z-modal) + 1); top: 50%; left: 50%; transform: translate(-50%, -50%); width: min(760px, calc(100vw - 28px)); max-height: calc(100dvh - 28px); overflow: auto; border: 1px solid var(--bp-border-subtle); border-radius: var(--bp-radius-lg); background: var(--bp-surface-overlay); color: var(--bp-text-primary); box-shadow: var(--bp-elevation-overlay); }
.pro-header { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; }
.pro-body { padding: 0 clamp(18px, 5vw, 38px) 28px; }
.pro-title { margin: 0; font-size: clamp(22px, 4vw, 28px); font-weight: var(--bp-weight-bold); }
.pro-description, .pro-checkout p { color: var(--bp-text-secondary); font-size: var(--bp-type-supporting-size); }
.pro-description { margin: 6px 0 20px; }
.pro-plans, .pro-benefits { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; list-style: none; padding: 0; }
.pro-plans button:hover, .pro-plans button:focus-visible { outline: 2px solid var(--bp-brand-primary); outline-offset: 2px; }
.pro-plans button { color:inherit; font:inherit; cursor:pointer; width:100%; height:100%; display: grid; align-content: center; gap: 6px; min-height: 110px; padding: 14px; border-radius: var(--bp-radius-md); background: var(--bp-surface-elevated); border: 1px solid var(--bp-border-subtle); }
.pro-plans strong { font-size: 18px; font-weight: var(--bp-weight-semibold); }
.pro-plans span { color: var(--bp-text-secondary); font-size: var(--bp-type-supporting-size); }
.pro-benefits { margin: 20px 0; }
.pro-benefits li { display: flex; align-items: center; gap: 8px; font-size: var(--bp-type-supporting-size); }
.pro-benefits svg { flex: none; color: var(--bp-brand-primary); }
.pro-checkout { border-top: 1px solid var(--bp-border-subtle); padding-top: 18px; }
.pro-checkout p { margin: 8px 0 0; }
.pro-checkout [role='alert'] { color: var(--bp-status-danger); }

.pro-offer { display:inline-block; padding:3px 9px; border-radius:var(--bp-radius-xs); background:var(--bp-brand-primary); color:var(--bp-brand-on-primary); font-size:var(--bp-type-supporting-size); font-weight:var(--bp-weight-semibold); }
.pro-plans { margin:8px 0 20px; }
.pro-price { font-size:clamp(21px,4vw,30px); font-weight:var(--bp-weight-bold); font-variant-numeric:tabular-nums; letter-spacing:-1px; color:var(--bp-brand-primary); }
.plan-heading { display:flex; align-items:center; gap:10px; margin-top:16px; }
.pro-body h3 { margin:0; font-size:var(--bp-type-section-title-size); font-weight:var(--bp-weight-bold); }
.pro-description { margin:4px 0 10px; }
.pro-plans .all-lifetime button { background:var(--bp-brand-primary); border-color:var(--bp-brand-primary); color:var(--bp-brand-on-primary); }
.all-lifetime .pro-price,.all-lifetime span { color:inherit; }
.pro-alternatives { margin-top:8px; }
.pro-alternatives > div { align-content:start; }
.desktop-offer button { grid-column:1/-1; justify-self:start; margin-top:6px; }
.free-plan { display:flex; align-items:baseline; flex-wrap:wrap; gap:8px; font-size:var(--bp-type-supporting-size); color:var(--bp-text-secondary); margin:12px 0; }
.pro-alternatives,.pro-benefits { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
.pro-alternatives > div { display:grid; grid-template-columns:1fr auto; gap:4px; border:1px solid var(--bp-border-subtle); border-radius:var(--bp-radius-md); background:var(--bp-surface-elevated); padding:12px; font-size:var(--bp-type-body-size); }
.pro-alternatives span,.pro-benefits p { grid-column:1/-1; color:var(--bp-text-secondary); font-size:12px; line-height:1.5; margin:0; }
.pro-benefits li { align-items:flex-start; gap:10px; }
.pro-checkout { display:flex; align-items:center; flex-wrap:wrap; gap:12px; }
.pro-checkout p { flex:1 1 240px; margin:0; }
@media (max-width: 500px) {
  .pro-benefits,.pro-alternatives { grid-template-columns:1fr; }
  .pro-plans { gap:6px; }
  .pro-plans button { min-width:0; padding:8px; }
}
</style>
