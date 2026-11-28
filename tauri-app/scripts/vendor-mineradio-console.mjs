// Reviewed CSS only; all events and data bindings are rewritten in Vue.
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {resolve,dirname} from 'node:path'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=resolve(app,'src/features/music/mineradio')
const upstream=JSON.parse(readFileSync(resolve(root,'upstream.json'),'utf8'))
const row=upstream.files.find(r=>r.source==='public/css/index.css')
const require=createRequire(import.meta.resolve('vite')),postcss=require('postcss')
const source=postcss.parse(readFileSync(resolve(root,row.snapshot),'utf8'))
const allowed=s=>/(?:#fx-panel\b|\.fx-(?:head|title|sub|fold|slider|font-grid|seg|mini-btn|section|actions|toolbar|search|tabs|category|color)[\w-]*\b|\.preset-(?:grid|card)\b|\.user-archive[\w-]*\b|\.lyric-texture-quality-seg\b|\.lyric-color-(?:row|picker)\b|\.sonic-audio-(?:monitor|meter)[\w-]*\b|#sonic-audio-monitor-(?:label|canvas)\b)/.test(s)&&!/(?:wallpaper|body\.|html\.|#(?:we-|desktop-|cache-))/.test(s)
function copy(nodes){const result=[];for(const n of nodes||[]){if(n.type==='rule'){const selectors=n.selectors.filter(allowed).map(s=>(s.includes('#fx-panel')?s.replaceAll('#fx-panel','.mineradio-visual-console'):'.mineradio-visual-console '+s).replaceAll('#sonic-audio-monitor-label','.sonic-audio-monitor-label').replaceAll('#sonic-audio-monitor-canvas','.sonic-audio-monitor-canvas'));if(selectors.length){const r=n.clone();r.selectors=selectors;result.push(r)}}else if(n.type==='atrule'&&['media','supports'].includes(n.name)){const children=copy(n.nodes);if(children.length){const r=n.clone({nodes:[]});r.append(children);result.push(r)}}}return result}
const result=postcss.root();result.append(copy(source.nodes))
const css='/* Mineradio GPL-3.0-only. Generated scoped visual-console rules. */\n'+result.toString()+'\n'
writeFileSync(resolve(root,'console-upstream.css'),css)
writeFileSync(resolve(root,'console-upstream.json'),JSON.stringify({project:upstream.project,revision:upstream.revision,files:[row],generated:{path:'console-upstream.css',sha256:createHash('sha256').update(css).digest('hex')},scope:'Original console styling; Vue events replace upstream global handlers. No platform audio, wallpaper or clock runtime.'},null,2)+'\n')
console.log('Imported scoped Mineradio visual console CSS.')
