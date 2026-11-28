// Original quality pool, idle scheduling and atomic replacement with explicit host ports.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/02-visual/12-lyrics-row-layers.js','public/js/modules/02-visual/03-lyrics-star-river.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const fn=(i,name)=>{const s=sources[i],n=s.ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name);if(!n)throw Error('Missing quality function '+name);return n.getText(s.ast)}
const declarations=sources[0].ast.statements.filter(ts.isFunctionDeclaration)
const start=declarations.findIndex(n=>n.name?.text==='lyricQualityNowMs'),end=declarations.findIndex(n=>n.name?.text==='finalizeLyricQualitySelectionFrame')
if(start<0||end<start)throw Error('Changed quality function span')
const state=sources[0].ast.statements.find(n=>ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(sources[0].ast)==='lyricQualityState'))
if(!state)throw Error('Missing quality pool state')
let functions=declarations.slice(start,end+1).map(n=>n.getText(sources[0].ast)).join('\n')
functions=functions.replace('var built = makeLyricQualityTexture(row.lineMask, job.tier);','var built = host.build(row, job.tier);')
functions=functions.replace('  if (row.qualityPendingTexture) {\n    var previous = row.qualityTexture;', '  if ((row.qualityPendingTexture || row.qualityTexture) && !host.upload(row.qualityPendingTexture || row.qualityTexture)) return false;\n  if (row.qualityPendingTexture) {\n    var previous = row.qualityTexture;')
const output=`// Mineradio GPL-3.0-only. Generated quality pool; see lyric-quality-upstream.json.
export function createLyricQualityRuntime(host){
 const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v)),window={},performance={now:host.now};
 const navigator={scheduling:{isInputPending:()=>host.inputPending?host.inputPending():false}};
 const setTimeout=host.setTimeout,clearTimeout=host.clearTimeout,requestIdleCallback=host.requestIdleCallback,cancelIdleCallback=host.cancelIdleCallback;
 const lyricTextureClarityScale=host.tier,lyricQualityPoolBudgetBytes=host.budget,lyricQualityMaxResidentRows=host.maxRows,lyricQualityTargetMetrics=host.target,isProgressDragPreviewActive=host.preview,consumeLyricRenderUploadFrameBudget=host.consume;
 ${state.getText(sources[0].ast)}
 ${fn(1,'disposeOwnedLyricTexture')}
 ${functions}
 return {tier:host.tier,begin:beginLyricQualitySelectionFrame,register:registerLyricQualityCandidates,registerCommit:registerLyricQualityCommitCandidate,finalize:finalizeLyricQualitySelectionFrame,release:releaseLyricRowQuality,commit:commitLyricRowQuality,currentMap:lyricQualityCurrentMap,invalid:invalidateLyricQualityTextures,disposeOwner:disposeLyricQualityOwner,
 deferred:()=>lyricQualityState.deferFinalize,
 keepFallback(row,until){discardLyricRowPendingQuality(row);if(row.qualityTexture)row.qualityFallbackUntil=Math.max(Number(row.qualityFallbackUntil)||0,until);},
 stats(){updateLyricQualityStats(host.tier());return {...window.__mineradioLyricQualityStats};},
 clear(){invalidateLyricQualityTextures('clear-stage-lyrics',{release:true});beginLyricQualitySelectionFrame(false);}};
}
`
if(/fetch\(|\/api\/|document\.|localStorage|AudioContext|globalThis\./.test(output))throw Error('Unexpected quality runtime dependency')
writeFileSync(resolve(root,'lyric-quality-upstream.js'),output)
const hash=v=>createHash('sha256').update(v).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'lyric-quality-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'lyric-quality-upstream.js',sha256:hash(output)},scope:'Original byte/row pool selection, idle queue and generations, transition fallback, invalidation, disposal and atomic texture replacement.',adaptations:['Scheduling, time, input/preview, raster metrics and per-row font-aware builds are explicit host ports.','Original window diagnostic writes target an owner-local object rather than global window.','Atomic replacement requires host renderer upload confirmation before changing the material map; the host supplies the shared frame budget.','Bounded retiring rows retain an existing committed fallback through their exit interval; their private owner releases it afterward.']},null,2)+'\n')
console.log('Imported original lyric quality pool, idle scheduling and replacement.')
