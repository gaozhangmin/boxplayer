import ts from 'typescript'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const app=path.resolve(import.meta.dirname,'..'),source=path.resolve(app,'../../boxplayer'),target=path.join(app,'native/transfers/upstream')
const files=['aliapi/uploaddisk.ts','aliapi/upload.ts','cloudbaidu/uploaddisk.ts','cloudbaidu/upload.ts','cloud123/uploaddisk.ts','cloud123/upload.ts','cloud115/uploaddisk.ts','cloud115/upload.ts','cloud115/uploadtoken.ts','cloud115/oss.ts','quark/uploaddisk.ts','cloud139/uploaddisk.ts','cloud189/uploaddisk.ts','guangya/uploaddisk.ts','guangya/upload.ts','onedrive/upload.ts','dropbox/upload.ts','box/upload.ts','google/upload.ts','drive/providerUpload.ts','drive/uploadSource.ts','utils/oss.ts','workerpage/uploader.ts','utils/dbupload.ts','aliapi/models.ts']
const clauseDefault=node=>!!node.importClause?.name
const sha=s=>createHash('sha256').update(s).digest('hex'),manifest={repository:'https://github.com/gaozhangmin/boxplayer',commit:execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'}).trim(),scope:'M6: original TS provider protocols; native file/network/hash adapters only',files:[]}
for(const name of files){
 const text=readFileSync(path.join(source,'src',name),'utf8'),ast=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
 const ports=path.relative(path.dirname(path.join(target,name)),path.join(target,'../ports')).replaceAll('\\','/');let rewritten=text,parts=[]
 if(name==='utils/dbupload.ts'||name==='aliapi/models.ts'){
  rewritten=ast.statements.filter(node=>ts.isInterfaceDeclaration(node)||ts.isTypeAliasDeclaration(node)).map(node=>node.getText(ast)).join('\n\n')+'\n'
 }else{
  for(const node of ast.statements){if(!ts.isImportDeclaration(node)||!ts.isStringLiteral(node.moduleSpecifier))continue
   const spec=node.moduleSpecifier.text,resolved=path.posix.normalize(path.posix.join(path.posix.dirname(name),spec))+'.ts'
   if(spec==='path'||spec==='crypto'||spec==='http')continue
   if(files.includes(resolved)&&!(resolved==='utils/dbupload.ts'&&clauseDefault(node)))continue
   const clause=node.importClause;if(!clause)throw Error('Unexpected side effect import: '+name)
   const imports=[clause.name?.text,clause.namedBindings?.getText(ast).replace(/^\{|\}$/g,'').trim()].filter(Boolean).join(',')
   const replacement=`import ${clause.isTypeOnly?'type ':''}{${imports}} from '${ports.startsWith('.')?ports:'./'+ports}'`
   parts.push({start:node.getStart(ast),end:node.end,replacement})
  }
  for(const edit of parts.reverse())rewritten=rewritten.slice(0,edit.start)+edit.replacement+rewritten.slice(edit.end)
  rewritten=rewritten.replaceAll("import('../utils/filehelper')",`import('${ports}')`)
  if(name==='workerpage/uploader.ts'){
   const parsed=ts.createSourceFile(name,rewritten,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
   const functions=new Set(['StartUpload','startUpload','checkFileSize','reloadUploadUrl','checkPreHashAndGetPartlist'])
   rewritten=parsed.statements.filter(node=>ts.isImportDeclaration(node)||ts.isFunctionDeclaration(node)&&functions.has(node.name?.text)).map(node=>node.getText(parsed)).join('\n\n')+`\nimport {creatDirAndReadChildren} from '../ports-placeholder'\n`
   rewritten=rewritten.replace("'../ports-placeholder'",`'${ports}'`)
  }
 }
 const destination=path.join(target,name),snapshot=path.join(app,'native/transfers/snapshots',name+'.source');mkdirSync(path.dirname(destination),{recursive:true});mkdirSync(path.dirname(snapshot),{recursive:true});writeFileSync(destination,rewritten);writeFileSync(snapshot,text)
 manifest.files.push({source:'src/'+name,target:'upstream/'+name,sourceSha256:sha(text),targetSha256:sha(rewritten),adaptation:name==='workerpage/uploader.ts'?'Original file-upload entry and file/hash/reload helpers extracted; folder enumeration uses native queue':name==='utils/dbupload.ts'||name==='aliapi/models.ts'?'Original interfaces/types only; IndexedDB removed':'Original protocol body retained; native-only dependencies injected at imports'})
}
for(const [name,names,outputFile] of [['cloud189/auth.ts',['CLOUD189_VERSION','CLOUD189_PC','CLOUD189_CHANNEL_ID','cloud189ClientSuffix','httpDate','requestPath','cloud189SignatureHeaders'],'cloud189Signing.ts'],['cloud189/dirfilelist.ts',['cloud189FamilyId','cloud189Scope'],'cloud189Scope.ts'],['cloud139/dirfilelist.ts',['apiParentId','cloud139PersonalUrl','cloud139PersonalUrls','cloud139Request'],'cloud139Parent.ts'],['guangya/dirfilelist.ts',['guangyaApiParentId','getGuangyaFileId','isGuangyaDir'],'guangyaModels.ts']]){
 const original=readFileSync(path.join(source,'src',name),'utf8'),ast=ts.createSourceFile(name,original,ts.ScriptTarget.Latest,true)
 const extracted=ast.statements.filter(node=>ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>names.includes(d.name.getText(ast)))).map(node=>node.getText(ast)).join('\n\n')
 const filename=outputFile,text=(name.startsWith('cloud189/')?"import crypto from 'node:crypto'\nimport {HmacSHA1,CLOUD189_DATE_TRANSPORT_HEADER} from '../ports'\n":name.startsWith('guangya/')?'type GuangyaFileItem=Record<string,any>\n':name.startsWith('cloud139/')?"import {getCloud139Token as getToken,getCloud139Host,cloud139Headers} from '../ports'\n":'')+extracted+(name.startsWith('cloud139/')?'\nexport {apiParentId as cloud139ApiParentId,cloud139Request}':'')+'\n'
 mkdirSync(path.join(app,'native/transfers/helpers'),{recursive:true});writeFileSync(path.join(app,'native/transfers/helpers',filename),text)
 mkdirSync(path.join(app,'native/transfers/snapshots',path.dirname(name)),{recursive:true});writeFileSync(path.join(app,'native/transfers/snapshots',name+'.source'),original)
 manifest.files.push({source:'src/'+name,target:'helpers/'+filename,sourceSha256:sha(original),targetSha256:sha(text),adaptation:'Original named pure helpers extracted: '+names.join(', ')})
}
writeFileSync(path.join(app,'native/transfers/upstream.json'),JSON.stringify(manifest,null,2)+'\n')
