// Vendor the original page's Google Fonts families from pinned Fontsource packages.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..')
if(!process.argv[2])throw Error('Pass an isolated Fontsource package directory; never install into shared dependencies')
const source=resolve(process.argv[2],'node_modules/@fontsource'),target='public/assets/@mineradio/fonts'
const definitions=[['cinzel-decorative','5.3.0',[700,900]],['inter','5.3.0',[200,300,400,500,600,700]],['jetbrains-mono','5.3.0',[400,500,600,700]],['noto-sans-sc','5.3.1',[400,500,700,900]],['unifrakturcook','5.3.0',[700]]]
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const files=new Map(),packages=[];let css='/* Local OFL-1.1 fonts for Mineradio music. Generated; see font-assets.json. */\n'
mkdirSync(resolve(app,target),{recursive:true})
for(const [name,version,weights] of definitions){
 const folder=resolve(source,name),pkg=JSON.parse(readFileSync(resolve(folder,'package.json'),'utf8'))
 if(pkg.version!==version||pkg.license!=='OFL-1.1')throw Error('Unreviewed font package '+name)
 const license=readFileSync(resolve(folder,'LICENSE')),licenseTarget=`${target}/${name}-LICENSE.txt`
 writeFileSync(resolve(app,licenseTarget),license);files.set(licenseTarget,{path:licenseTarget,sha256:hash(license)})
 packages.push({name:pkg.name,version,weights,license:'OFL-1.1',licensePath:licenseTarget})
 for(const weight of weights){
  let sheet=readFileSync(resolve(folder,`${weight}.css`),'utf8')
  sheet=sheet.replace(/src:\s*url\(\.\/files\/([a-z0-9-]+\.woff2)\) format\('woff2'\)[^;]*;/g,(_,filename)=>{
   const path=`${target}/${filename}`,bytes=readFileSync(resolve(folder,'files',filename))
   if(bytes.toString('ascii',0,4)!=='wOF2')throw Error('Invalid WOFF2 '+filename)
   copyFileSync(resolve(folder,'files',filename),resolve(app,path));files.set(path,{path,sha256:hash(bytes),bytes:bytes.length})
   return `src: url('/assets/@mineradio/fonts/${filename}') format('woff2');`
  })
  if(/url\((?!'\/assets\/@mineradio\/fonts\/)/.test(sheet))throw Error('Unexpected external font URL')
  css+=sheet+'\n'
 }
}
const cssPath='src/features/music/mineradio/fonts.css'
writeFileSync(resolve(app,cssPath),css)
writeFileSync(resolve(app,'src/features/music/mineradio/font-assets.json'),JSON.stringify({packages,files:[...files.values()],css:{path:cssPath,sha256:hash(css)},scope:'Original five Google Fonts families and weights, served locally. System fallback stacks remain; no font tracking, remote CSS, custom-font import or audio runtime.'},null,2)+'\n')
console.log(`Vendored ${files.size} font/license files; ${[...files.values()].reduce((n,f)=>n+(f.bytes||0),0)} WOFF2 bytes.`)
