// Original Mineradio geometry/typography; Vue owns events and per-owned-track storage.
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {resolve,dirname} from 'node:path'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=resolve(app,'src/features/music/mineradio')
const upstream=JSON.parse(readFileSync(resolve(root,'upstream.json'),'utf8'))
const row=upstream.files.find(r=>r.source==='public/css/index.css'),require=createRequire(import.meta.resolve('vite')),postcss=require('postcss')
const parsed=postcss.parse(readFileSync(resolve(root,row.snapshot),'utf8')),out=postcss.root()
for(const n of parsed.nodes){
  if(n.type!=='rule'||n.nodes?.some(d=>d.important))continue
  const selectors=n.selectors.filter(s=>/^\.lyric-timing-(?:popover|head|song|actions)(?:\b|[\s:.>])/.test(s))
  if(!selectors.length)continue
  const rule=n.clone();rule.selectors=selectors.map(s=>'.mineradio-lyric-timing '+s);out.append(rule)
}
const css='/* Mineradio GPL-3.0-only. Original lyric calibration presentation. */\n'+out.toString()+'\n'
writeFileSync(resolve(root,'timing-upstream.css'),css)
writeFileSync(resolve(root,'timing-upstream.json'),JSON.stringify({project:upstream.project,revision:upstream.revision,files:[row],generated:{path:'timing-upstream.css',sha256:createHash('sha256').update(css).digest('hex')},scope:'Lyric timing popover base CSS only. No provider or account runtime.'},null,2)+'\n')
