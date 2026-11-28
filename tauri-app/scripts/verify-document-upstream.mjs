import{readFileSync}from'node:fs'
import{createHash}from'node:crypto'
import{fileURLToPath}from'node:url'
import{resolve}from'node:path'
import{parse}from'vue/compiler-sfc'
const app=fileURLToPath(new URL('..',import.meta.url)),upstream=resolve(app,'../../boxplayer')
const manifest=JSON.parse(readFileSync(resolve(app,'src/features/intelligence/upstream.json'),'utf8'))
const hash=data=>createHash('sha256').update(data).digest('hex')
const entries=manifest.files.filter(row=>row.target.includes('/rss/pdf/')||row.target==='src-tauri/src/pdf_tools.rs'||row.source.includes('/documents/')||row.target.includes('/document_reading.')||row.target.includes('/document-reading-')||row.source.includes('documentReading')||row.target.endsWith('/DocumentAIModal.vue')||row.target.endsWith('/LimitReachedModal.vue')||row.target.endsWith('/aisearch/markdown.ts')||row.target.endsWith('/agentV1AuditClient.ts'))
let exact=0
for(const row of entries){const source=readFileSync(resolve(upstream,row.source),'utf8'),target=readFileSync(resolve(app,row.target),'utf8');if(hash(source)!==row.sourceSha256||hash(target)!==row.targetSha256)throw Error('Unreviewed document adaptation: '+row.target);if(row.templatePolicy==='exact'){if(parse(source).descriptor.template.content!==parse(target).descriptor.template.content)throw Error('Original document template changed: '+row.target);exact++}if(row.templateReplacements){let expected=parse(source).descriptor.template.content;for(const replacement of row.templateReplacements)expected=expected.replaceAll(replacement.from,replacement.to);if(expected!==parse(target).descriptor.template.content)throw Error('Unreviewed PDF template adaptation: '+row.target)}if(row.target.endsWith('/document-reading-schema.sql')&&source.split('this.db.exec(`')[1].split('`)')[0].trim()!==target.trim())throw Error('Original document SQL differs')}
console.log(`Verified ${entries.length} document mappings, ${exact} exact templates and original reading SQL.`)
