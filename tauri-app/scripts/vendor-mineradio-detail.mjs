// GPL-3.0-only reference styles; no platform API, comments, audio or account runtime.
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {resolve,dirname} from 'node:path'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=resolve(app,'src/features/music/mineradio')
const upstream=JSON.parse(readFileSync(resolve(root,'upstream.json'),'utf8'))
const row=upstream.files.find(r=>r.source==='public/css/index.css'),require=createRequire(import.meta.resolve('vite')),postcss=require('postcss')
const detailSource='public/js/modules/05-playback/06-track-detail-lyrics-actions.js'
const detailSnapshot='source-audit/public__js__modules__05-playback__06-track-detail-lyrics-actions.js.txt'
const sourceText=readFileSync(resolve(root,detailSnapshot))
const detailRow={source:detailSource,snapshot:detailSnapshot,sha256:createHash('sha256').update(sourceText).digest('hex')}
const allowed=s=>/^(?:\.modal|\.modal-btn|\.track-detail-modal|\.detail-(?:hero|cover|artist-avatar|title|sub|grid|k|v|chip-row|chip|section|section-head|section-title|section-actions|action-toggle|scroll|empty)|\.artist-song-[\w-]+)(?=$|[\s.:>])/.test(s)&&!/(?:body|html|#|comment|update|login)/.test(s)
function copy(nodes){const out=[];for(const n of nodes||[]){if(n.type==='rule'){
  if(n.nodes?.some(d=>d.type==='decl'&&d.important))continue
  const selectors=n.selectors.filter(allowed);if(selectors.length){const rule=n.clone();rule.selectors=selectors.map(s=>'.mineradio-detail '+s);out.push(rule)}
}else if(n.type==='atrule'&&['media','supports'].includes(n.name)){const children=copy(n.nodes);if(children.length){const rule=n.clone({nodes:[]});rule.append(children);out.push(rule)}}}return out}
const parsed=postcss.parse(readFileSync(resolve(root,row.snapshot),'utf8')),out=postcss.root();out.append(copy(parsed.nodes))
const css='/* Mineradio GPL-3.0-only. Original track, artist and album detail presentation. */\n'+out.toString()+'\n'
writeFileSync(resolve(root,'detail-upstream.css'),css)
writeFileSync(resolve(root,'detail-upstream.json'),JSON.stringify({project:upstream.project,revision:upstream.revision,files:[row,detailRow],generated:{path:'detail-upstream.css',sha256:createHash('sha256').update(css).digest('hex')},scope:'Base detail modal/hero/grid/chips/song-list CSS only. Vue owns local catalog data, source filtering, focus and events. Audited upstream JS is text only, never executed.'},null,2)+'\n')
