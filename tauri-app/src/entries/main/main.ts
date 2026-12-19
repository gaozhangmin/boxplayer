import { trackForeground } from '@/platform/usage'
import {initializeIntelligence} from '@/features/intelligence/initialize'
import '@/style.css'
import App from './App.vue'
import {watch} from 'vue'
import {useSettingsStore} from '@/stores/settings'
import {setLocale} from '@/features/files/electron/i18n'
import IconFont from '@/features/media/electron/components/IconFont.vue'
import {useAppStore} from '@/features/media/electron/store'
import Arco from '@arco-design/web-vue'
import '@arco-design/web-vue/dist/arco.css'
import '@/features/files/electron/theme.css'
import { mountApp } from '@/lib/bootstrap'
void mountApp(App,app=>{app.use(Arco);app.component('IconFont',IconFont);const settings=useSettingsStore(),store=useAppStore(),system=window.matchMedia('(prefers-color-scheme: dark)');const apply=()=>{store.appTheme=settings.value.theme;store.appDark=settings.value.theme==='dark'||(settings.value.theme==='system'&&system.matches)};watch(()=>settings.value.theme,apply,{immediate:true});system.addEventListener('change',apply);watch(()=>settings.value.language,value=>setLocale(value==='en'?'en-US':'zh-CN'),{immediate:true})}).then(() => initializeIntelligence()).catch(error => console.error('Main window initialization failed', error))

trackForeground()
