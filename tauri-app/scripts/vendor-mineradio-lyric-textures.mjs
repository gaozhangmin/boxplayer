// Original cooperative effect raster builders; scene ownership stays in StageLyrics.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/02-visual/10-lyrics-mask-textures.js','public/js/modules/02-visual/12-lyrics-row-layers.js','public/js/modules/02-visual/09-lyrics-payloads.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const fn=(i,name)=>{const s=sources[i],n=s.ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name);if(!n)throw Error('Missing effect builder '+name);return n.getText(s.ast)}
const names=['applyLyricVerticalEdgeFade','configureLyricTextureSampling','lyricGlowTextureWidthBudget','lyricGlowRasterMetrics','lyricTextureClarityScale','lyricRowTextureWidthBudget','lyricQualityPoolBudgetBytes','lyricQualityMaxResidentRows','lyricQualityTargetMetrics','makeLyricQualityTexture','compactLyricLineMaskTexture','beginLyricReadabilityTextureBuild','drawLyricReadabilityStrokeLines','stepLyricReadabilityTextureBuild','finishLyricReadabilityTextureBuild','makeLyricReadabilityTexture','beginLyricGlowTextureBuild','drawLyricGlowText','drawLyricGlowBlurPass','drawLyricGlowRadialPass','finishLyricGlowTexturePixels','stepLyricGlowTextureBuild','finishLyricGlowTextureBuild','makeLyricGlowTexture']
const functions=names.map(name=>fn(0,name)).join('\n').replaceAll("document.createElement('canvas')","host.createCanvas()").replace('applyStonePrintTexture(ctx, logicalW, logicalH, fontSize, lyricSeededRandom(stoneSeed));','host.stone(ctx, logicalW, logicalH, fontSize, stoneSeed);')
const output=`// Mineradio GPL-3.0-only. Generated original texture raster phases; see lyric-textures-upstream.json.
export function createLyricTextureRuntime(THREE,host){
 const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v)),LYRIC_READABILITY_BUILD_PHASES=4,LYRIC_GLOW_BUILD_PHASES=12;
 const renderer=host.renderer||null,runtimeHardwareProfile=host.profile||null;
 const window={innerWidth:host.viewportWidth||1280,devicePixelRatio:host.pixelRatio||1};
 const lyricFontCss=host.fontCss,lyricFontWeightValue=()=>host.weight,lyricLineHeightFactor=()=>host.lineHeightFactor,lyricEdgeFadeValue=()=>host.edgeFade||0;
 const lyricFillText=host.fill,lyricStrokeText=host.stroke,lyricMeasureTextAtSize=host.measure,lyricMaskStoneSeed=host.seed;
 const fx={lyricTextureClarity:1};
 const lyricRowGlowThreeColor=()=>host.glowColor;
 ${fn(2,'lyricEntryWeight')}
 ${fn(2,'lyricEntryLineOffset')}
 ${functions}
 ${fn(1,'makeLyricBackfaceReadableMaterial')}
 ${fn(1,'makeLyricRowGlowMesh')}
 return {compact:compactLyricLineMaskTexture,quality:makeLyricQualityTexture,target:lyricQualityTargetMetrics,budget:lyricQualityPoolBudgetBytes,maxRows:lyricQualityMaxResidentRows,sampling:configureLyricTextureSampling,raster:lyricGlowRasterMetrics,material:makeLyricBackfaceReadableMaterial,rowGlow:makeLyricRowGlowMesh,
 beginReadability:beginLyricReadabilityTextureBuild,stepReadability:stepLyricReadabilityTextureBuild,finishReadability:finishLyricReadabilityTextureBuild,readability:makeLyricReadabilityTexture,
 beginGlow:beginLyricGlowTextureBuild,stepGlow:stepLyricGlowTextureBuild,finishGlow:finishLyricGlowTextureBuild,glow:makeLyricGlowTexture};
}
`
if(/fetch\(|\/api\/|document\.|localStorage|requestAnimationFrame|setTimeout|AudioContext/.test(output))throw Error('Unexpected host side effect in effect raster')
writeFileSync(resolve(root,'lyric-textures-upstream.js'),output)
const hash=v=>createHash('sha256').update(v).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'lyric-textures-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'lyric-textures-upstream.js',sha256:hash(output)},scope:'Original four-phase readability, twelve-phase glow, raster/width budgets, sampling, backface-readable shader and row glow geometry. Includes original base-raster compaction and bounded high-resolution glyph raster generation. The quality pool and provider runtime are outside this factory.',adaptations:['Canvas creation and font measurement/drawing are host injected; builders otherwise retain original drawing operations.','Actual renderer and optional hardware profile provide sampling/width limits. Host retains material/texture ownership and cancellation. Original stone seed/erosion helpers are supplied through the existing font runtime.','Resolved canonical per-row glow color is supplied by the host, which owns linked/detached palette settings.']},null,2)+'\n')
console.log('Imported original cooperative glyph readability/glow raster and row material/geometry.')
