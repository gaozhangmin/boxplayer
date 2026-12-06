import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { developmentSigning, developmentSigningConfig, developmentRunnerEnvironment, needsDevelopmentRunner } from './development-signing.mjs'
import { loadProviderRegistration } from './provider-registration.mjs'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const env = { ...process.env }
if (['build', 'dev'].includes(process.argv[2])) {
  try {
    const registration = loadProviderRegistration({ root, env })
    Object.assign(env, registration.env, developmentSigning({root,env,platform:process.platform,command:process.argv[2]}))
    if(process.platform==='darwin'&&env.APPLE_SIGNING_IDENTITY)console.info('[signing] using configured macOS identity')
    console.info(`[registration] ${registration.configured.length} application settings configured; values are not logged`)
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
const cargo = join(root, '.local/cargo')
if (existsSync(join(cargo, 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo'))) {
  env.CARGO_HOME ??= cargo
  env.RUSTUP_HOME ??= join(root, '.local/rustup')
  env.PATH = `${join(cargo, 'bin')}${delimiter}${env.PATH ?? ''}`
}
const require = createRequire(import.meta.url)
const cli = join(dirname(require.resolve('@tauri-apps/cli/package.json')), 'tauri.js')
const args=process.argv.slice(2)
const cargoSeparator = args.indexOf('--')
const tauriEnd = cargoSeparator === -1 ? args.length : cargoSeparator
const signingConfig = developmentSigningConfig({
  platform: process.platform,
  command: args[0],
  debug: args.slice(0, tauriEnd).includes('--debug'),
  identity: env.APPLE_SIGNING_IDENTITY,
})
if (signingConfig) args.splice(tauriEnd, 0, '--config', JSON.stringify(signingConfig))
try{
 if(needsDevelopmentRunner({args,platform:process.platform})){
  const temporary=mkdtempSync('/tmp/boxplayer-signed-dev-')
  process.once('exit',()=>rmSync(temporary,{recursive:true,force:true}))
  const runnerPath=join(temporary,'run')
  Object.assign(env,developmentRunnerEnvironment({root,args,platform:process.platform,nodePath:process.execPath,runnerPath,env}))
  writeFileSync(runnerPath,'#!/bin/sh\nset -eu\nexec /bin/sh "$BOXPLAYER_DEV_RUNNER_SCRIPT" "$@"\n',{mode:0o700})
 }
}catch(error){console.error(error.message);process.exit(1)}
const child = spawn(process.execPath, [cli, ...args], { cwd: root, env, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('error', error => { console.error(error.message); process.exitCode = 1 })
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0) })
