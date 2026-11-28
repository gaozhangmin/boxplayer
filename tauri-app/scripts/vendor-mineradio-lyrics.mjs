// Statically extract presentation code; never evaluate the upstream shared-global runtime.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {resolve,dirname} from 'node:path'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused'))
const root=resolve(app,'src/features/music/mineradio')
const path='public/js/modules/02-visual/11-lyrics-shaders.js'
const text=readFileSync(resolve(source,path),'utf8')
const ast=ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const fn=name=>ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name)
const material=fn('makeLyricShaderMaterial')
const properties=new Map()
function walk(node){if(ts.isPropertyAssignment(node)&&ts.isIdentifier(node.name))properties.set(node.name.text,node.initializer);ts.forEachChild(node,walk)}
walk(material)
function literal(node){if(!ts.isStringLiteral(node))throw Error('Expected string literal');return node.text}
const vertex=literal(properties.get('vertexShader'))
const frag=properties.get('fragmentShader')
if(!ts.isCallExpression(frag)||!ts.isPropertyAccessExpression(frag.expression)||frag.expression.name.text!=='join'||!ts.isArrayLiteralExpression(frag.expression.expression)||literal(frag.arguments[0])!=='\n')throw Error('Unreviewed fragment structure')
const fragment=frag.expression.expression.elements.map(literal).join('\n')
// Retain the original drawing body; caching moves to the owning StageLyrics instance.
const bloom=fn('getLyricSunBloomTexture').body.getText(ast).slice(1,-1)
 .replace('  if (lyricSunBloomTexture) return lyricSunBloomTexture;','')
 .replace("canvas.getContext('2d');","canvas.getContext('2d')!;")
 .replace('lyricSunBloomTexture = new THREE.CanvasTexture(canvas);','const texture = new THREE.CanvasTexture(canvas);')
 .replaceAll('lyricSunBloomTexture','texture')
const output='// Generated from Mineradio (GPL-3.0-only). See lyrics-upstream.json and LICENSE.\nimport * as THREE from \'three\'\n\n'+
 'export const lyricVertexShader = '+JSON.stringify(vertex)+'\n'+
 'export const lyricFragmentShader = '+JSON.stringify(fragment)+'\n\n'+
 'export function createLyricSunBloomTexture(): THREE.CanvasTexture {'+bloom+'}\n'
writeFileSync(resolve(root,'lyrics-upstream.ts'),output)
const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt'
writeFileSync(resolve(root,snapshot),text)
const hash=value=>createHash('sha256').update(value).digest('hex')
writeFileSync(resolve(root,'lyrics-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files:[{source:path,snapshot,sha256:hash(text)}],generated:{path:'lyrics-upstream.ts',sha256:hash(output)},scope:'Exact GLSL strings and original sun-bloom drawing; material uniforms adapted explicitly to BoxPlayer. No provider or playback runtime.',adaptations:['Sun texture cache is owned/disposed by StageLyrics; strict canvas context typing.','GLSL literals extracted with TypeScript AST, never eval.']},null,2)+'\n')
console.log('Imported original lyric GLSL and sun-bloom drawing with provenance.')
