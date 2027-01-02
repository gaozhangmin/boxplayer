// Verify the positive contracts shared by sparse package and full QA checkouts.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = file => readFileSync(resolve(file), 'utf8')
function requireFragments(file, ...fragments) {
  const source = read(file)
  for (const fragment of fragments) {
    if (!source.includes(fragment)) throw Error(`${file} does not reference ${fragment}`)
  }
}
requireFragments('src/entries/player/App.vue', '@/features/player/PlayerHeader.vue', '@/features/player/ElectronPlayback.vue')
requireFragments('src-tauri/src/player/ffi.rs', 'mpv_client_api_version', 'mpv_terminate_destroy', 'libmpv-2.dll', 'libmpv.so.2')
requireFragments('src-tauri/src/player/software_linux.rs', 'mpv_render_context_create', 'mpv_render_context_render')
requireFragments('scripts/stage-windows-mpv.mjs', 'libmpv-2.dll', '--coff-imports')
requireFragments('scripts/stage-linux-mpv.sh', 'libmpv.so.2', 'libbluray.so.2', 'libudfread.so.0')
for (const file of ['src/entries/player/App.vue', 'src/entries/player/main.ts',
  'src/features/player/PlayerHeader.vue', 'src/features/player/PlayerDetails.vue']) {
  if (/['"][^'"]*\/vendor\//.test(read(file))) throw Error(`Unexpected vendor import in ${file}`)
}
console.log('Verified BoxPlayer controls, libmpv ABI and native staging')
