import {parse} from 'vue/compiler-sfc'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
const app=fileURLToPath(new URL('..',import.meta.url)),root=resolve(app,'..'),upstream=resolve(root,'../boxplayer')
const manifest=JSON.parse(readFileSync(resolve(app,'src/features/media/electron/upstream.json'),'utf8'))
const hash=value=>createHash('sha256').update(value).digest('hex')
let failures=0,exact=0
for(const entry of manifest.files){const target=readFileSync(resolve(app,entry.target),'utf8'),source=readFileSync(resolve(upstream,entry.source),'utf8');if(hash(source)!==entry.sourceSha256){console.error(`Upstream changed: ${entry.source}`);failures++}if(hash(target)!==entry.targetSha256){console.error(`Target changed without adaptation record: ${entry.target}`);failures++}if(entry.templatePolicy==='native-window-control-slot'){const template=value=>parse(value).descriptor.template?.content;let adapted=template(target);for(const patch of entry.templateReplacements||[]){if(!adapted.includes(patch.from)){console.error(`Missing documented template adaptation: ${entry.target}`);failures++}adapted=adapted.replace(patch.from,patch.to)}if(entry.target.endsWith('/PageMusic.vue'))adapted=adapted.replace('!props.embedded && !props.nativeWindow','!props.embedded').replace('    ><template #window-control><slot name="window-control" /></template></MusicBottomConsole>','    />');else adapted=adapted.replace('\n        <slot name="window-control" />','');if(adapted!==template(source)){console.error(`Unexpected window-control template drift: ${entry.target}`);failures++}}if(entry.templatePolicy==='exact'){const template=value=>parse(value).descriptor.template?.content;if(template(source)!==template(target)){console.error(`Original template drift: ${entry.target}`);failures++}else exact++}}
if(failures)process.exitCode=1;else console.log(`Electron media provenance: ${manifest.files.length} mappings, ${exact} exact original templates`)
