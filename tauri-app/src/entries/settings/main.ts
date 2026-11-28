import '@/style.css'
import App from './App.vue'
import { mountApp } from '@/lib/bootstrap'
import { observeMembershipAccounts } from '@/stores/membership'
import {initializeIntelligence} from '@/features/intelligence/initialize'
import Arco from '@arco-design/web-vue'
import '@arco-design/web-vue/dist/arco.css'
import '@/features/files/electron/theme.css'
mountApp(App,async app=>{app.use(Arco);await initializeIntelligence()}).then(observeMembershipAccounts)
