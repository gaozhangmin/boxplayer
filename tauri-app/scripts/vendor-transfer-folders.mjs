import ts from 'typescript'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
const app=path.resolve(import.meta.dirname,'..'),source=path.resolve(app,'../../boxplayer'),target=path.join(app,'native/transfers'),manifest=JSON.parse(readFileSync(path.join(target,'upstream.json'),'utf8')),sha=s=>createHash('sha256').update(s).digest('hex')
const roots={onedrive:'apiOneDriveMkdir',dropbox:'apiDropboxMkdir',box:'apiBoxMkdir',google:'apiGoogleMkdir',cloud123:'apiCloud123Mkdir',cloud115:'apiDrive115Mkdir',quark:'apiQuarkMkdir',cloud139:'apiCloud139Mkdir',cloud189:'apiCloud189Mkdir',guangya:'apiGuangyaMkdir'}
mkdirSync(path.join(target,'folders'),{recursive:true})
for(const [provider,name] of Object.entries(roots)){
 const filename=provider+'/filecmd.ts',text=readFileSync(path.join(source,'src',filename),'utf8'),ast=ts.createSourceFile(filename,text,ts.ScriptTarget.Latest,true),definitions=new Map()
 for(const node of ast.statements){if(ts.isVariableStatement(node))for(const declaration of node.declarationList.declarations)definitions.set(declaration.name.getText(ast),node);else if((ts.isFunctionDeclaration(node)||ts.isInterfaceDeclaration(node)||ts.isTypeAliasDeclaration(node))&&node.name)definitions.set(node.name.text,node)}
 const included=new Set(),needed=new Set();function visit(name){const node=definitions.get(name);if(!node||included.has(node))return;included.add(node);const walk=node=>{if(ts.isIdentifier(node)){needed.add(node.text);if(definitions.has(node.text))visit(node.text)}ts.forEachChild(node,walk)};walk(node)}visit(name)
 const imports=[]
 for(const node of ast.statements){if(!ts.isImportDeclaration(node)||!node.importClause)continue;const clause=node.importClause,names=[];if(clause.name&&needed.has(clause.name.text))names.push(clause.name.text);if(clause.namedBindings&&ts.isNamedImports(clause.namedBindings))for(const e of clause.namedBindings.elements)if(needed.has(e.name.text))names.push(e.getText(ast));if(names.length)imports.push(`import {${names.join(',')}} from '../ports'`)}
 const output=imports.join('\n')+'\n'+ast.statements.filter(node=>included.has(node)).map(node=>node.getText(ast)).join('\n\n')+'\n'
 writeFileSync(path.join(target,'folders',provider+'.ts'),output);mkdirSync(path.join(target,'snapshots',provider),{recursive:true});writeFileSync(path.join(target,'snapshots',filename+'.source'),text)
 manifest.files.push({source:'src/'+filename,target:'folders/'+provider+'.ts',sourceSha256:sha(text),targetSha256:sha(output),adaptation:'Original folder function and local dependency closure extracted: '+name})
}
{
 const filename='aliapi/filecmd.ts',text=readFileSync(path.join(source,'src',filename),'utf8'),ast=ts.createSourceFile(filename,text,ts.ScriptTarget.Latest,true),klass=ast.statements.find(ts.isClassDeclaration),method=klass.members.find(node=>node.name?.getText(ast)==='ApiCreatNewForder')
 const output="import {DebugLog,AliHttp,UserDAL,resolveDriveProvider,isWebDavDrive,createProviderFolder,getProviderFolderCommandContext,EncodeEncName,type ProviderFileCommandOptions} from '../ports'\nexport async function apiAliMkdir"+method.getText(ast).replace(/^static async ApiCreatNewForder/,'')+'\n';writeFileSync(path.join(target,'folders/aliyun.ts'),output);writeFileSync(path.join(target,'snapshots',filename+'.source'),text);manifest.files.push({source:'src/'+filename,target:'folders/aliyun.ts',sourceSha256:sha(text),targetSha256:sha(output),adaptation:'Original static ApiCreatNewForder body extracted, native dependencies injected'})
}
writeFileSync(path.join(target,'upstream.json'),JSON.stringify(manifest,null,2)+'\n')
