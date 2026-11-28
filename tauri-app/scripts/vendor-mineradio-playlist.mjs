// Keep the reference's playlist cards/inline-detail styling; Vue owns all events and data.
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {resolve,dirname} from 'node:path'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=resolve(app,'src/features/music/mineradio'),upstream=JSON.parse(readFileSync(resolve(root,'upstream.json'),'utf8'))
const row=upstream.files.find(r=>r.source==='public/css/index.css'),require=createRequire(import.meta.resolve('vite')),postcss=require('postcss')
const parsed=postcss.parse(readFileSync(resolve(root,row.snapshot),'utf8'))
const allowed=s=>/^(?:\.pl-(?:card|name|sub|inline-detail|built-in-placeholder|detail[\w-]*))(?:\b|[\s:.#>])/.test(s)&&!/(?:body|html|#|netease|spotify|qishui|kugou|\.qq)/.test(s)
function copy(nodes){const out=[];for(const n of nodes||[]){if(n.type==='rule'){
// Saved global glass/black appearance profiles overwrite the original base rules.
// The Vue host supplies app/stage theme variables instead of executing those profiles.
if(n.nodes?.some(d=>d.type==='decl'&&d.important))continue
const selected=n.selectors.filter(allowed);if(selected.length){const rule=n.clone();rule.selectors=selected.map(s=>'.mineradio-playlist-catalog '+s);out.push(rule)}}else if(n.type==='atrule'&&['media','supports'].includes(n.name)){const children=copy(n.nodes);if(children.length){const rule=n.clone({nodes:[]});rule.append(children);out.push(rule)}}}return out}
const result=postcss.root();result.append(copy(parsed.nodes))
const css='/* Mineradio GPL-3.0-only. Original playlist card/detail rules, scoped to Vue. */\n'+result.toString()+'\n'
writeFileSync(resolve(root,'playlist-upstream.css'),css)
writeFileSync(resolve(root,'playlist-upstream.json'),JSON.stringify({project:upstream.project,revision:upstream.revision,files:[row],generated:{path:'playlist-upstream.css',sha256:createHash('sha256').update(css).digest('hex')},scope:'Playlist cards and inline detail CSS only. Vue rewrites events, owned-source filtering, persistence and virtual rows; no provider/audio/wallpaper runtime.'},null,2)+'\n')
console.log('Imported scoped original playlist card/detail CSS')
