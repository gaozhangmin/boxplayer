// Personal non-commercial visual only. This derivative is NOT covered by the main GPL grant.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(app,'../../../Mineradio-paused'),root=resolve(app,'src/features/music/mineradio')
const path='public/sonic-topography-preset.js',text=readFileSync(resolve(source,path),'utf8'),ast=ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const expression=ast.statements.find(ts.isExpressionStatement)?.expression
const call=expression && (ts.isParenthesizedExpression(expression)?expression.expression:expression)
const factory=call&&ts.isCallExpression(call)&&ts.isParenthesizedExpression(call.expression)?call.expression.expression:null
if(!factory||!ts.isFunctionExpression(factory))throw Error('Changed Sonic module wrapper')
const statements=factory.body.statements
const assignment=statements.at(-1)
if(!assignment?.getText(ast).startsWith('global.MineradioSonicTopography ='))throw Error('Changed Sonic export')
const body=statements.slice(0,-1).map(s=>s.getText(ast)).join('\n')
const cameraPath='public/js/modules/01-scene/01-orbit-free-camera.js',cameraText=readFileSync(resolve(source,cameraPath),'utf8'),cameraAst=ts.createSourceFile(cameraPath,cameraText,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
let baseline
for(const n of cameraAst.statements)if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(d.name.getText()==='SONIC_ORBIT_BASELINE')baseline=d.initializer.getText(cameraAst)
if(!baseline)throw Error('Missing original Sonic camera baseline')
const output=`// Personal non-commercial use only. See SONIC-LICENSE and sonic-upstream.json.\nexport function createSonicTopography(THREE,stageLyrics={}) {\nconst global={stageLyrics},particles=undefined,orbit={rotating:false};\n${body}\nreturn {...${assignment.expression.right.getText(ast)},cameraBaseline:${baseline}};\n}\n`
if(/fetch\(|localStorage|document\.|window\.|\/api\//.test(output))throw Error('Unexpected non-visual runtime')
writeFileSync(resolve(root,'sonic-upstream.js'),output)
const defsPath='public/js/modules/00-state/04-fx-defaults.js',defsText=readFileSync(resolve(source,defsPath),'utf8'),defsAst=ts.createSourceFile(defsPath,defsText,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const defaults={}
for(const n of defsAst.statements)if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(d.name.getText()==='fxDefaults')for(const p of d.initializer.properties)if(p.name?.getText().startsWith('sonicGround')){
 const v=p.initializer;defaults[p.name.getText()]=ts.isStringLiteral(v)?v.text:ts.isNumericLiteral(v)?Number(v.text):v.kind===ts.SyntaxKind.TrueKeyword
}
const settings=`// Original Mineradio literal visual defaults; GPL-3.0-only.\nexport const sonicGroundDefaults=${JSON.stringify(defaults,null,2)}\nexport type SonicGroundSettings=typeof sonicGroundDefaults\nexport function normalizeSonicGround(value:Partial<SonicGroundSettings>):SonicGroundSettings {\nreturn Object.fromEntries(Object.entries(sonicGroundDefaults).map(([key,fallback])=>{\nconst raw=value[key as keyof SonicGroundSettings];let next:unknown=fallback;\nif(typeof fallback==='number' && raw != null && Number.isFinite(Number(raw))) next=Math.max(0,Math.min(100,Number(raw)));\nif(typeof fallback==='boolean' && typeof raw==='boolean')next=raw;\nif(typeof fallback==='string' && typeof raw==='string' && (key==='sonicGroundColorMode'?['cover','custom'].includes(raw):/^#[0-9a-f]{6}$/i.test(raw)))next=raw;\nreturn [key,next]})) as SonicGroundSettings\n}\n`
writeFileSync(resolve(root,'sonicSettings.ts'),settings)
const hash=v=>createHash('sha256').update(v).digest('hex')
const files=[{path,text},{path:defsPath,text:defsText},{path:cameraPath,text:cameraText}].map(s=>{const snapshot='source-audit/'+s.path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),s.text);return{source:s.path,snapshot,sha256:hash(s.text)}})
writeFileSync(resolve(root,'sonic-upstream.json'),JSON.stringify({files,generated:{path:'sonic-upstream.js',sha256:hash(output)},license:'Non-Commercial Learning License; yin-yizhen/sonic-topography 1.1.1 at 3ff303e',licenseSource:'https://raw.githubusercontent.com/yin-yizhen/sonic-topography/3ff303e/LICENSE',authorization:'User explicitly limited this task to personal non-commercial running, 2026-11-15. No commercial permission asserted.',scope:'Original terrain GLSL, floating blocks, ripple, meteors and trails. Explicit THREE/palette/scene/audio/rotation inputs; no React/player/provider/iframe runtime.'},null,2)+'\n')
console.log('Imported personal non-commercial Sonic visual factory')
