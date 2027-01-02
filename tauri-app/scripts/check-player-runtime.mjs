// Check source and packaging inputs even in the sparse release checkout.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
const paths = execFileSync('git', ['ls-files', '-z', '--', 'src', 'src-tauri', 'scripts', 'package.json', 'pnpm-lock.yaml', '../.github/workflows'], { encoding: 'utf8' }).split('\0')
const blocked = /\bsoia\b|libsoia|soia_utils|fengzeng\/mpv|fetch-playback-runtime|playback-runtimes\.json/i
const errors = []
for (const path of paths) {
  if (!path || !existsSync(path) || basename(path) === 'check-player-runtime.mjs') continue
  if (blocked.test(path) || (/\.(?:ts|vue|css|js|mjs|rs|toml|lock|json|sh|ya?ml)$/.test(path) && blocked.test(readFileSync(path, 'utf8')))) errors.push(path)
}
if (errors.length) throw new Error('Unexpected external player dependencies in ' + errors.join(', '))
console.log('Player source and runtime boundary verified')
