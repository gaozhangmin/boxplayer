import { createApp, h, ref } from 'vue'
import { createPinia } from 'pinia'
import { mockIPC } from '@tauri-apps/api/mocks'
import Arco from '@arco-design/web-vue'
import '@/style.css'
import '@arco-design/web-vue/dist/arco.css'
import '@/features/files/electron/theme.css'
import FileBrowser from '@/features/files/FileBrowser.vue'
import type { FileSidebarEntry } from '@/features/files/sidebar'
import { useFileSourcesStore } from '@/stores/fileSources'

const boxOrigin = 'https://api.box.com'
const source = ref<FileSidebarEntry>({ id: 'local-fixture', sourceId: 'local-fixture', title: 'Local fixture', kind: 'localFolder' })
const browser = ref<InstanceType<typeof FileBrowser>>()
const pinia = createPinia()
useFileSourcesStore(pinia).accounts = [{
  id: 'remote-fixture', name: 'Remote fixture', providerId: 'box', baseUrl: boxOrigin,
  userId: 'fixture', authOrigins: [boxOrigin],
}]
localStorage.setItem('MediaLibrary_BrowseMode', 'list')
Object.defineProperty(window, 'isTauri', { value: true })
mockIPC(async (command, args) => {
  if (command === 'local_list') {
    const { relativePath } = args as { relativePath: string }
    return fetch('/fixture/local?path=' + encodeURIComponent(relativePath)).then(response => response.json())
  }
  if (command === 'http_request') {
    const { request } = args as { request: { url: string } }
    const url = new URL(request.url)
    if (url.origin !== boxOrigin) throw new Error('Unexpected fixture request')
    const response = await fetch('/fixture' + url.pathname + url.search)
    return { status: response.status, headers: {}, body: [...new Uint8Array(await response.arrayBuffer())], finalUrl: url.href }
  }
  if (command === 'catalog_load') return { schemaVersion: 1, revision: 0, items: [], playlists: {}, series: {} }
  if (command === 'transfer_snapshot') return { sequence: 0, uploads: [] }
}, { shouldMockEvents: true })

createApp({
  setup: () => () => h('main', { style: 'height: 99vh; display: flex; flex-direction: column' }, [
    h('header', { id: 'toolbar', style: 'display: flex; gap: 12px' }, [
      h('button', {
        id: 'remote',
        onClick: () => {
          source.value = { id: 'remote-fixture', sourceId: 'remote-fixture', title: 'Remote fixture', kind: 'drive' }
        },
      }, 'Remote fixture'),
      h('button', { id: 'back', onClick: () => browser.value?.goBack() }, 'Back'),
    ]),
    h(FileBrowser, { ref: browser, source: source.value, toolbarTarget: '#toolbar' }),
  ]),
}).use(pinia).use(Arco).mount('#app')
