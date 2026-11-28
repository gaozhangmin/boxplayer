// Copy selected, dependency-audited presentation functions. Do not evaluate shared-global source.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/02-visual/08-lyrics-display-modes.js','public/js/modules/02-visual/09-lyrics-payloads.js','public/js/modules/02-visual/14-stage-lyrics-rendering.js','public/js/modules/06-lyrics/00-lyrics-fetch-parse.js','public/js/modules/00-state/04-fx-defaults.js','public/js/modules/02-visual/10-lyrics-mask-textures.js','public/js/modules/02-visual/05-lyrics-fonts-texture.js','public/index.html','public/js/modules/02-visual/04-visual-settings-persistence.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const fn=(index,name)=>{const {ast}=sources[index];const node=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);if(!node)throw Error('Missing upstream function '+name);return node.getText(ast)}
const names=['lyricDisplayMode','lyricTranslationMode','lyricMotionStyle','lyricCustomLineCount','lyricContextOpacity','lyricContextSpread','lyricTranslationGap','lyricTranslationScale','lyricTranslationOpacity','lyricEdgeFade','lyricMotionSoftness','lyricGlitchIntensity','lyricGlitchSlice','lyricGlitchChroma','lyricGlitchRate','lyricGlitchJitter','lyricGlitchCameraBind','lyricVerticalFloat','lyricLiveViewportFit','lyricTextureClarity','lyricContextHighQuality','lyricBackdropAdapt','coverBackdropAdapt','lyricBackgroundAdapt']
let defaultsNode
for(const stmt of sources[4].ast.statements)if(ts.isVariableStatement(stmt))for(const d of stmt.declarationList.declarations)if(d.name.getText()==='fxDefaults')defaultsNode=d.initializer
if(!defaultsNode||!ts.isObjectLiteralExpression(defaultsNode))throw Error('Unreviewed defaults declaration')
const literals=defaultsNode.properties.filter(p=>ts.isPropertyAssignment(p)&&names.includes(p.name.getText())).map(p=>{if(!ts.isStringLiteral(p.initializer)&&!ts.isNumericLiteral(p.initializer)&&![ts.SyntaxKind.TrueKeyword,ts.SyntaxKind.FalseKeyword].includes(p.initializer.kind))throw Error('Nonliteral default');return p.getText(sources[4].ast)})
if(literals.length!==names.length)throw Error('Missing lyric defaults')
const selected=[fn(1,'normalizeStageLyricText'),fn(3,'isNoLyricText'),fn(3,'normalizeLyricTranslationText'),fn(2,'lyricLineDisplayTextAt'),fn(2,'lyricLineTranslationTextAt'),fn(2,'stageLyricContextEntry'),fn(2,'makeStageLyricTranslationEntry'),fn(2,'applyLyricTranslationModeToEntries')].join('\n\n')
const layoutNames=['beginLyricMaskLayoutBuild','lyricMaskLayoutCacheKey','measureLyricMaskLayoutBaseEntry','scaledLyricMaskLayoutWidth','finishLyricMaskLayoutBuild','finalizeLyricMaskLayoutBuild','stepLyricMaskLayoutBuild','measureLyricMaskLayout'];
const layoutFunctions=layoutNames.map(name=>fn(5,name)).join('\n\n').replace("var measureCanvas = document.createElement('canvas');\n  var ctx = measureCanvas.getContext('2d');","var ctx = host.createContext();");
const typographyFunctions=['measureTextWithLetterSpacing','lyricMeasureText','lyricMeasureTextAtSize','drawTextWithLetterSpacing','lyricFillText','lyricStrokeText'].map(name=>fn(6,name)).join('\n\n');
const lineLimit=sources[0].ast.statements.filter(ts.isVariableStatement).flatMap(s=>[...s.declarationList.declarations]).find(d=>d.name.getText()==='STAGE_LYRIC_MAX_LINES')?.initializer;
if(!lineLimit||!ts.isNumericLiteral(lineLimit))throw Error('Unreviewed original lyric line limit');
const stoneFunctions=['lyricStableHash','lyricSeededRandom','lyricMaskStoneSeed'].map(name=>fn(5,name)).join('\n\n')+'\n'+fn(6,'applyStonePrintTexture').replace("document.createElement('canvas')",'host.createCanvas()');
const layoutRuntime=`export function createLyricMaskLayout(host) {
const clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
const STAGE_LYRIC_MAX_LINES=${lineLimit.getText(sources[0].ast)};
const fx={lyricFont:host.fontKey||'sans'};
const normalizeLyricFontKey=normalizeBuiltinLyricFont;
const renderer={capabilities:{maxTextureSize:host.maxTextureSize||4096}};
const normalizeStageLyricPayload=input=>input;
const lyricEntryWeight=entry=>entry?.weight==null?host.weight:clampRange(Number(entry.weight),500,900);
const lyricFontCss=host.fontCss;
const lyricLetterSpacingPx=size=>clampRange(Number(host.letterSpacing)||0,-.04,.18)*Math.max(1,size||1);
const lyricMeasuredCharacterWidth=(ctx,char)=>ctx.measureText(char).width;
${typographyFunctions}
const lyricLineHeightFactor=()=>host.lineHeightFactor,lyricContextSpreadValue=()=>host.contextSpread;
${layoutFunctions}
${stoneFunctions}
return {seed:lyricMaskStoneSeed,stone(ctx,w,h,size,seed){applyStonePrintTexture(ctx,w,h,size,lyricSeededRandom(seed));},measure:measureLyricMaskLayout,draw:lyricFillText,stroke:lyricStrokeText,measureText:lyricMeasureTextAtSize,texture(ctx,layout){
const seed=lyricMaskStoneSeed(layout.lines,layout.entries,layout.fontSize);
applyStonePrintTexture(ctx,layout.canvasWidth,layout.canvasHeight,layout.fontSize,lyricSeededRandom(seed));
}};
}\n`;
const qualityOptions=[...sources[7].text.matchAll(/<button type="button" data-lyric-texture-clarity="(\d)"[\s\S]*?title="([^"]*)"[^>]*><span>([^<]+)<\/span><small>([^<]+)<\/small><\/button>/g)].map(([,value,title,label,detail])=>({value:Number(value),title,label,detail}));
if(qualityOptions.length!==4)throw Error('Changed texture clarity buttons');
const fontOptions=[...sources[7].text.matchAll(/data-font="([^"]+)"[^>]*>([^<]+)<\/button>/g)].map(([,value,label])=>({value,label}));
if(fontOptions.length!==12)throw Error('Unreviewed builtin font buttons');
const fontRuntime=`${fn(6,'builtinLyricFontKeyPattern')}
export const builtinLyricFontOptions=${JSON.stringify(fontOptions)};
export const lyricTextureQualityOptions=${JSON.stringify(qualityOptions)};
export function normalizeBuiltinLyricFont(value,fallback='sans'){return typeof value==='string'&&builtinLyricFontKeyPattern().test(value)?value:fallback;}
export function createBuiltinLyricFontRuntime(font,weight=900){
const fx={lyricFont:font,lyricWeight:weight};
const clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
const customLyricFontRecordForKey=()=>null;
${['quotedCssFontFamily','normalizeLyricFontKey','lyricFontStackForKey','lyricFontWeightValue'].map(name=>fn(6,name)).join('\n\n')}
return {stack:()=>lyricFontStackForKey(fx.lyricFont),weight:lyricFontWeightValue};
}\n`;
const output=`// Mineradio GPL-3.0-only. Generated reviewed presentation only; see lyric-display-upstream.json.\nexport const lyricPresentationDefaults = {\n${literals.join(',\n')}\n}\nexport function createLyricDisplayRuntime(fx, lyricsLines = [], lyricsHasNativeKaraoke = false) {\nconst fxDefaults = lyricPresentationDefaults;\nconst lyricsTranslationLines = lyricsLines.filter(line=>line.translation);\nconst clampRange = (value,min,max)=>Math.max(min,Math.min(max,value));\n${sources[0].text}\n${selected}\nreturn { offsets:()=>lyricDisplayOffsetsForMode(fx.lyricDisplayMode),lineCount:()=>lyricDisplayLineCountForMode(fx.lyricDisplayMode),motion:lyricMotionProfile,context:stageLyricContextEntry,translate:applyLyricTranslationModeToEntries,virtual:lyricPrimaryVirtualIndex,edgeFade:lyricEdgeFadeValue,spread:lyricContextSpreadValue,rowFunctions:()=>({normalizeLyricDisplayMode,normalizeLyricTranslationMode,lyricTranslationLayoutActive,lyricTranslationVisualGapValue,lyricTranslationOpacityValue,lyricPrimarySlotStepValue,lyricPrimaryVirtualIndex,lyricTranslationVirtualIndex,lyricDisplayOffsetsForMode,lyricContextSpreadValue,lyricTranslationGapValue,lyricTranslationScaleValue}) };\n}\n${layoutRuntime}\n${fontRuntime}\n${fn(8,'normalizeLyricTextureClarity').replace('function normalizeLyricTextureClarity','export function normalizeLyricTextureClarity').replace('{','{\n const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v));').replaceAll('fxDefaults.lyricTextureClarity','lyricPresentationDefaults.lyricTextureClarity')}`
if(/fetch\(|\/api\/|playQueue|currentIdx|document\.|window\./.test(output))throw Error('Unexpected runtime dependency in presentation import')
writeFileSync(resolve(root,'lyric-display-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'lyric-display-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'lyric-display-upstream.js',sha256:hash(output)},scope:'Original display offsets, motion profiles, translation virtual layout and row presentation; selected functions only. No provider lyrics fetch or audio runtime imported.',adaptations:['Mask layout functions are extracted unchanged except canvas measurement context injection; payload, typography and renderer budget are explicit host parameters. Original text measurement and letter-spacing drawing are extracted too; character cache is hostless direct measurement. Host retains texture ownership.','Stone-print erosion and deterministic text/weight/scale seed are extracted; scratch canvas creation is host-injected. It runs only for stone-song and uses destination-out on the existing glyph mask.','Builtin font stacks/weight and original 12 font button labels are extracted; custom font registry is excluded from this builtin factory.','Shared globals are explicit factory parameters; return interface is typed separately.','Only literal lyric presentation defaults are retained; wallpaper defaults excluded.']},null,2)+'\n')
console.log('Imported original lyric display/motion/translation functions and defaults.')
