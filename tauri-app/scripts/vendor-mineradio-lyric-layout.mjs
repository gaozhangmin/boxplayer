// Original lyric root positioning/camera lock in original world units; host owns the camera.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const paths=['public/js/modules/02-visual/02-lyrics-state-layout.js','public/js/modules/02-visual/14-stage-lyrics-rendering.js','public/js/modules/02-visual/01-float-skull-backcover.js','public/js/modules/01-scene/03-focus-cinema-camera.js']
const sources=paths.map(path=>{const text=readFileSync(resolve(source,path),'utf8');return{path,text,ast:ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)}})
const fn=(i,name)=>{const s=sources[i],n=s.ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name);if(!n)throw Error('Missing lyric layout function '+name);return n.getText(s.ast)}
const variable=(i,name)=>{const s=sources[i];for(const n of s.ast.statements)if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(d.name.getText(s.ast)===name)return d.initializer.getText(s.ast);throw Error('Missing lyric layout state '+name)}
const vectors=['lyricCameraDir','lyricCameraRight','lyricCameraUp','lyricCameraTarget','lyricLayoutBase','lyricLayoutTarget','lyricCoverWorldPos','lyricCoverWorldQuat','lyricBaseQuat','lyricTiltEuler','lyricTiltQuat','lyricTargetQuat','LYRIC_CAMERA_LOCK_MAX_SCALE'].map(name=>`const ${name}=${variable(0,name)};`).join('\n')
const mouth=['skullLyricMouthLocal','skullLyricMouthTarget','skullLyricMouthForward','skullLyricMouthQuat','skullLyricReadableQuat'].map(name=>`const ${name}=${variable(2,name)};`).join('\n')
const update=fn(1,'updateStageLyrics3D'),a=update.indexOf('  var layoutScale ='),b=update.indexOf('  function tickMesh',a)
if(a<0||b<a)throw Error('Changed lyric root layout block')
let layout=update.slice(a,b)
const replacements=[
 ['  var wallpaperLyricLock = shouldUseWallpaperLyricCameraLock();\n',''],
 ['  var wallpaperShelfLyrics = wallpaperLyricLock && shouldDimWallpaperForShelf();\n',''],
 [' && !wallpaperLyricLock',''],
 ['  var lockBaseDistance = wallpaperShelfLyrics ? 5.58 : 4.85;','  var lockBaseDistance = 4.85;'],
 ['(fx.lyricCameraLock || wallpaperLyricLock)','fx.lyricCameraLock'],
 ['var lockPosEase = wallpaperLyricLock ? (wallpaperShelfLyrics ? 0.42 : 0.34) : 0.24;','var lockPosEase = 0.24;'],
 ['var lockQuatEase = wallpaperLyricLock ? (wallpaperShelfLyrics ? 0.44 : 0.36) : 0.22;','var lockQuatEase = 0.22;']
]
const excludedStart=layout.indexOf('  if (wallpaperLyricLock) {'),excludedEnd=layout.indexOf('if (!skullMouthLyrics && shelfLyricAvoid',excludedStart)
if(excludedStart<0||excludedEnd<excludedStart)throw Error('Changed excluded wallpaper branch')
layout=layout.slice(0,excludedStart)+'  '+layout.slice(excludedEnd)
for(const [before,after]of replacements){if(!layout.includes(before))throw Error('Changed wallpaper exclusion '+before);layout=layout.replace(before,after)}
const output=`// Mineradio GPL-3.0-only. Generated lyric root layout; see lyric-layout-upstream.json.
export function createLyricLayout(THREE,group){
 const stageLyrics={group,current:null,outgoing:[],lockFitScale:1,snapCameraLockFrames:0};
 const camera=new THREE.PerspectiveCamera(),coverRef=new THREE.Object3D(),skullRef=new THREE.Object3D(),unitScale=new THREE.Matrix4();coverRef.matrixAutoUpdate=skullRef.matrixAutoUpdate=false;
 let particles=null,skullParticleGroup=null,fx={},shelfFrame={},lastLocked=false,lastWorldScale=1;
 const orbit={centerLocked:false,recentering:false},shelfHoverCue={value:0},SKULL_PRESET_INDEX=6;
 let shelfVisibility=0,shelfPinnedOpen=false,innerWidth=1,innerHeight=1;
 const shelfManager={getMode:()=>shelfFrame.mode,hasOpenContent:()=>shelfFrame.open},shelfAlwaysVisible=()=>shelfFrame.presence==='always';
 const clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
 ${vectors}
 ${mouth}
 ${['setStageLyricViewBasisFromCameraOrQuaternion','applyStageLyricLayoutOffset','stageLyricTargetQuaternion','getStageLyricLockBounds','lyricCameraLockFit'].map(name=>fn(0,name)).join('\n')}
 ${['shouldOffsetLyricsForShelfDetail','shouldAvoidStageLyricsForShelf'].map(name=>fn(3,name)).join('\n')}
 function anchor(owner,target){if(!owner)return null;owner.updateWorldMatrix(true,false);target.matrix.copy(owner.matrixWorld).premultiply(unitScale);target.visible=owner.visible;target.updateMatrixWorld(true);return target;}
 return {step(ctx){
 const worldScale=ctx.worldScale||1;group.position.divideScalar(lastWorldScale);group.scale.divideScalar(lastWorldScale);unitScale.makeScale(1/worldScale,1/worldScale,1/worldScale);
 camera.copy(ctx.camera);camera.position.divideScalar(worldScale);camera.updateMatrixWorld(true);
 particles=anchor(ctx.cover,coverRef);skullParticleGroup=anchor(ctx.skull,skullRef);
 fx={preset:ctx.preset,lyricScale:ctx.scale,lyricOffsetX:ctx.x,lyricOffsetY:ctx.y,lyricOffsetZ:ctx.z,lyricTiltX:ctx.tiltX,lyricTiltY:ctx.tiltY,lyricCameraLock:ctx.lock,lyricDisplayMode:ctx.displayMode,lyricTranslationMode:ctx.translationMode};
 shelfFrame=ctx.shelf;shelfVisibility=shelfFrame.visibility||0;shelfHoverCue.value=shelfFrame.hover||0;shelfPinnedOpen=!!shelfFrame.pinned;
 orbit.centerLocked=!!ctx.edgeGuard;innerWidth=ctx.width||1;innerHeight=ctx.height||1;
 stageLyrics.current=ctx.bounds?{userData:{lyric:{textWorldW:ctx.bounds.w,textWorldH:ctx.bounds.h}},scale:{x:1,y:1}}:null;
 if((ctx.lock&&!lastLocked)||ctx.snap)stageLyrics.snapCameraLockFrames=Math.max(stageLyrics.snapCameraLockFrames,ctx.snap||8);lastLocked=ctx.lock;
 const sonicLyricPreset=ctx.preset===7,normalizeLyricDisplayMode=value=>value||'cinema',normalizeLyricTranslationMode=value=>value||'multi';
 ${layout}
 const value={locked:!!cameraLockedLyrics,skullMouth:skullMouthLyrics,fit:stageLyrics.lockFitScale};
 group.position.multiplyScalar(worldScale);group.scale.multiplyScalar(worldScale);lastWorldScale=worldScale;
 return value;
 }};
}
`
if(/wallpaper|fetch\(|\/api\/|document\.|window\.|localStorage|requestAnimationFrame|setTimeout|AudioContext/.test(output))throw Error('Excluded runtime entered lyric layout')
writeFileSync(resolve(root,'lyric-layout-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex')
const files=sources.map(({path,text})=>{const snapshot='source-audit/'+path.replaceAll('/','__')+'.txt';writeFileSync(resolve(root,snapshot),text);return{source:path,snapshot,sha256:hash(text)}})
writeFileSync(resolve(root,'lyric-layout-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files,generated:{path:'lyric-layout-upstream.js',sha256:hash(output)},scope:'Original lyric root position, local basis/tilt, camera-lock fit/easing/snap, shelf avoidance and skull-mouth anchor. Host camera is read-only.',adaptations:['Wallpaper lyric lock and shelf branches are excluded; preset 5 uses the ordinary lyric layout.','Camera and cover/skull anchors are copied into original world units, then the result is returned to the Tauri world scale.','Host supplies actual bounded glyph union bounds, shelf open/presence/hover and optional edge guard.','Enabling camera lock requests the original eight-frame snap. Frequency titles use a separate unlocked layout owner.']},null,2)+'\n')
console.log('Imported original lyric camera lock, fit, shelf avoidance and skull anchor.')
