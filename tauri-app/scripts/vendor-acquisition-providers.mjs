import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve,dirname,relative} from 'node:path'
import {createHash} from 'node:crypto'
const root=resolve(import.meta.dirname,'../..')
const output=resolve(root,'tauri-app/native/boxplayer/providers')
const visited=new Set(),files=[]
function visit(source){if(visited.has(source))return;visited.add(source);const body=readFileSync(source,'utf8');const target=resolve(output,relative(resolve(root,'clouddrive-cli'),source));mkdirSync(dirname(target),{recursive:true});writeFileSync(target,body);files.push({source:relative(root,source),target:relative(root,target),sha256:createHash('sha256').update(body).digest('hex')});for(const match of body.matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/g)){if(match[1].startsWith('.'))visit(resolve(dirname(source),match[1]))}}
for(const name of ['aliyun','pikpakProvider','cloud123Provider','drive115Provider'])visit(resolve(root,`clouddrive-cli/providers/${name}.mjs`))
writeFileSync(resolve(output,'upstream.json'),JSON.stringify({purpose:'Original provider protocol functions only; no CLI entrypoint, auth store or user token files',files},null,2)+'\n')
