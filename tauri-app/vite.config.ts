import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: { dedupe:['vue','pinia'], alias: [{find:/^openai$/,replacement:fileURLToPath(new URL('./src/features/intelligence/openaiNative.ts',import.meta.url))},{find:'@earendil-works/pi-ai/compat',replacement:fileURLToPath(new URL('./src/features/media/electron/services/agent/piCompatBrowser.ts',import.meta.url))},{find:'@cc',replacement:fileURLToPath(new URL('./src/vendor/cc-switch/src',import.meta.url))},{find:'@shared',replacement:fileURLToPath(new URL('./src/features/intelligence/shared',import.meta.url))},{find:'@',replacement:fileURLToPath(new URL('./src',import.meta.url))}] },
  server: { port: 1428, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/src-tauri/**', '**/.local/**'] } },
  clearScreen: false,
  build: { commonjsOptions:{include:[/node_modules/,/vendor\/mhtml2html\.cjs$/]},rollupOptions: { input: { main: 'index.html', settings: 'settings.html', player: 'player.html', sources:'sources.html',media:'media.html' } } },
  test: { setupFiles:['tests/setup-electron-files.ts'], environment: 'happy-dom', include: ['tests/**/*.test.ts'], clearMocks: true }
})
