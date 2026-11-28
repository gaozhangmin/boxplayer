// Select only pure shelf settings. Provider content/loading and global scene runtime stay excluded.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(app,'../../../Mineradio-paused'),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/02-visual/04-visual-settings-persistence.js','public/js/modules/00-state/04-fx-defaults.js','public/js/modules/07-fx/00-preset-archive-data.js','public/index.html']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const fn=name=>sources[0].ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name).getText(sources[0].ast)
const names=[...sources[2].text.matchAll(/(shelf(?:Detail|Summon|Camera(?:Enter|Exit))\w+): archiveNumber\(raw, '[^']+', fxDefaults\.[^,]+, ([^,]+), ([^)]+)\)/g)].map(m=>({key:m[1],min:Number(m[2]),max:Number(m[3])}))
if(names.length!==20)throw Error('Changed shelf setting contract')
const defaults={}
for(const n of sources[1].ast.statements)if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(d.name.getText()==='fxDefaults')for(const p of d.initializer.properties)if(names.some(n=>n.key===p.name?.getText()))defaults[p.name.getText()]=Number(p.initializer.getText())
const output=`// Mineradio GPL-3.0-only. Generated pure settings; see shelf-upstream.json.\nexport const shelfPresentationDefaults=${JSON.stringify(defaults,null,2)};\nexport const shelfPresentationBounds=${JSON.stringify(Object.fromEntries(names.map(n=>[n.key,[n.min,n.max]])),null,2)};\nexport function createShelfSettings(fx){const fxDefaults=shelfPresentationDefaults;const clampRange=(v,min,max)=>Math.max(min,Math.min(max,v));\n${['normalizedShelfNumber','shelfDetailSettings','shelfSummonSettings','durationEaseFactor'].map(fn).join('\n')}\nreturn {detail:shelfDetailSettings(),summon:shelfSummonSettings(),ease:durationEaseFactor};}\n`
writeFileSync(resolve(root,'shelf-upstream.js'),output)
writeFileSync(resolve(root,'shelf-upstream.d.ts'),`export interface ShelfPresentationSettings {\n${names.map(n=>`${n.key}:number`).join('\n')}\n}\nexport const shelfPresentationDefaults:ShelfPresentationSettings\nexport const shelfPresentationBounds:Record<keyof ShelfPresentationSettings,[number,number]>\nexport function createShelfSettings(fx:Partial<ShelfPresentationSettings>):{detail:{x:number;y:number;z:number;scale:number;rx:number;ry:number;rowGap:number;openDuration:number;closeDuration:number;rowDuration:number;intro:number;parallax:number};summon:{openDuration:number;closeDuration:number;slide:number;stagger:number;scale:number;parallax:number;cameraEnterSpeed:number;cameraExitSpeed:number};ease:(seconds:number,dt:number)=>number}\n`)
const hash=t=>createHash('sha256').update(t).digest('hex')
const files=sources.map(s=>{const snapshot='source-audit/'+s.path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),s.text);return{source:s.path,snapshot,sha256:hash(s.text)}})
writeFileSync(resolve(root,'shelf-upstream.json'),JSON.stringify({files,generated:{path:'shelf-upstream.js',sha256:hash(output)},scope:'Pure original detail/summon settings, defaults and easing only. No provider or audio runtime.'},null,2)+'\n')
console.log('Imported 20 original shelf presentation settings')
