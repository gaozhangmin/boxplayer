import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync } from 'node:fs'

const pins = JSON.parse(readFileSync(new URL('playback-runtimes.json', import.meta.url)))
const platform = process.platform + '-' + process.arch
if (!Object.hasOwn(pins, platform)) throw new Error('Unknown playback runtime: ' + platform)
const [target, expected] = pins[platform]
const asset = 'libmpv-' + pins.release.slice(1) + '-' + target + '.tar.gz'
if (process.argv.includes('--fingerprint')) {
  console.log(createHash('sha256').update(asset + ':' + expected).digest('hex'))
  process.exit(0)
}
const archive = '.local/mpv-archive/runtime.tar.gz'
async function valid() {
  if (!existsSync(archive)) return false
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(archive)) hash.update(chunk)
  return hash.digest('hex') === expected
}
if (!(await valid())) {
  mkdirSync('.local/mpv-archive', { recursive: true })
  execFileSync('curl', ['-fsSL', '--retry', '3', '-o', archive,
    'https://github.com/FengZeng/mpv/releases/download/' + pins.release + '/' + asset], { stdio: 'inherit' })
  if (!(await valid())) throw new Error('Playback archive SHA256 mismatch for ' + asset)
}
console.log('Verified ' + asset + ' sha256=' + expected)
