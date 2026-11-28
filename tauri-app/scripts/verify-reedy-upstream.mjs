import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
const app=fileURLToPath(new URL('..',import.meta.url)),source=resolve(app,'../../boxplayer')
const hash=data=>createHash('sha256').update(data).digest('hex')
const manifest=JSON.parse(readFileSync(resolve(app,'src/features/intelligence/upstream.json'),'utf8'))
const files=manifest.files.filter(row=>row.target.includes('/reedy/')||row.target.endsWith('/ReedyBackend.ts')||row.target==='src-tauri/src/reedy_db.rs'||row.target==='src-tauri/assets/reedy-schema.sql'||row.target.endsWith('/readerCfi.js')||row.target.endsWith('/readerMemory.ts'))
for(const row of files){
 const upstream=readFileSync(resolve(source,row.source)),target=readFileSync(resolve(app,row.target))
 if(hash(upstream)!==row.sourceSha256)throw Error('Reedy upstream changed: '+row.source)
 if(hash(target)!==row.targetSha256)throw Error('Unreviewed Reedy adaptation: '+row.target)
 if(row.extraction==='REEDY_DB_SCHEMA'&&upstream.toString().split('`')[1].trim()!==target.toString().trim())throw Error('Original Reedy schema differs')
 if(Array.isArray(row.readerCfiDeclarations)){
  const ast=ts.createSourceFile(row.source,upstream.toString(),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
  const parts=row.readerCfiDeclarations.map(name=>{let raw;for(const node of ast.statements){if(node.name?.text===name)raw=node.getText();if(ts.isVariableStatement(node))for(const item of node.declarationList.declarations)if(item.name.getText()===name)raw='const '+item.getText()+';'}if(!raw)throw Error('ReaderKit declaration missing: '+name);return raw})
  const expected='// Original ReaderKit CFI implementation, extracted without logic changes.\n'+parts.join('\n')+'\nexport {Qt as ReaderCfi}\n'
  if(target.toString()!==expected)throw Error('ReaderKit CFI extraction differs')
 }
}
console.log(`Verified ${files.length} Reedy source mappings and the original SQLite schema extraction.`)
