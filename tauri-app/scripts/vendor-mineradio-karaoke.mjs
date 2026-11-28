// Extract pure lyric parsing/progress only; never import the upstream API runtime.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {resolve,dirname} from 'node:path'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/06-lyrics/00-lyrics-fetch-parse.js','public/js/modules/02-visual/14-stage-lyrics-rendering.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return {path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const fn=(i,name)=>{const s=sources[i],node=s.ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name);if(!node)throw Error('Missing karaoke function '+name);return node.getText(s.ast)}
const output=`// Mineradio GPL-3.0-only. Generated pure karaoke parsing/progress; see karaoke-upstream.json.
${fn(0,'finalizeLyricLineDurations')}
export ${fn(0,'parseYrcText')}
export ${fn(1,'lyricLineHasNativeKaraoke')}
export function createLyricKaraokeRuntime(host){
 let lyricKaraokeMeasureCanvas=null,fx={},audio={duration:0};
 const clampRange=(v,min,max)=>Math.max(min,Math.min(max,v));
 const normalizeLyricFontKey=()=>host.fontKey(),lyricFontWeightValue=()=>host.weight();
 const document={createElement:()=>host.createCanvas()},lyricMeasureTextAtSize=host.measure;
 ${['lyricKaraokeMeasureContext','lyricKaraokeMetricsKey','lyricKaraokeWordRanges','getLyricLineProgress'].map(name=>fn(1,name)).join('\n')}
 return {progress(line,next,now,duration){fx={lyricLetterSpacing:host.letterSpacing()};audio.duration=duration||0;return getLyricLineProgress(line,next,now)},clear(){if(lyricKaraokeMeasureCanvas){lyricKaraokeMeasureCanvas.width=lyricKaraokeMeasureCanvas.height=1;lyricKaraokeMeasureCanvas=null}}};
}
`
if(/fetch\(|apiJson|\/api\/|localStorage|setTimeout|AudioContext/.test(output))throw Error('Excluded runtime in karaoke extraction')
writeFileSync(resolve(root,'karaoke-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return {source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'karaoke-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'karaoke-upstream.js',sha256:hash(output)},scope:'Pure YRC parser, duration finalization and measured native karaoke progress. No platform API, audio URL or playback runtime.',adaptations:['Font identity, weight, spacing, measurement and canvas creation are explicit owner-local host ports.','Font identity includes custom family and font revision to invalidate original per-line width caches.','Duration is an input; measurement canvas can be cleared by owner.']},null,2)+'\n')
console.log('Imported pure Mineradio YRC parsing and measured karaoke progress.')
