/**
 * StageLyrics — 3D lyrics mesh generator and animator.
 * Renders canvas-based lyric textures onto Three.js planes with
 * glow / sun bloom / spark particles / readability backing.
 * Ported from Mineradio's buildLyricMesh / updateStageLyrics3D.
 */

import {createLyricDisplayRuntime,createLyricMaskLayout,lyricPresentationDefaults,type LyricMotionProfile,type BuiltinLyricFont} from '@/features/music/mineradio/lyric-display-upstream'
import * as THREE from 'three'
import { createLyricMaterial,lyricColor } from '@/features/music/mineradio/lyricMaterial'
import {lyricRowLogicalWorldWidth} from '@/features/music/mineradio/lyric-rows-upstream'
import {createLyricTextureRuntime,type LyricTextureBuild,type LyricEffectMask,type LyricTextureRenderer,type LyricEffectMaterial,type LyricTextureHost} from '@/features/music/mineradio/lyric-textures-upstream'
import {LyricGlyphBounds} from '@/features/music/mineradio/LyricGlyphBounds'
import {createLyricMotionRuntime} from '@/features/music/mineradio/lyric-motion-upstream'
import {createLyricGlowRuntime,type LyricGlowFrame} from '@/features/music/mineradio/lyric-glow-upstream'
import { createLyricSunBloomTexture } from '@/features/music/mineradio/lyrics-upstream'
import { clamp01 } from './beatUtils'
import type { LyricLine } from '../musicMetadata'
import type { RealtimeBeatState } from './RealtimeBeatEngine'

export interface StageLyricConfig {
  fontFamily: string
  fontKey?: BuiltinLyricFont
  fontRevision?: number
  fontSize: number
  fontWeight: string
  primaryColor: string
  highlightColor: string
  glowColor: string
  sparkColor: string
  lineHeightFactor: number
  letterSpacing: number
  glowStrength: number
  beatGlowEnabled: boolean
  glowParticles: boolean
  cameraLock: boolean
  verticalFloat?: boolean
  singleLine?: boolean
  motion?: LyricMotionProfile
}

type ShelfDetailProfile = 'normal' | 'skull'

const SHELF_DETAIL_PROFILES: Record<ShelfDetailProfile, { text: number; glow: number; readability: number; order: number }> = {
  normal: { text: 0.38, glow: 0.18, readability: 0.42, order: 24 },
  skull: { text: 0.3, glow: 0.12, readability: 0.3, order: 20 },
}

const DEFAULT_CONFIG: StageLyricConfig = {
  fontFamily: "'Noto Sans SC', 'PingFang SC', sans-serif",
  fontSize: 42,
  fontWeight: '900',
  primaryColor: '#a9b8c8',
  highlightColor: '#fff0b8',
  glowColor: '#9db8cf',
  sparkColor: '#fff7d2',
  lineHeightFactor: 1.12,
  letterSpacing: 0,
  glowStrength: 0.28,
  beatGlowEnabled: true,
  glowParticles: false,
  cameraLock: false,
}

interface LyricMesh {
  group: THREE.Group
  textMesh: THREE.Mesh
  glowMesh: THREE.Mesh
  sunMesh?: THREE.Mesh
  sparks?: THREE.Points
  readabilityMesh: THREE.Mesh
  textMat: THREE.ShaderMaterial
  glowMat: LyricEffectMaterial
  sunMat?: THREE.MeshBasicMaterial
  sparkMat?: THREE.ShaderMaterial
  readabilityMat: LyricEffectMaterial
  lineWorldStep:number
  textWorldW: number
  textWorldH: number
  worldW: number
  worldH: number
  age: number
  state: 'in' | 'out'
  baseSparks?: Float32Array
  baseMask?:LyricEffectMask
  textureRuntime?:ReturnType<typeof createLyricTextureRuntime>
  rowBuild?:{runtime:ReturnType<typeof createLyricTextureRuntime>;mask:LyricEffectMask;text:string;readability:LyricTextureBuild|null;glow:LyricTextureBuild|null}
  targetProgress: number
}

export function effectTexture(material:LyricEffectMaterial):THREE.Texture|null{return material instanceof THREE.ShaderMaterial?material.uniforms.uMap.value:material.map}
export function getEffectOpacity(material:LyricEffectMaterial):number{return material instanceof THREE.ShaderMaterial?material.uniforms.uOpacity.value:material.opacity}
export function setEffectOpacity(material:LyricEffectMaterial,value:number){if(material instanceof THREE.ShaderMaterial)material.uniforms.uOpacity.value=value;else material.opacity=value}

export interface SharedLyricTextures {dot:THREE.Texture;sun:THREE.Texture;clock:{value:number};environment:{renderer:LyricTextureRenderer|null}}
const defaultMotion = createLyricDisplayRuntime(lyricPresentationDefaults).motion()

export class StageLyrics {
  group: THREE.Group
  private current: LyricMesh | null = null
  private outgoing: LyricMesh[] = []
  private dotTexture: THREE.Texture | null = null
  config: StageLyricConfig = { ...DEFAULT_CONFIG }

  /** Beat-derived glow values, updated externally from RealtimeBeatEngine. */
  beatGlow = 0
  highBloom = 0
  glowFollowX = 0
  glowFollowY = 0
  shelfDetailMix = 0
  shelfDetailProfile: ShelfDetailProfile = 'normal'

  opacity = 1
  activeMix = 1
  transitionLineStep=0
  rowManaged=false
  translationRow=false
  private ownsTextures: boolean
  private clock: {value:number}
  private environment:{renderer:LyricTextureRenderer|null}
  private metricRuntime:ReturnType<typeof createLyricTextureRuntime>|undefined
  private uploadedVersions=new WeakMap<THREE.Texture,number>()
  private glowRuntime=createLyricGlowRuntime()
  private motionRuntime=createLyricMotionRuntime()
  private glyphBounds=new LyricGlyphBounds()
  private glowPalette:{key:string;glow:THREE.Color;sun:THREE.Color;hot:THREE.Color}|null=null

  constructor(shared?: SharedLyricTextures) {
    this.group = new THREE.Group()
    this.group.renderOrder = 38
    this.ownsTextures = !shared
    this.clock = shared?.clock || {value:0}
    this.environment=shared?.environment||{renderer:null}
    this.dotTexture = shared?.dot || this.makeDotTexture()
    this.sunBloomTex = shared?.sun || null
  }

  sharedTextures(): SharedLyricTextures { return {dot:this.dotTexture!,sun:this.getSunBloomTexture(),clock:this.clock,environment:this.environment} }
  setRenderer(renderer:LyricTextureRenderer|null){this.environment.renderer=renderer;this.metricRuntime=undefined;this.invalidateUploads()}
  invalidateUploads(){this.uploadedVersions=new WeakMap()}
  uploadTexture(texture:THREE.Texture|null):boolean {
    const renderer=this.environment.renderer
    if(!texture||!renderer?.initTexture)return false
    const lost=()=>renderer.getContext?.().isContextLost?.()===true
    if(lost()){this.invalidateUploads();return false}
    const previous=texture.onUpdate
    let confirmed=false
    texture.onUpdate=updated=>{confirmed=true;previous?.call(texture,updated)}
    try{renderer.initTexture(texture)}finally{texture.onUpdate=previous}
    if(lost()){this.invalidateUploads();return false}
    if(confirmed)this.uploadedVersions.set(texture,texture.version)
    return this.uploadedVersions.get(texture)===texture.version
  }
  advanceTime(dt:number) { this.clock.value += Math.max(0,dt) }
  textMeshes(): THREE.Mesh[] { return this.current ? [this.current.textMesh] : [] }
  glyphMeshes(){return [this.current?.textMesh,...this.outgoing.map(mesh=>mesh.textMesh)].filter((mesh):mesh is THREE.Mesh=>!!mesh)}
  layoutBounds(){return this.glyphBounds.measure(this.group,this.glyphMeshes())}
  rowMetrics(){const mesh=this.current;if(!mesh)return null;const image=mesh.textMat.uniforms.uMap.value.image as HTMLCanvasElement;return{baseStep:mesh.lineWorldStep,worldW:mesh.worldW,mask:mesh.baseMask||{width:image.width,textWidth:mesh.textWorldW/mesh.worldW*image.width,activeTextWidth:mesh.textWorldW/mesh.worldW*image.width},mesh:mesh.textMesh,mat:mesh.textMat,seed:mesh.group.userData.floatSeed||0,glow:mesh.glowMesh,glowMat:mesh.glowMat,readability:mesh.readabilityMesh,readabilityMat:mesh.readabilityMat}}
  currentDimensions(){const data=this.current;return data?{textWorldW:data.textWorldW,textWorldH:data.textWorldH,worldW:data.worldW,worldH:data.worldH}:null}

  // ─── canvas helpers ──────────────────────────────────────

  private makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')!
    return [canvas, ctx]
  }

  private makeDotTexture(): THREE.Texture {
    const [c, ctx] = this.makeCanvas(64, 64)
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 16)
    g.addColorStop(0, 'rgba(255,255,255,0.9)')
    g.addColorStop(0.5, 'rgba(255,255,255,0.2)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 64)
    const t = new THREE.CanvasTexture(c)
    t.needsUpdate = true
    return t
  }

  private createTypography(){
    return createLyricMaskLayout({createContext:()=>document.createElement('canvas').getContext('2d')!,createCanvas:()=>document.createElement('canvas'),fontKey:this.config.fontKey,fontCss:(size,weight=Number(this.config.fontWeight))=>`${weight} ${size}px ${this.config.fontFamily}`,letterSpacing:this.config.letterSpacing,weight:Number(this.config.fontWeight),lineHeightFactor:this.config.lineHeightFactor,contextSpread:1,maxTextureSize:this.environment.renderer?.capabilities?.maxTextureSize||4096})
  }
  measureKaraokeText(ctx:CanvasRenderingContext2D,text:string,size:number,weight:number){return this.createTypography().measureText(ctx,text,size,weight)}
  private createTextureRuntime(typography:ReturnType<StageLyrics['createTypography']>){
    const host:LyricTextureHost={createCanvas:()=>document.createElement('canvas'),renderer:this.environment.renderer,fontCss:(size,weight=Number(this.config.fontWeight))=>`${weight} ${size}px ${this.config.fontFamily}`,weight:Number(this.config.fontWeight),lineHeightFactor:this.config.lineHeightFactor,glowColor:lyricColor(this.config.glowColor,this.translationRow ? .34 : .40),fill:typography.draw,stroke:typography.stroke,measure:typography.measureText,seed:typography.seed,stone:typography.stone}
    return createLyricTextureRuntime(THREE,host)
  }
  private qualityMetricsRuntime(){return this.metricRuntime??=this.createTextureRuntime(this.createTypography())}
  qualityTarget(mask:Partial<LyricEffectMask>,tier:number){return this.qualityMetricsRuntime().target(mask,tier)}
  qualityBudget(tier:number){return this.qualityMetricsRuntime().budget(tier)}
  qualityMaxRows(){return this.qualityMetricsRuntime().maxRows()}
  buildQuality(tier:number){const mesh=this.current;return mesh?.textureRuntime&&mesh.baseMask?mesh.textureRuntime.quality(mesh.baseMask,tier):null}

  // ─── lyric texture ──────────────────────────────────────

  private makeLyricTexture(text: string) {
    const fontCss=(size:number,weight=Number(this.config.fontWeight))=>`${weight} ${size}px ${this.config.fontFamily}`
    const runtime=this.createTypography()
    const layout=runtime.measure({entries:text.split('\n').map(text=>({text,alpha:1,scale:1,translationLine:this.translationRow})),activeLine:0})
    const {canvasWidth:w,canvasHeight:h,fontSize:size,lineHeight,fitScaleX,lineY0,lines,textWidth:maxW}=layout
    const [canvas,ctx]=this.makeCanvas(w,h)
    ctx.clearRect(0,0,w,h);ctx.fillStyle='#fff';ctx.textBaseline='alphabetic';ctx.textAlign='center'
    ctx.font=fontCss(size)
    for(let row=0;row<lines.length;row++){
      if(fitScaleX<1){
        ctx.save();ctx.translate(w/2,0);ctx.scale(fitScaleX,1)
        runtime.draw(ctx,lines[row],0,lineY0+row*lineHeight,size);ctx.restore()
      }else runtime.draw(ctx,lines[row],w/2,lineY0+row*lineHeight,size)
    }
    runtime.texture(ctx,layout)
    const pad=(w-maxW)/2
    return {canvas,w,h,maxW,pad,lines:lines.length,lineHeight,textHeight:layout.textHeight,
      layout,runtime,
      minY:1-(lineY0+(lines.length-1)*lineHeight+size*.24)/h,maxY:1-(lineY0-size*.84)/h}
  }

  // ─── lyric shader material ─────────────────────────────────

  // ─── build lyric mesh ──────────────────────────────────────

  show(text: string, progress = 0) {
    this.clearCurrent()
    const { canvas, w, h, maxW, pad, lines, lineHeight, textHeight, minY, maxY,layout,runtime } = this.makeLyricTexture(text)
    const tex = new THREE.CanvasTexture(canvas)
    tex.needsUpdate = true

    const worldW = lyricRowLogicalWorldWidth({width:w},6.1)
    const worldH = worldW * (h / w)
    const textWorldW = worldW * (maxW / w)
    const textWorldH = worldH * textHeight / h
    const lineWorldStep=Math.max(.20,Math.min(.94,worldH*lineHeight/Math.max(1,h)))

    const group = new THREE.Group()
    group.renderOrder = 42
    if(!this.rowManaged)this.motionRuntime.prepare(group,{lineStep:this.transitionLineStep,singleLine:!!this.config.singleLine,motion:this.config.motion||defaultMotion})
    if(!this.rowManaged&&!this.config.singleLine)group.position.y+=(group.userData.enterDirection||0)*lineWorldStep

    // Text plane
    const textGeo = new THREE.PlaneGeometry(worldW, worldH)
    const textMat = createLyricMaterial({ texture: tex, textMin: pad / w, textMax: (pad + maxW) / w,
      primary: this.config.primaryColor, highlight: this.config.highlightColor, glow: this.config.glowColor, motion: this.config.motion || defaultMotion, clock: this.clock })
    const textMesh = new THREE.Mesh(textGeo, textMat)
    textMesh.userData.lyricUvBounds = {minY,maxY}
    textMesh.renderOrder = 43
    group.add(textMesh)

    const mask:LyricEffectMask={width:w,height:h,fontSize:layout.fontSize,lineHeight,lineY0:layout.lineY0,textWidth:maxW,activeTextWidth:layout.activeTextWidth,lines:layout.lines,entries:layout.entries.map(entry=>({...entry,translationLine:this.translationRow})),activeLine:0,fitScaleX:layout.fitScaleX}
    const effectRuntime=this.rowManaged?this.createTextureRuntime(runtime):null
    if(effectRuntime){
      tex.userData.__mineradioLyricOwned=true;effectRuntime.sampling(tex)
      mask.texture=tex;mask.textHeight=textHeight;mask.stoneSeed=runtime.seed(mask.lines,mask.entries,mask.fontSize)
      effectRuntime.compact(mask);textMat.uniforms.uMap.value=mask.texture
    }
    // Row textures are built cooperatively; no opaque placeholder is painted.
    const glowGeo = new THREE.PlaneGeometry(this.rowManaged?1:worldW*1.1,this.rowManaged?1:worldH*1.06)
    const glowMat:LyricEffectMaterial=effectRuntime?effectRuntime.material({map:null,opacity:0,blending:THREE.AdditiveBlending,color:lyricColor(this.config.glowColor,this.translationRow ? .34 : .40)}):new THREE.MeshBasicMaterial({map:this.makeGlowTexture(canvas,w,h,maxW,lines,lineHeight),transparent:true,opacity:0,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending,color:new THREE.Color(this.config.glowColor),side:THREE.DoubleSide})
    const glowMesh=new THREE.Mesh(glowGeo,glowMat)
    glowMesh.renderOrder=41;glowMesh.visible=!effectRuntime;group.add(glowMesh)

    // Sun bloom (additive)
    let sunMesh:THREE.Mesh|undefined,sunMat:THREE.MeshBasicMaterial|undefined
    if(!this.rowManaged){
    const sunWorldW = Math.max(textWorldW + worldH * 1.1, textWorldW * 1.18)
    const sunWorldH = Math.max(worldH, worldH + textWorldW * 0.07)
    const sunGeo = new THREE.PlaneGeometry(sunWorldW, sunWorldH)
    sunMat = new THREE.MeshBasicMaterial({
      map: this.getSunBloomTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      color: new THREE.Color(this.config.glowColor),
      side: THREE.DoubleSide,
    })
    sunMesh = new THREE.Mesh(sunGeo, sunMat)
    sunMesh.renderOrder = 40
    sunMesh.scale.set(0.78, 0.58, 1)
    group.add(sunMesh)
    }

    // Original row material mirrors the back face so rotated text remains readable.
    const readabilityMat:LyricEffectMaterial=effectRuntime?effectRuntime.material({map:null,opacity:0,color:0xffffff}):new THREE.MeshBasicMaterial({map:this.makeReadabilityTexture(canvas,w,h),transparent:true,opacity:0,depthWrite:false,depthTest:false,side:THREE.DoubleSide})
    const readabilityMesh=new THREE.Mesh(textGeo.clone(),readabilityMat)
    readabilityMesh.renderOrder=42;readabilityMesh.position.set(0,0,-.012);readabilityMesh.visible=!effectRuntime;group.add(readabilityMesh)

    // Sparks
    let sparks:THREE.Points|undefined,sparkMat:THREE.ShaderMaterial|undefined,baseSparks:Float32Array|undefined
    if(!this.rowManaged){
    const sparkCount = 64
    const pgeo = new THREE.BufferGeometry()
    const ppos = new Float32Array(sparkCount * 3)
    const pseed = new Float32Array(sparkCount)
    for (let i = 0; i < sparkCount; i++) {
      const angle = Math.random() * Math.PI * 2
      const rx = textWorldW * 0.6
      const ry = worldH * 0.5
      ppos[i * 3] = Math.cos(angle) * rx + (Math.random() - 0.5) * textWorldW * 0.12
      ppos[i * 3 + 1] = Math.sin(angle) * ry + (Math.random() - 0.5) * worldH * 0.14
      ppos[i * 3 + 2] = (Math.random() - 0.5) * 0.24
      pseed[i] = Math.random() * 1000
    }
    pgeo.setAttribute('position', new THREE.BufferAttribute(ppos, 3))
    pgeo.setAttribute('seed', new THREE.BufferAttribute(pseed, 1))
    sparkMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.dotTexture },
        uSize: { value: 0.052 },
        uOpacity: { value: 0 },
        uColor: { value: new THREE.Color(this.config.sparkColor) },
      },
      vertexShader: `
        attribute float seed;
        uniform float uSize;
        varying float vSeed;
        void main() {
          vSeed = seed;
          float jitter = 0.6 + fract(sin(seed * 19.17) * 43758.5) * 1.2;
          gl_PointSize = uSize * jitter * 80.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vSeed;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float twinkle = 0.72 + fract(sin(vSeed * 7.31) * 91.7) * 0.28;
          gl_FragColor = vec4(uColor * twinkle, tex.a * uOpacity);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    })
    sparks = new THREE.Points(pgeo, sparkMat)
    sparks.renderOrder = 44
    group.add(sparks)
    baseSparks=new Float32Array(ppos)
    }

    const mesh: LyricMesh = {
      group, textMesh, glowMesh, sunMesh, sparks, readabilityMesh,
      textMat, glowMat, sunMat, sparkMat, readabilityMat,
      textWorldW, textWorldH, worldW, worldH,lineWorldStep,
      baseMask:effectRuntime?mask:undefined,textureRuntime:effectRuntime||undefined,
      rowBuild:effectRuntime?{runtime:effectRuntime,mask,text,readability:effectRuntime.beginReadability(mask),glow:null}:undefined,
      age: 0, state: 'in', baseSparks, targetProgress: clamp01(progress),
    }

    mesh.textMat.uniforms.uProgress.value = clamp01(progress)
    this.group.add(group)
    this.current = mesh
  }

  advanceTextureBuild():boolean {
    const mesh=this.current,job=mesh?.rowBuild
    if(!mesh||!job)return false
    if(job.readability){
      if(job.runtime.stepReadability(job.readability)){
        (mesh.readabilityMat as THREE.ShaderMaterial).uniforms.uMap.value=job.runtime.finishReadability(job.readability)
        job.readability=null
      }
      return true
    }
    if(!job.glow){const raster=job.runtime.raster(job.mask);job.glow=job.runtime.beginGlow(job.text,raster.fontSize,raster.textWidth,job.mask.lines,raster.lineHeight,job.mask.fitScaleX,job.mask.entries,0,null,raster.scale)}
    if(job.runtime.stepGlow(job.glow)){
      const texture=job.runtime.finishGlow(job.glow),built=job.runtime.rowGlow({text:job.text,lineMask:job.mask,lineWorldH:mesh.worldH,isTranslation:this.translationRow},null,mesh.worldW,texture)
      mesh.glowMesh.geometry.dispose();mesh.glowMesh.geometry=built.glow.geometry
      ;(mesh.glowMat as THREE.ShaderMaterial).uniforms.uMap.value=texture
      built.glowMat.dispose();mesh.rowBuild=undefined
    }
    return true
  }

  updateProgress(mesh: LyricMesh, progress: number) {
    mesh.targetProgress = clamp01(progress)
  }

  updateCurrentProgress(progress: number) {
    if (!this.current) return
    this.updateProgress(this.current, progress)
  }

  // ─── glow texture ────────────────────────────────────────

  private makeGlowTexture(canvas: HTMLCanvasElement, w: number, h: number, textW: number, _lines: number, _lineH: number): THREE.Texture {
    const [gc, gctx] = this.makeCanvas(w, h)
    // Tint only the blurred glyph mask; a source-over fill colors the entire plane.
    gctx.filter = 'blur(8px)'
    gctx.drawImage(canvas, 0, 0)
    gctx.filter = 'none'
    gctx.globalCompositeOperation = 'source-in'
    gctx.fillStyle = this.config.glowColor
    gctx.fillRect(0, 0, w, h)
    const t = new THREE.CanvasTexture(gc)
    t.needsUpdate = true
    return t
  }

  private makeReadabilityTexture(canvas: HTMLCanvasElement, w: number, h: number): THREE.Texture {
    const [rc, rctx] = this.makeCanvas(w, h)
    rctx.drawImage(canvas, 0, 0)
    rctx.globalCompositeOperation = 'source-in'
    rctx.fillStyle = '#000000'
    rctx.fillRect(0, 0, w, h)
    const t = new THREE.CanvasTexture(rc)
    t.needsUpdate = true
    return t
  }

  private sunBloomTex: THREE.Texture | null = null
  private getSunBloomTexture(): THREE.Texture {
    if (this.sunBloomTex) return this.sunBloomTex
    this.sunBloomTex = createLyricSunBloomTexture()
    return this.sunBloomTex
  }

  // ─── animation update ─────────────────────────────────────

  update(dt: number, beat: RealtimeBeatState,frame?:LyricGlowFrame) {
    if (!this.current) return

    const mesh = this.current
    const motion = this.config.motion || defaultMotion
    if (this.ownsTextures) this.advanceTime(dt)
    const uniform = mesh.textMat.uniforms
    if(!this.rowManaged)uniform.uActiveMix.value = this.activeMix
    uniform.uSweep.value = motion.sweep
    uniform.uShimmer.value = motion.shimmer
    uniform.uGlitch.value = motion.glitch
    uniform.uGlitchSlice.value = motion.glitchSlice
    uniform.uGlitchChroma.value = motion.glitchChroma
    uniform.uGlitchRate.value = motion.glitchRate
    uniform.uEdgeBoost.value = motion.edgeBoost
    if(this.rowManaged)return
    const detailMix = clamp01(this.shelfDetailMix)
    const detailProfile = SHELF_DETAIL_PROFILES[this.shelfDetailProfile]
    const textAlpha = this.opacity * (1 - detailMix * (1 - detailProfile.text))
    const readabilityAlpha = this.opacity * (1 - detailMix * (1 - detailProfile.readability))
    this.group.renderOrder = detailMix > 0.04 ? detailProfile.order : 38
    mesh.group.renderOrder = detailMix > 0.04 ? detailProfile.order + 1 : 42
    mesh.textMesh.renderOrder = detailMix > 0.04 ? detailProfile.order + 2 : 43
    if(!this.rowManaged)mesh.textMat.uniforms.uOpacity.value = textAlpha

    const time=frame?.time??this.clock.value
    const light=frame?.state||this.glowRuntime.step({...frame,time,strength:this.config.glowStrength,followBeat:this.config.beatGlowEnabled,pulse:beat.pulse,camera:frame?.camera||{punch:0,...beat.cam}})
    this.beatGlow=light.beatGlow;this.highBloom=light.highBloom;this.glowFollowX=light.glowFollowX;this.glowFollowY=light.glowFollowY
    const isCurrent=mesh.state!=='out'
    const motionData={lineWorldStep:mesh.lineWorldStep,textMat:mesh.textMat,textMesh:mesh.textMesh,readability:mesh.readabilityMesh,sparks:mesh.sparks,sparkMat:mesh.sparkMat,basePositions:mesh.baseSparks}
    mesh.group.userData.targetLyricProgress=mesh.targetProgress
    mesh.group.userData.motionStyle=motion.style
    const animated=this.motionRuntime.step(mesh.group,motionData,{dt:Math.max(0,dt),time,motion,current:isCurrent,skullMouth:frame?.skullMouth,verticalFloat:this.config.verticalFloat,singleLine:this.config.singleLine,beatGlow:light.beatGlow,camera:frame?.camera||{punch:0,...beat.cam},pulse:beat.pulse,bass:beat.bass||0,shake:frame?.shake})
    mesh.age=mesh.group.userData.age
    setEffectOpacity(mesh.readabilityMat,(isCurrent?animated.a*.86:.58)*readabilityAlpha)
    if(this.glowPalette?.key!==this.config.glowColor)this.glowPalette={key:this.config.glowColor,glow:lyricColor(this.config.glowColor,.36),sun:lyricColor(this.config.glowColor,.44),hot:lyricColor(this.config.glowColor,.54)}
    const shelfOpen=detailMix>.04,skull=this.shelfDetailProfile==='skull'
    const rowLight=this.rowManaged&&this.activeMix===0?{...light,beatGlow:0,highBloom:0}:light
    this.glowRuntime.apply({textMat:mesh.textMat,glowMat:mesh.glowMat as THREE.MeshBasicMaterial,sunMat:mesh.sunMat,sparkMat:mesh.sparkMat,sun:mesh.sunMesh,glow:mesh.glowMesh,sparks:mesh.sparks},{jitterX:animated.textJitterX,jitterY:animated.textJitterY,state:rowLight,time,seed:Number(uniform.uGlitchSeed.value)||0,strength:this.config.glowStrength,followBeat:this.config.beatGlowEnabled,particles:this.config.glowParticles,shelfOpen,shelfDim:shelfOpen?(skull ? .20 : .24):1,glowCap:shelfOpen?(skull ? .050 : .070):1,style:motion.style,glowLift:motion.glowLift,bass:beat.bass,followMix:this.activeMix>0?1:.64,colors:this.glowPalette!})

    if(isCurrent)this.motionRuntime.particles(motionData,{dt:Math.max(0,dt),time,seed:animated.seed,bass:beat.bass||0,mid:beat.body||0,beatGlow:light.beatGlow,particles:this.config.glowParticles})

    // Process outgoing
    for (let i = this.outgoing.length - 1; i >= 0; i--) {
      const out = this.outgoing[i]
      out.age += dt
      if (out.state === 'out' && out.age > motion.exit) {
        this.disposeOne(out)
        this.outgoing.splice(i, 1)
      } else {
        const t = clamp01(out.age / motion.exit)
        out.textMat.uniforms.uOpacity.value = this.opacity * (1 - t)
        setEffectOpacity(out.glowMat,getEffectOpacity(out.glowMat)*.92)
        if(out.sunMat)out.sunMat.opacity *= 0.92
        if(out.sparkMat)out.sparkMat.uniforms.uOpacity.value *= 0.9
        this.motionRuntime.step(out.group,{lineWorldStep:out.lineWorldStep,textMat:out.textMat,textMesh:out.textMesh,readability:out.readabilityMesh},{dt:Math.max(0,dt),time,motion,current:false,verticalFloat:this.config.verticalFloat,pulse:beat.pulse,bass:beat.bass||0,beatGlow:light.beatGlow,camera:frame?.camera||{punch:0,...beat.cam},shake:frame?.shake})
      }
    }
  }

  clear() {
    this.clearCurrent()
    while (this.outgoing.length) {
      this.disposeOne(this.outgoing.pop()!)
    }
  }

  beginExit(lineStep=0){
    if(!this.current||this.current.state==='out')return
    this.current.state='out';this.current.age=0;this.current.group.userData.age=0
    this.current.group.userData.exitDirection=lineStep>0?1:lineStep<0?-1:0
  }

  private clearCurrent() {
    if (this.current) {
      this.beginExit(this.transitionLineStep)
      this.outgoing.push(this.current)
      this.current = null
    }
  }

  private disposeOne(mesh: LyricMesh) {
    if(mesh.rowBuild){
      const committed=[effectTexture(mesh.readabilityMat),effectTexture(mesh.glowMat)]
      for(const job of[mesh.rowBuild.readability,mesh.rowBuild.glow])if(job&&(!job.texture||!committed.includes(job.texture))){job.texture?.dispose();job.canvas.width=1;job.canvas.height=1}
      mesh.rowBuild=undefined
    }
    mesh.group.removeFromParent()
    mesh.textMesh.removeFromParent();mesh.glowMesh.removeFromParent();mesh.readabilityMesh.removeFromParent()
    mesh.textMat.uniforms.uMap.value?.dispose?.()
    effectTexture(mesh.glowMat)?.dispose()
    effectTexture(mesh.readabilityMat)?.dispose()
    mesh.textMat.dispose()
    mesh.glowMat.dispose()
    mesh.sunMat?.dispose()
    mesh.sparkMat?.dispose()
    mesh.readabilityMat.dispose()
    mesh.textMesh.geometry.dispose()
    mesh.glowMesh.geometry.dispose()
    mesh.sunMesh?.geometry.dispose()
    mesh.sparks?.geometry.dispose()
    mesh.readabilityMesh.geometry.dispose()
    mesh.group.clear()
  }

  dispose() {
    this.clear()
    if (this.ownsTextures) { this.environment.renderer=null;this.dotTexture?.dispose(); this.sunBloomTex?.dispose() }
    this.group.clear()
  }
}
