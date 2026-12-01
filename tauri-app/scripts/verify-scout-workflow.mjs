import {readFileSync,readdirSync} from 'node:fs'
import {basename,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {adapt} from './source-audit/scout-patches.mjs'
const app=fileURLToPath(new URL('..',import.meta.url)),manifest=JSON.parse(readFileSync(resolve(app,'native/boxplayer/scout-upstream.json'),'utf8'))
const hash=value=>createHash('sha256').update(value).digest('hex')
const live=process.argv.includes('--live'),root=process.env.BOXPLAYER_SCOUT_SOURCE||manifest.sourceDirectory
function inventory(root){return readdirSync(root,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?inventory(resolve(root,entry.name)):[resolve(root,entry.name)])}
const runtime=inventory(resolve(app,'native/boxplayer/upstream')).filter(file=>basename(file)!=='LICENSE').sort()
const declared=manifest.files.map(file=>resolve(app,file.target)).sort()
if(new Set(declared).size!==declared.length||JSON.stringify(runtime)!==JSON.stringify(declared))throw Error('Runtime workflow inventory differs from designated source manifest')
if(live){const current=inventory(resolve(root,'packages/workflow/src')).filter(file=>!file.includes('.test.')).sort();const expected=manifest.files.map(file=>resolve(root,file.source)).sort();if(JSON.stringify(current)!==JSON.stringify(expected))throw Error('Designated source added/removed production files; review and import the complete current tree')}

if(manifest.sourceRepository!=='mediary-scout (user-designated local source)'||manifest.files.length!==104)throw Error('Missing designated source inventory; review source updates explicitly')
for(const file of manifest.files){
 const original=readFileSync(resolve(app,file.snapshot),'utf8'),target=readFileSync(resolve(app,file.target),'utf8')
 if(hash(original)!==file.sourceSha256||hash(target)!==file.targetSha256)throw Error('Unreviewed designated source drift: '+file.target)
 const relative=file.source.replace(/^packages\/workflow\/src\//,'')
 if(adapt(relative,original)!==target)throw Error('Business logic differs beyond reviewed host adapters: '+file.target)
 if(live&&hash(readFileSync(resolve(root,file.source)))!==file.sourceSha256)throw Error('Designated local source changed: '+file.source)
}
if(hash(readFileSync(resolve(app,'native/boxplayer/upstream/LICENSE')))!==manifest.licenseSha256)throw Error('Missing designated upstream license')
console.log(`Verified ${manifest.files.length} designated workflow files: ${manifest.files.filter(f=>f.policy==='exact').length} exact, 4 host brand hooks, 1 Bun fetch compatibility adapter${live?', including live source hashes':''}.`)
