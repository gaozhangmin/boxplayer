import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {resolve,dirname} from 'node:path'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const root=resolve(app,'src/features/music/mineradio')
const manifests=['upstream.json','lyrics-upstream.json','karaoke-upstream.json','console-upstream.json','lyric-display-upstream.json','lyric-glow-upstream.json','lyric-river-upstream.json','lyric-motion-upstream.json','lyric-layout-upstream.json','lyric-rows-upstream.json','lyric-textures-upstream.json','lyric-quality-upstream.json','archives-upstream.json','cover-upstream.json','audio-visual-upstream.json','shelf-upstream.json','sonic-upstream.json','sonic-audio-upstream.json','playlist-upstream.json','timing-upstream.json','detail-upstream.json'].map(path=>JSON.parse(readFileSync(resolve(root,path),'utf8')))
for (const manifest of manifests) {
const hash=value=>createHash('sha256').update(value).digest('hex')
for(const row of manifest.files)if(hash(readFileSync(resolve(root,row.snapshot)))!==row.sha256)throw Error('Changed Mineradio snapshot: '+row.source)
for(const row of manifest.assets||[])if(hash(readFileSync(resolve(app,row.target)))!==row.sha256)throw Error('Changed Mineradio asset: '+row.target)
if(process.argv.includes('--live')){
 const source=resolve(app,'../../../Mineradio-paused')
 for(const row of manifest.files)if(hash(readFileSync(resolve(source,row.source)))!==row.sha256)throw Error('Designated Mineradio source changed: '+row.source)
 for(const row of manifest.assets||[])if(hash(readFileSync(resolve(source,row.source)))!==row.sha256)throw Error('Designated Mineradio asset changed: '+row.source)
}
if(hash(readFileSync(resolve(root,manifest.generated.path)))!==manifest.generated.sha256)throw Error('Unreviewed generated Mineradio presentation change')
}
const presentation=readFileSync(resolve(root,'MineradioMusicHome.vue'),'utf8')
if(/<iframe|onclick=|daily-review-time|home-hero|\/api\/(?:song|qq|kugou|qishui|spotify)|playSearchResult|queueSearchResult/.test(presentation))throw Error('Excluded Mineradio runtime or wallpaper/clock entered presentation')
console.log(`Verified ${manifests.reduce((n,m)=>n+m.files.length,0)} Mineradio source snapshots and generated home/lyric presentation; owned-source Vue presentation.`)

const fontAssets=JSON.parse(readFileSync(resolve(root,'font-assets.json'),'utf8'))
const fontHash=value=>createHash('sha256').update(value).digest('hex')
for(const row of [...fontAssets.files,fontAssets.css])if(fontHash(readFileSync(resolve(app,row.path)))!==row.sha256)throw Error('Changed bundled font asset: '+row.path)
const fontCss=readFileSync(resolve(app,fontAssets.css.path),'utf8')
if(/https?:|@import/.test(fontCss))throw Error('External font resource entered music presentation')
console.log(`Verified ${fontAssets.files.length} local font/license assets and font CSS.`)
