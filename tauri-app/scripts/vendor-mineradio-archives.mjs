// Static extraction only: MR2 is a data codec, never a platform/runtime loader.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/07-fx/00-preset-archive-data.js','public/js/modules/00-state/04-fx-defaults.js','public/js/modules/02-visual/04-visual-settings-persistence.js','public/js/modules/02-visual/05-lyrics-fonts-texture.js','public/js/modules/02-visual/08-lyrics-display-modes.js','public/js/modules/00-state/00-core-stores.js','public/js/modules/01-scene/01-orbit-free-camera.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
// JS function declarations are hoisted: the final duplicate definition is authoritative.
const fn=(i,name)=>{const s=sources[i],node=s.ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name).at(-1);if(!node)throw Error('Missing function '+name);return node.getText(s.ast)}
const variable=(i,name)=>{const s=sources[i];for(const n of s.ast.statements)if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(d.name.getText(s.ast)===name)return d.initializer.getText(s.ast);throw Error('Missing variable '+name)}
const declarations=[
 ...['USER_FX_ARCHIVE_SCHEMA','USER_FX_SHARE_PREFIX','USER_FX_SHARE_VERSION','USER_FX_SHARE_CODEC_GZIP','USER_FX_SHARE_CODEC_JSON','USER_FX_SHARE_COMPACT_DELTA','USER_FX_SHARE_COMPACT_FULL','USER_FX_SHARE_KEYS','presetMeta','presetIcons','presetDisplayOrder'].map(name=>`const ${name} = ${variable(0,name)};`),
 `const fxDefaults = ${variable(1,'fxDefaults')};`,
 `const VISUAL_PRESET_SCHEMA = ${variable(5,'VISUAL_PRESET_SCHEMA')};`,
 `const BASE_FOV = ${variable(6,'BASE_FOV')};`,
 ...['STAGE_LYRIC_DISPLAY_MODES','STAGE_LYRIC_TRANSLATION_MODES','STAGE_LYRIC_MOTION_STYLES'].map(name=>`const ${name} = ${variable(4,name)};`)
].join('\n')
const functions=[
 ...['archiveNumber','archiveMode','archiveHasCameraState','archiveHasVisualRotationState','normalizeFxArchiveSnapshot','defaultUserFxArchiveName','normalizeUserFxArchiveName','userFxShareChecksum','bytesToBase64Url','base64UrlToBytes','gzipUserFxShareText','gunzipUserFxShareText','userFxShareBaselineSnapshot','userFxShareValueEqual','compactUserFxArchiveSnapshot','expandUserFxArchiveSnapshot','encodeUserFxArchiveShareCode','extractUserFxShareCode','decodeUserFxArchiveShareCode'].map(name=>fn(0,name)),
 fn(1,'normalizeForegroundFpsMode'),
 ...['clampRange','normalizeCoverResolution','normalizePerformanceBackgroundMode','normalizePerformanceQuality','normalizeLyricTextureClarity','normalizeHexColor','normalizeDesktopLyricsFps'].map(name=>fn(2,name)),
 ...['builtinLyricFontKeyPattern','customLyricFontKey','customLyricFontIdFromKey','customLyricFontRecordForKey','normalizeLyricFontKey'].map(name=>fn(3,name)),
 ...['normalizeLyricDisplayMode','normalizeLyricTranslationMode','normalizeLyricMotionStyle'].map(name=>fn(4,name))
].join('\n\n').replace('if (customLyricFontRecordForKey(value)) return value;', 'if (customLyricFontIdFromKey(value)) return value;')
const output=`// Mineradio GPL-3.0-only. Generated audited data codec; see archives-upstream.json.\nexport function createArchiveCodec() {\nconst userFxArchives = [], customLyricFonts = [];\n${declarations}\n${functions}\nreturn {normalize:normalizeFxArchiveSnapshot,baseline:userFxShareBaselineSnapshot,encode:encodeUserFxArchiveShareCode,decode:decodeUserFxArchiveShareCode,checksum:userFxShareChecksum,keys:USER_FX_SHARE_KEYS,presets:presetMeta,icons:presetIcons,order:presetDisplayOrder};\n}\n`
if(/fetch\(|\/api\/|playQueue|document\.|window\.|localStorage\.|eval\(/.test(output))throw Error('Unexpected runtime dependency in archive codec')
writeFileSync(resolve(root,'archives-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'archives-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'archives-upstream.js',sha256:hash(output)},scope:'Original MR2 codec, canonical key indices, normalized defaults and preset metadata/icons. Data only; no memory elevation, audio providers, wallpaper or camera permission runtime.',adaptations:['Factory isolates shared globals and uses the final duplicate function declarations.','Custom font keys are retained as inert references without registry lookup; no font bytes or loading is imported into the codec.','UI and host config mapping are separately implemented in Vue/TypeScript.']},null,2)+'\n')
console.log('Imported original MR2 codec and preset metadata without application runtime.')
