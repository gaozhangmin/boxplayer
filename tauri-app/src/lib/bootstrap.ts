import { createApp, watch } from 'vue'
import type { Component, App } from 'vue'
import { createPinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import '@/styles/glass-controls.css'
import {Message} from '@arco-design/web-vue'
import {placeErrorMessagesAtBottom} from './errorMessagePlacement'

export async function mountApp(component: Component, configure?: (app:App)=>void|Promise<void>) {
  const app = createApp(component)
  app.use(createPinia())
  await configure?.(app)
  placeErrorMessagesAtBottom(Message)
  const legacyMessage=app.config.globalProperties.$message
  if(typeof legacyMessage==='object'&&legacyMessage)placeErrorMessagesAtBottom(legacyMessage)
  const settings = useSettingsStore()
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  function apply() {
    const dark = settings.value.theme === 'dark' || (settings.value.theme === 'system' && media.matches)
    const accent = settings.value.accentColor || 'amber'
    document.documentElement.classList.toggle('dark', dark)
    if (accent === 'amber') document.documentElement.removeAttribute('data-bp-accent')
    else document.documentElement.setAttribute('data-bp-accent', accent)
    if(dark)document.body.setAttribute('arco-theme','dark');else document.body.removeAttribute('arco-theme')
    document.documentElement.lang = settings.value.language
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
    try {
      localStorage.setItem('bp:theme', settings.value.theme)
      localStorage.setItem('bp:accent', accent)
    } catch {}
  }
  media.addEventListener('change', apply)
  watch(() => [settings.value.theme, settings.value.accentColor, settings.value.language], apply, { immediate: true })
  void settings.initialize()
  app.mount('#app')
}
