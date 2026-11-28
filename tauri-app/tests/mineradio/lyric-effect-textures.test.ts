import {expect,it,vi,afterEach} from 'vitest'
import * as THREE from 'three'
import vm from 'node:vm'
import ts from 'typescript'
import {readFileSync} from 'node:fs'
import {createLyricTextureRuntime,type LyricTextureHost,type LyricEffectMask} from '@/features/music/mineradio/lyric-textures-upstream'
import {createLyricMaskLayout} from '@/features/music/mineradio/lyric-display-upstream'
import {StageLyrics,effectTexture} from '@/features/media/electron/utils/radio/StageLyrics'
afterEach(()=>vi.restoreAllMocks())

// Record full Canvas2D operations and saved state; these tests do not claim GPU pixel acceptance.
function canvases(){
 const logs:unknown[][]=[],createElement=document.createElement.bind(document)
 const make=()=>{
  const log:unknown[]=[],canvas=createElement('canvas');logs.push(log)
  const stack:Record<string,unknown>[]=[]
  const ctx:Record<string,any>={font:'900 128px sans-serif',textAlign:'center',textBaseline:'alphabetic',globalAlpha:1,lineWidth:1,filter:'none',globalCompositeOperation:'source-over',fillStyle:'#000',strokeStyle:'#000'}
  for(const name of['clearRect','fillRect','fillText','strokeText','translate','scale','beginPath','ellipse','fill','rotate','drawImage','setTransform','moveTo','lineTo','stroke'])ctx[name]=(...args:unknown[])=>log.push({name,args:args.map(arg=>arg instanceof HTMLCanvasElement?{width:arg.width,height:arg.height}:arg),state:{font:ctx.font,alpha:ctx.globalAlpha,width:ctx.lineWidth,filter:ctx.filter,operation:ctx.globalCompositeOperation,fill:typeof ctx.fillStyle==='object'?'gradient':ctx.fillStyle,stroke:ctx.strokeStyle}})
  ctx.save=()=>{stack.push(Object.fromEntries(Object.entries(ctx).filter(([,v])=>typeof v!=='function')))}
  ctx.restore=()=>Object.assign(ctx,stack.pop())
  ctx.createImageData=(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)})
  ctx.putImageData=(img:{data:Uint8ClampedArray})=>log.push({image:[...img.data]})
  ctx.measureText=(text:string)=>({width:Array.from(text).length*Number(ctx.font.match(/([\d.]+)px/)?.[1]||128)*.6})
  ctx.createLinearGradient=(...args:unknown[])=>{const stops:unknown[]=[];log.push({gradient:args,stops});return {addColorStop:(...stop:unknown[])=>stops.push(stop)}}
  ctx.createRadialGradient=ctx.createLinearGradient
  Object.defineProperty(canvas,'getContext',{value:()=>ctx})
  return canvas
 }
 return {make,logs}
}
function host(factory:ReturnType<typeof canvases>,profile?:LyricTextureHost['profile'],font:'sans'|'stone-song'='sans'):LyricTextureHost{
 const fontCss=(size:number,weight=900)=>`${weight} ${size}px sans-serif`
 const typography=createLyricMaskLayout({createCanvas:factory.make,createContext:()=>factory.make().getContext('2d')!,fontKey:font,fontCss,letterSpacing:.04,weight:900,lineHeightFactor:1.12,contextSpread:1})
 return {createCanvas:factory.make,fontCss,weight:900,lineHeightFactor:1.12,edgeFade:.5,glowColor:new THREE.Color('#9db8cf'),fill:typography.draw,stroke:typography.stroke,measure:typography.measureText,seed:typography.seed,stone:typography.stone,renderer:{domElement:{width:2500},capabilities:{isWebGL2:true,maxTextureSize:4096,getMaxAnisotropy:()=>12}},profile}
}
function reference(h:LyricTextureHost,font='sans'){
 const base='src/features/music/mineradio/source-audit/public__js__modules__02-visual__'
 const ast=(name:string)=>ts.createSourceFile(name,readFileSync(base+name+'.js.txt','utf8'),ts.ScriptTarget.Latest,true)
 const fonts=ast('05-lyrics-fonts-texture'),mask=ast('10-lyrics-mask-textures'),row=ast('12-lyrics-row-layers'),payload=ast('09-lyrics-payloads')
 const fn=(file:ts.SourceFile,name:string)=>file.statements.filter(ts.isFunctionDeclaration).find(n=>n.name?.text===name)!.getText(file)
 const names=['applyLyricVerticalEdgeFade','configureLyricTextureSampling','lyricGlowTextureWidthBudget','lyricGlowRasterMetrics','lyricStableHash','lyricSeededRandom','lyricMaskStoneSeed','lyricRowTextureWidthBudget','lyricQualityPoolBudgetBytes','lyricQualityMaxResidentRows','lyricQualityTargetMetrics','makeLyricQualityTexture','compactLyricLineMaskTexture','beginLyricReadabilityTextureBuild','drawLyricReadabilityStrokeLines','stepLyricReadabilityTextureBuild','finishLyricReadabilityTextureBuild','makeLyricReadabilityTexture','beginLyricGlowTextureBuild','drawLyricGlowText','drawLyricGlowBlurPass','drawLyricGlowRadialPass','finishLyricGlowTexturePixels','stepLyricGlowTextureBuild','finishLyricGlowTextureBuild','makeLyricGlowTexture']
 return vm.runInNewContext(`const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v)),LYRIC_READABILITY_BUILD_PHASES=4,LYRIC_GLOW_BUILD_PHASES=12,lyricFontWeightValue=()=>host.weight,lyricLineHeightFactor=()=>host.lineHeightFactor,lyricEdgeFadeValue=()=>host.edgeFade||0,lyricFontCss=host.fontCss,lyricFillText=host.fill,lyricStrokeText=host.stroke,lyricMeasureTextAtSize=host.measure,lyricRowGlowThreeColor=()=>host.glowColor,fx={lyricFont:font},normalizeLyricFontKey=v=>v;
 ${fn(fonts,'applyStonePrintTexture')}
 ${names.map(n=>fn(mask,n)).join('\n')}
 ${fn(payload,'lyricEntryWeight')}${fn(payload,'lyricEntryLineOffset')}${fn(row,'makeLyricBackfaceReadableMaterial')}${fn(row,'makeLyricRowGlowMesh')}
 ({beginReadability:beginLyricReadabilityTextureBuild,stepReadability:stepLyricReadabilityTextureBuild,beginGlow:beginLyricGlowTextureBuild,stepGlow:stepLyricGlowTextureBuild,raster:lyricGlowRasterMetrics,rowGlow:makeLyricRowGlowMesh,target:lyricQualityTargetMetrics,quality:makeLyricQualityTexture,compact:compactLyricLineMaskTexture,budget:lyricQualityPoolBudgetBytes,maxRows:lyricQualityMaxResidentRows})`,{THREE,host:h,font,renderer:h.renderer,runtimeHardwareProfile:h.profile,document:{createElement:()=>h.createCanvas()},window:{innerWidth:1280,devicePixelRatio:1}}) as ReturnType<typeof createLyricTextureRuntime>
}
const mask:LyricEffectMask={width:2048,height:384,fontSize:128,lineHeight:143.36,lineY0:238.08,textWidth:600,activeTextWidth:600,lines:['旋转 A😀B'],entries:[{text:'旋转 A😀B',alpha:.8,scale:1,weight:700}],activeLine:0,fitScaleX:.9}
it.each([null,{lowSpec:true},{balancedSpec:true}].flatMap(profile=>[false,true].map(translation=>({profile,translation}))))('matches original 4/12 raster phases, metadata and row geometry for %j',({profile,translation})=>{
 const input={...mask,entries:mask.entries.map(entry=>({...entry,translationLine:translation}))}
 const actual=canvases(),expected=canvases(),h=host(actual,profile),wantHost=host(expected,profile),runtime=createLyricTextureRuntime(THREE,h),original=reference(wantHost)
 const read=runtime.beginReadability(input),wantRead=original.beginReadability(input)
 for(let i=0;i<4;i++){
  expect(runtime.stepReadability(read)).toBe(original.stepReadability(wantRead));expect(read.lastPhase).toBe(wantRead.lastPhase)
  expect(actual.logs).toEqual(expected.logs)
 }
 expect(read.done).toBe(true);expect(read.texture?.anisotropy).toBe(profile?.lowSpec?4:profile?.balancedSpec?8:12)
 const raster=runtime.raster(input);expect(raster).toEqual(original.raster(input))
 const make=(r:typeof runtime)=>r.beginGlow(input.lines[0],raster.fontSize,raster.textWidth,input.lines,raster.lineHeight,input.fitScaleX,input.entries,0,null,raster.scale)
 const glow=make(runtime),wantGlow=make(original)
 for(let i=0;i<12;i++){
  expect(runtime.stepGlow(glow)).toBe(original.stepGlow(wantGlow));expect(glow.lastPhase).toBe(wantGlow.lastPhase)
  expect(actual.logs).toEqual(expected.logs)
 }
 expect(glow.done).toBe(true);expect(glow.texture?.userData).toEqual(wantGlow.texture?.userData)
 expect(glow.texture?.generateMipmaps).toBe(true)
 const row={text:input.lines[0],lineMask:input,lineWorldH:6.1*384/2048,isTranslation:true}
 const built=runtime.rowGlow(row,null,6.1,glow.texture!),want=original.rowGlow(row,null,6.1,wantGlow.texture!)
 expect(built.glow.geometry.parameters).toEqual(want.glow.geometry.parameters)
 expect(built.glowMat.fragmentShader).toBe(want.glowMat.fragmentShader)
 expect(built.glowMat.fragmentShader).toContain('gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y)')
 const fills=actual.logs.flat().filter((op:any)=>op.name==='fillRect') as any[]
 expect(fills.length).toBeGreaterThan(0);expect(fills.every(op=>op.state.operation==='destination-in')).toBe(true)
 for(const item of[built,want]){item.glow.geometry.dispose();item.glowMat.dispose()}
 for(const texture of[read.texture,wantRead.texture,glow.texture,wantGlow.texture])texture?.dispose()
})
it('never exposes an incomplete map and cancels an unfinished row without disposing the shared dot',()=>{
 const factory=canvases()
 vi.spyOn(document,'createElement').mockImplementation(((original=>function(tag:string,...args:any[]){return tag==='canvas'?factory.make():original(tag,...args)})(document.createElement.bind(document))) as any)
 // Use a standalone owner only for shared dot/sun; the row itself does not allocate sun/sparks.
 const owner=new StageLyrics(),shared=owner.sharedTextures(),disposedDot=vi.spyOn(shared.dot,'dispose'),view=new StageLyrics(shared)
 view.rowManaged=true;view.show('构建中的歌词')
 const row=view.rowMetrics()!
 expect(effectTexture(row.readabilityMat)).toBeNull();expect(effectTexture(row.glowMat)).toBeNull()
 expect(view.advanceTextureBuild()).toBe(true)
 expect(effectTexture(row.readabilityMat)).toBeNull()
 const pending=(view as any).current.rowBuild.readability.canvas as HTMLCanvasElement
 view.clear();expect(pending.width).toBe(1);expect(pending.height).toBe(1);expect(view.advanceTextureBuild()).toBe(false);expect(disposedDot).not.toHaveBeenCalled()
 view.dispose();owner.dispose();expect(disposedDot).toHaveBeenCalledOnce()
})

it('commits only complete row textures, retains the live glyph and releases completed maps on clear',()=>{
 const factory=canvases(),original=document.createElement.bind(document)
 vi.spyOn(document,'createElement').mockImplementation(((tag:string,...args:any[])=>tag==='canvas'?factory.make():original(tag,...args)) as any)
 const owner=new StageLyrics(),view=new StageLyrics(owner.sharedTextures());view.rowManaged=true
 view.show('完整光效纹理')
 const row=view.rowMetrics()!,glyph=row.mat.uniforms.uMap.value
 expect(row.readabilityMat).toBeInstanceOf(THREE.ShaderMaterial);expect(row.glowMat).toBeInstanceOf(THREE.ShaderMaterial)
 for(let i=1;i<=16;i++){
  expect(view.advanceTextureBuild()).toBe(true)
  expect(!!effectTexture(row.readabilityMat)).toBe(i>=4)
  expect(!!effectTexture(row.glowMat)).toBe(i>=16)
  expect(row.mat.uniforms.uMap.value).toBe(glyph)
 }
 expect(view.advanceTextureBuild()).toBe(false)
 const read=vi.spyOn(effectTexture(row.readabilityMat)!,'dispose'),glow=vi.spyOn(effectTexture(row.glowMat)!,'dispose')
 view.clear();expect(read).toHaveBeenCalledOnce();expect(glow).toHaveBeenCalledOnce()
 expect(view.advanceTextureBuild()).toBe(false);view.dispose();owner.dispose()
})

it('releases a completed but uncommitted glow texture after row geometry construction fails',()=>{
 const factory=canvases(),original=document.createElement.bind(document)
 vi.spyOn(document,'createElement').mockImplementation(((tag:string,...args:any[])=>tag==='canvas'?factory.make():original(tag,...args)) as any)
 const owner=new StageLyrics(),view=new StageLyrics(owner.sharedTextures());view.rowManaged=true;view.show('中断清理')
 for(let i=0;i<15;i++)view.advanceTextureBuild()
 const job=(view as any).current.rowBuild
 job.runtime.rowGlow=()=>{throw Error('geometry construction failed')}
 expect(()=>view.advanceTextureBuild()).toThrow('geometry construction failed')
 const texture=job.glow.texture as THREE.Texture,disposed=vi.spyOn(texture,'dispose')
 expect(effectTexture(view.rowMetrics()!.glowMat)).toBeNull()
 view.clear();expect(disposed).toHaveBeenCalledOnce();expect((texture.image as HTMLCanvasElement).width).toBe(1)
 view.dispose();owner.dispose()
})

it('requires renderer confirmation, preserves callback binding and rejects lost or stale texture versions',()=>{
 const factory=canvases(),original=document.createElement.bind(document)
 vi.spyOn(document,'createElement').mockImplementation(((tag:string,...args:any[])=>tag==='canvas'?factory.make():original(tag,...args)) as any)
 const owner=new StageLyrics(),texture=new THREE.Texture(),callback=vi.fn(function(this:THREE.Texture,received:THREE.Texture){expect(this).toBe(texture);expect(received).toBe(texture)})
 texture.onUpdate=callback
 let confirm=false,lost=false,throws=false
 const init=vi.fn((t:THREE.Texture)=>{if(throws)throw Error('upload failed');if(confirm)t.onUpdate?.(t)})
 owner.setRenderer({capabilities:{isWebGL2:true},getContext:()=>({isContextLost:()=>lost}),initTexture:init})
 expect(owner.uploadTexture(texture)).toBe(false);expect(texture.onUpdate).toBe(callback)
 confirm=true;expect(owner.uploadTexture(texture)).toBe(true);expect(callback).toHaveBeenCalledOnce()
 confirm=false;expect(owner.uploadTexture(texture)).toBe(true)
 texture.needsUpdate=true;expect(owner.uploadTexture(texture)).toBe(false)
 confirm=true;expect(owner.uploadTexture(texture)).toBe(true)
 lost=true;const attempts=init.mock.calls.length;expect(owner.uploadTexture(texture)).toBe(false);expect(init).toHaveBeenCalledTimes(attempts)
 lost=false;confirm=false;expect(owner.uploadTexture(texture)).toBe(false)
 throws=true;expect(()=>owner.uploadTexture(texture)).toThrow('upload failed');expect(texture.onUpdate).toBe(callback)
 owner.dispose();texture.dispose()
})

it.each(['sans','stone-song'] as const)('retains original compaction, logical metrics and high-resolution %s raster without scaling layout twice',font=>{
 const actual=canvases(),expected=canvases(),h=host(actual,null,font),wantHost=host(expected,null,font),runtime=createLyricTextureRuntime(THREE,h),original=reference(wantHost,font)
 const make=(factory:ReturnType<typeof canvases>):LyricEffectMask&{texture:THREE.CanvasTexture}=>{const canvas=factory.make();canvas.width=4096;canvas.height=384;const texture=new THREE.CanvasTexture(canvas);return {...mask,width:4096,texture,textHeight:128}}
 const input=make(actual),want=make(expected),old=input.texture,oldWant=want.texture
 runtime.compact(input);original.compact(want)
 expect(input.width).toBe(want.width);expect(input.height).toBe(want.height);expect(input.logicalWidth).toBe(4096)
 expect(input.logicalFontSize).toBe(want.logicalFontSize);expect(input.rasterScale).toBe(want.rasterScale)
 expect((old.image as HTMLCanvasElement).width).toBe(1);expect(old.userData.__mineradioDisposed).toBe(true)
 expect(actual.logs).toEqual(expected.logs)
 for(const tier of[1,2,3,4]){
  expect(runtime.target(input,tier)).toEqual(original.target(want,tier));expect(runtime.budget(tier)).toBe(original.budget(tier))
  const built=runtime.quality(input,tier),target=original.quality(want,tier)
  expect(built&&{tier:built.tier,width:built.width,height:built.height,bytes:built.bytes,key:built.key}).toEqual(target&&{tier:target.tier,width:target.width,height:target.height,bytes:target.bytes,key:target.key})
  expect(actual.logs).toEqual(expected.logs)
  built?.texture.dispose();target?.texture.dispose()
 }
 input.texture.dispose();want.texture.dispose();oldWant.dispose()
})

it('keeps the translation stone seed identical between the actual base glyph and high-quality raster',()=>{
 const factory=canvases(),original=document.createElement.bind(document)
 vi.spyOn(document,'createElement').mockImplementation(((tag:string,...args:any[])=>tag==='canvas'?factory.make():original(tag,...args)) as any)
 const owner=new StageLyrics(),view=new StageLyrics(owner.sharedTextures());view.rowManaged=true;view.translationRow=true;view.config={...view.config,fontKey:'stone-song'}
 const make=vi.spyOn(view as any,'makeLyricTexture')
 view.show('译文石印')
 const glyph=make.mock.results[0].value,base=view.rowMetrics()!.mask as LyricEffectMask
 expect(glyph.layout.entries[0].translationLine).toBe(true)
 expect(base.stoneSeed).toBe(glyph.runtime.seed(glyph.layout.lines,glyph.layout.entries,glyph.layout.fontSize))
 const built=view.buildQuality(4)!
 expect(built.key.endsWith('|'+base.stoneSeed)).toBe(true)
 built.texture.dispose();view.dispose();owner.dispose()
})
