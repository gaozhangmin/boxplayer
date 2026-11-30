import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

/** Wrap the vendored UMD/CJS mhtml2html bundle as ESM so Vite dev and Vitest can import its default export cleanly. */
function vendorMhtml2HtmlEsm(): Plugin {
  return {
    name: 'vendor-mhtml2html-esm',
    enforce: 'pre',
    transform(code, id) {
      if (!/\/vendor\/mhtml2html\.cjs$/.test(id.split('?', 1)[0]!.replace(/\\/g, '/'))) return null
      return {
        code: `const mhtmlModule = { exports: {} };\n(function(module, exports) {\n${code}\n}).call(globalThis, mhtmlModule, mhtmlModule.exports);\nexport default mhtmlModule.exports;\n`,
        map: null,
      }
    },
  }
}

export default defineConfig({
  plugins: [vendorMhtml2HtmlEsm(), vue(), tailwindcss()],
  resolve: { dedupe:['vue','pinia'], alias: [{find:/^openai$/,replacement:fileURLToPath(new URL('./src/features/intelligence/openaiNative.ts',import.meta.url))},{find:'@earendil-works/pi-ai/compat',replacement:fileURLToPath(new URL('./src/features/media/electron/services/agent/piCompatBrowser.ts',import.meta.url))},{find:'@cc',replacement:fileURLToPath(new URL('./src/vendor/cc-switch/src',import.meta.url))},{find:'@shared',replacement:fileURLToPath(new URL('./src/features/intelligence/shared',import.meta.url))},{find:'@',replacement:fileURLToPath(new URL('./src',import.meta.url))}] },
  server: { port: 1428, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/src-tauri/**', '**/.local/**'] } },
  clearScreen: false,
  build: { commonjsOptions:{include:[/node_modules/]},rollupOptions: { input: { main: 'index.html', settings: 'settings.html', player: 'player.html', sources:'sources.html',media:'media.html' } } },
  test: { setupFiles:['tests/setup-electron-files.ts'], environment: 'happy-dom', include: ['tests/**/*.test.ts'], clearMocks: true }
})
