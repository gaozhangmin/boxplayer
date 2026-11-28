// Run the designated upstream's original tests against the app's actual workflow source.
import {readFileSync,writeFileSync,mkdirSync,cpSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
const app=fileURLToPath(new URL('..',import.meta.url)),root=resolve(app,'.local/scout-regression')
mkdirSync(root,{recursive:true});cpSync(resolve(app,'native/boxplayer/upstream'),resolve(root,'upstream'),{recursive:true})
const manifest=JSON.parse(readFileSync(resolve(app,'native/boxplayer/scout-tests.json'),'utf8'))
for(const file of manifest.files){const source=readFileSync(resolve(app,file.snapshot),'utf8');if(createHash('sha256').update(source).digest('hex')!==file.sha256)throw Error('Upstream test snapshot changed: '+file.source);const target=resolve(root,'tests',file.file);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,source.replaceAll('../src/index.js','../upstream-test-exports.ts').replaceAll('../src/','../upstream/'))}
// The desktop application does not use PostgreSQL. Do not load its server-only adapter in this test barrel.
writeFileSync(resolve(root,'upstream-test-exports.ts'),readFileSync(resolve(root,'upstream/index.ts'),'utf8').replace('export * from "./postgres.js";\n','').replaceAll('"./','"./upstream/'))
writeFileSync(resolve(root,'vitest.config.mts'),`import {defineConfig} from 'vitest/config'\nexport default defineConfig({test:{environment:'node',include:${JSON.stringify(manifest.files.filter(f=>f.test).map(f=>'.local/scout-regression/tests/'+f.file))},testTimeout:30000,maxWorkers:2}})\n`)
const result=spawnSync('pnpm',['exec','vitest','run','--config',resolve(root,'vitest.config.mts')],{cwd:app,stdio:'inherit'});if(result.error)throw result.error;process.exitCode=result.status??1
