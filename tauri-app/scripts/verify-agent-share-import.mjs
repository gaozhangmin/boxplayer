import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
const root=fileURLToPath(new URL('..',import.meta.url))
const audit=JSON.parse(readFileSync(resolve(root,'native/boxplayer/agent-share-import-audit.json'),'utf8'))
const sha=path=>createHash('sha256').update(readFileSync(resolve(root,path))).digest('hex')
for(const entry of [audit.derivation.snapshot,audit.derivation.core,audit.derivation.wrapper,...audit.protocolReferences,...audit.originalAdapters]){
 if(sha(entry.path)!==entry.sha256)throw Error('Unreviewed Agent share-import drift: '+entry.path)
}
if(!readFileSync(resolve(root,audit.derivation.wrapper.path),'utf8').includes('createQuarkImportWriterCore'))throw Error('Original Quark writer no longer uses the reviewed shared core')
console.log('Verified Agent share-import core extraction, native adapters and unchanged provider references; live Quark task schema acceptance remains pending.')
