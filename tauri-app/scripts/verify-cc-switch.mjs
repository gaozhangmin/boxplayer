import {readFileSync,readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
const base=new URL('../',import.meta.url),hash=value=>createHash('sha256').update(value).digest('hex')
const manifest=JSON.parse(readFileSync(new URL('src/vendor/cc-switch/upstream.json',base),'utf8'))
for(const file of manifest.files){if(hash(readFileSync(new URL(file.target,base)))!==file.targetSha256)throw Error('Unreviewed CC Switch drift: '+file.target)}
const pkg=JSON.parse(readFileSync(new URL('package.json',base),'utf8'))
for(const name of Object.keys({...pkg.dependencies,...pkg.devDependencies}))if(/^(react(?:-dom|-i18next)?|lucide-react|@types\/react(?:-dom)?|@radix-ui\/react-)/.test(name))throw Error('React UI dependency is not allowed: '+name)
function check(url){for(const entry of readdirSync(url,{withFileTypes:true})){const child=new URL(entry.name+(entry.isDirectory()?'/':''),url);if(entry.isDirectory())check(child);else if(entry.name.endsWith('.tsx'))throw Error('React source is not allowed: '+child.pathname)}}
check(new URL('src/vendor/cc-switch/',base));check(new URL('src/features/intelligence/cc-switch/',base))
console.log(`Verified ${manifest.files.length} CC Switch source mappings; Vue-only presentation, no React dependencies.`)
