import * as THREE from 'three'
import type {LyricMotionProfile} from './lyric-display-upstream'
import {lyricVertexShader,lyricFragmentShader} from './lyrics-upstream'

/** Explicit host ports replace Mineradio's shared globals. Audio/network code is not imported. */
export interface LyricMaterialOptions {
  texture: THREE.Texture
  textMin: number
  textMax: number
  primary: string
  highlight: string
  glow: string
  motion?: LyricMotionProfile
  clock?: {value:number}
}

// Original lyricThreeColor luminance lift, applied after THREE's CSS-to-linear conversion.
export function lyricColor(css: string, minimum: number) {
  const color=new THREE.Color(css)
  const lift=Math.max(0,minimum-(color.r*.299+color.g*.587+color.b*.114))
  color.r=Math.min(1,color.r+lift)
  color.g=Math.min(1,color.g+lift)
  color.b=Math.min(1,color.b+lift)
  return color
}

export function createLyricMaterial(options: LyricMaterialOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap:{value:options.texture}, uTime:options.clock || {value:0}, uProgress:{value:0},
      uTextMin:{value:options.textMin}, uTextMax:{value:options.textMax}, uOpacity:{value:1},
      uBaseColor:{value:lyricColor(options.primary,.38)}, uHiColor:{value:lyricColor(options.highlight,.48)},
      uGlowColor:{value:lyricColor(options.glow,.36)}, uSolarColor:{value:lyricColor(options.glow,.5)},
      uFeather:{value:.055}, uSolar:{value:0}, uSweep:{value:options.motion?.sweep || 0}, uShimmer:{value:options.motion?.shimmer || 0},
      uGlitch:{value:options.motion?.glitch || 0}, uGlitchSlice:{value:options.motion?.glitchSlice || 0}, uGlitchChroma:{value:options.motion?.glitchChroma || 0}, uGlitchRate:{value:options.motion?.glitchRate || 1},
      uGlitchSeed:{value:Math.random()*997}, uGlitchBurst:{value:0}, uEdgeBoost:{value:options.motion?.edgeBoost || 1}, uActiveMix:{value:1}
    },
    vertexShader:lyricVertexShader, fragmentShader:lyricFragmentShader,
    transparent:true, depthWrite:false, depthTest:false, side:THREE.DoubleSide
  })
}
