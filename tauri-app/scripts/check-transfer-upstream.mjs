import ts from 'typescript'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import path from 'node:path'
const root=path.resolve(import.meta.dirname,'../native/transfers'),manifest=JSON.parse(readFileSync(path.join(root,'upstream.json'),'utf8')),sha=value=>createHash('sha256').update(value).digest('hex')
const printer=ts.createPrinter({removeComments:true})
let bodies=0
for(const entry of manifest.files){
 const source=readFileSync(path.join(root,'snapshots',entry.source.replace(/^src\//,'')+'.source'),'utf8'),target=readFileSync(path.join(root,entry.target),'utf8')
 if(sha(source)!==entry.sourceSha256||sha(target)!==entry.targetSha256)throw Error('Transfer source/snapshot hash mismatch: '+entry.target)
 const original=ts.createSourceFile(entry.source,source,ts.ScriptTarget.Latest,true),adapted=ts.createSourceFile(entry.target,target,ts.ScriptTarget.Latest,true)
 const index=ast=>{const values=new Map();const print=node=>printer.printNode(ts.EmitHint.Unspecified,node,ast).replaceAll("import('../../ports')","import('../utils/filehelper')");for(const node of ast.statements){if(ts.isFunctionDeclaration(node)&&node.name&&node.body)values.set(node.name.getText(ast),print(node.body));if(ts.isClassDeclaration(node))for(const member of node.members)if(ts.isMethodDeclaration(member)&&member.name&&member.body)values.set(member.name.getText(ast),print(member.body));if(ts.isVariableStatement(node))for(const declaration of node.declarationList.declarations)if(ts.isIdentifier(declaration.name)&&declaration.initializer)values.set(declaration.name.text,print(declaration.initializer));}return values}

 const before=index(original),after=index(adapted)
 for(const [name,body]of after){const sourceName=name==='apiAliMkdir'?'ApiCreatNewForder':name;if(!before.has(sourceName))continue;const prior=before.get(sourceName);if(prior!==body)throw Error('Transfer protocol body changed: '+entry.target+' '+name);bodies++}
}
console.log(`Verified ${manifest.files.length} original upload/folder source mappings and ${bodies} protocol bodies.`)
