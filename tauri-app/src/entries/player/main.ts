import '@/features/player/playerWindow.css'
import 'vue-sonner/style.css'
import App from './App.vue'
import { mountApp } from '@/lib/bootstrap'
document.documentElement.classList.add('player-window', 'bp-player-surface')
document.documentElement.dataset.theme = 'dark'
document.documentElement.dataset.platform = /mac|darwin/i.test(navigator.userAgent) ? 'macos' : /windows/i.test(navigator.userAgent) ? 'windows' : 'linux'
mountApp(App)
