// Original lyric-local star river. Host owns its group, shared dot texture and frame clock.
import ts from 'typescript'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=resolve(process.argv[2]||resolve(app,'../../../Mineradio-paused')),root=resolve(app,'src/features/music/mineradio')
const path='public/js/modules/02-visual/03-lyrics-star-river.js',text=readFileSync(resolve(source,path),'utf8'),ast=ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const fn=name=>{const n=ast.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name);if(!n)throw Error('Missing star-river function '+name);return n.getText(ast)}
const ensure=fn('ensureLyricStarRiver')
const needle="  geo.setAttribute('depthSeed', new THREE.BufferAttribute(depths, 1));"
if((ensure.match(/Math\.random\(\)/g)||[]).length!==3)throw Error('Changed star river random attributes')
if(!ensure.includes(needle))throw Error('Changed star river attribute initialization')
const output=`// Mineradio GPL-3.0-only. Generated original star-river shaders and response; see lyric-river-upstream.json.
export function createLyricStarRiver(THREE,group,dotTexture,lyricThreeColor,random=Math.random){
 const stageLyrics={group,starRiver:null,starRiverWidth:4.2,starRiverHeight:.58,current:null,palette:{primary:'#a9b8c8',secondary:'#9db8cf',highlight:'#fff0b8'},highBloom:0,beatGlow:0};
 const uniforms={uTime:{value:0},uPixel:{value:1},uBass:{value:0},uBeat:{value:0}},SKULL_PRESET_INDEX=6;
 const clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
 let fx={preset:0,lyricGlow:false,lyricGlowStrength:0,lyricGlowParticles:false};
 ${ensure.replace(needle,needle+'\n  geo.setDrawRange(0, count);').replaceAll('Math.random()','random()')}
 ${fn('disposeLyricStarRiver')}
 ${fn('updateLyricStarRiver')}
 return {get points(){return stageLyrics.starRiver;},update(dt,ctx){
 if(!ctx.enabled){if(stageLyrics.starRiver){stageLyrics.starRiver.visible=false;stageLyrics.starRiver.material.uniforms.uOpacity.value=0;}return;}
 fx={preset:ctx.preset,lyricGlow:ctx.glowEnabled,lyricGlowStrength:ctx.strength,lyricGlowParticles:ctx.particles};
 stageLyrics.current=ctx.current?{userData:{lyric:ctx.current}}:null;
 stageLyrics.highBloom=ctx.light.highBloom;stageLyrics.beatGlow=ctx.light.beatGlow;stageLyrics.palette=ctx.palette;
 uniforms.uTime.value=ctx.time;uniforms.uPixel.value=ctx.pixel;uniforms.uBass.value=ctx.bass;uniforms.uBeat.value=ctx.pulse;
 updateLyricStarRiver(dt);
 },dispose(){disposeLyricStarRiver();stageLyrics.current=null;}};
}
`
if(/fetch\(|\/api\/|document\.|window\.|localStorage|requestAnimationFrame|setTimeout|AudioContext/.test(output))throw Error('Unexpected host runtime in lyric star river')
writeFileSync(resolve(root,'lyric-river-upstream.js'),output)
const hash=value=>createHash('sha256').update(value).digest('hex'),snapshot='source-audit/'+path.replaceAll('/','__')+'.txt'
writeFileSync(resolve(root,snapshot),text)
writeFileSync(resolve(root,'lyric-river-upstream.json'),JSON.stringify({project:'Mineradio-paused',revision:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),files:[{source:path,snapshot,sha256:hash(text)}],generated:{path:'lyric-river-upstream.js',sha256:hash(output)},scope:'Original 420-point lyric-local star river geometry attributes, shaders, motion, text sizing, light response and disposal. No background wallpaper or audio ownership.',adaptations:['Host supplies a sibling group with the same transform as its bounded multi-row lyric group, current text dimensions, canonical palette and shared numeric light/audio frame.','Explicit finite drawRange(0,420) permits attribute-only geometry on the current Three.js renderer; the original shaders and random attributes are unchanged.','Disabled lyric mode hides the river and clears opacity immediately; host owns dot texture lifetime.','The three random attribute draws use an optional host RNG, defaulting to Math.random; deterministic reference tests do not perturb Three.js UUID randomness.','Canonical hex colours use the shared host lyric colour helper with the original luminance floors.']},null,2)+'\n')
console.log('Imported original lyric star-river shaders, geometry and response.')
