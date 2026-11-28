import {adapt} from './source-audit/scout-patches.mjs'
// Build-time source import, never exposed to the renderer or installed application.
import {readFileSync,writeFileSync,readdirSync,mkdirSync} from 'node:fs'
import {resolve,relative,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {homedir} from 'node:os'
import {createHash} from 'node:crypto'
const app=fileURLToPath(new URL('..',import.meta.url))
const source=resolve(process.env.BOXPLAYER_SCOUT_SOURCE||resolve(homedir(),'mediary-scout'))
const host=process.argv.includes('--staging')?resolve(app,'.local/scout-current-audit/host'):resolve(app,'native/boxplayer')
const hash=value=>createHash('sha256').update(value).digest('hex')
function list(root){return readdirSync(root,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?list(resolve(root,entry.name)):[resolve(root,entry.name)])}
const files=[]
for(const path of list(resolve(source,'packages/workflow/src')).sort()){if(path.includes('.test.'))continue;const file=relative(resolve(source,'packages/workflow/src'),path),original=readFileSync(path,'utf8'),target=adapt(file,original),destination=resolve(host,'upstream',file),snapshot=resolve(host,'source-audit/scout-current',file+'.source');mkdirSync(dirname(destination),{recursive:true});mkdirSync(dirname(snapshot),{recursive:true});writeFileSync(destination,target);writeFileSync(snapshot,original);files.push({source:'packages/workflow/src/'+file,target:'native/boxplayer/upstream/'+file,snapshot:'native/boxplayer/source-audit/scout-current/'+file+'.source',sourceSha256:hash(original),targetSha256:hash(target),policy:target===original?'exact':file==='agent-model.ts'?'bun-fetch-compatibility':'host-brand-extension'})}
const license=readFileSync(resolve(source,'LICENSE'));writeFileSync(resolve(host,'upstream/LICENSE'),license)
writeFileSync(resolve(host,'scout-upstream.json'),JSON.stringify({sourceRepository:'mediary-scout (user-designated local source)',sourceDirectory:source,sourceTreeSha256:hash(JSON.stringify(files.map(f=>[f.source,f.sourceSha256]))),license:'0BSD',licenseSha256:hash(license),files},null,2)+'\n')
console.log(`Imported ${files.length} designated workflow files (${files.filter(f=>f.policy==='exact').length} exact, ${files.filter(f=>f.policy!=='exact').length} reviewed host adapter patches).`)
