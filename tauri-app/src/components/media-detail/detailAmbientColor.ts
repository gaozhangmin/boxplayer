export interface DetailAmbientPalette {
  /** Deep low-luminance ambient base for dark mode / cinema surfaces */
  darkBg: string
  /** Slightly lifted dark fade color for hero transitions */
  darkFade: string
  /** Subtle dark glow tint for radial ambient warmth */
  darkGlow: string
  /** Soft low-saturation wash base for light mode surfaces */
  lightBg: string
  /** Mid-transition fade color for light mode hero bottom */
  lightFade: string
  /** Subtle light glow tint */
  lightGlow: string
}

const urlPaletteCache = new Map<string, DetailAmbientPalette | null>()

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return [h / 6, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(clamp(l, 0, 1) * 255)
    return [v, v, v]
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t
    if (tn < 0) tn += 1
    if (tn > 1) tn -= 1
    if (tn < 1 / 6) return p + (q - p) * 6 * tn
    if (tn < 1 / 2) return q
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [
    Math.round(clamp(hue2rgb(p, q, h + 1 / 3), 0, 1) * 255),
    Math.round(clamp(hue2rgb(p, q, h), 0, 1) * 255),
    Math.round(clamp(hue2rgb(p, q, h - 1 / 3), 0, 1) * 255),
  ]
}

function rgbCss([r, g, b]: [number, number, number], alpha?: number) {
  return alpha == null ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/**
 * Derives WCAG-safe dark cinema & light ambient-wash palettes from an extracted RGB seed.
 * Keeps dark surfaces in the 11%–17% luminance band and light surfaces in the 94%–97% band.
 */
export function computeDetailAmbientPalette(r: number, g: number, b: number): DetailAmbientPalette {
  const [h, s] = rgbToHsl(clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255))

  const darkSat = s < 0.06 ? s * 0.6 : clamp(s * 0.58, 0.16, 0.34)
  const darkBgRgb = hslToRgb(h, darkSat, 0.125)
  const darkFadeRgb = hslToRgb(h, clamp(darkSat * 1.05, 0.14, 0.36), 0.155)
  const darkGlowRgb = hslToRgb(h, clamp(darkSat * 1.2, 0.18, 0.44), 0.28)

  // Light mode: subtle low-saturation wash so dark copy maintains >= 7:1 contrast.
  const lightSat = s < 0.06 ? s * 0.4 : clamp(s * 0.34, 0.1, 0.24)
  const lightBgRgb = hslToRgb(h, lightSat, 0.955)
  const lightFadeRgb = hslToRgb(h, clamp(lightSat * 1.15, 0.12, 0.28), 0.925)
  const lightGlowRgb = hslToRgb(h, clamp(lightSat * 1.35, 0.14, 0.34), 0.84)

  return {
    darkBg: rgbCss(darkBgRgb),
    darkFade: rgbCss(darkFadeRgb, 0.86),
    darkGlow: rgbCss(darkGlowRgb, 0.28),
    lightBg: rgbCss(lightBgRgb),
    lightFade: rgbCss(lightFadeRgb, 0.78),
    lightGlow: rgbCss(lightGlowRgb, 0.32),
  }
}

export function extractAmbientPaletteFromPixels(rgba: Uint8ClampedArray): DetailAmbientPalette | null {
  if (!rgba || rgba.length < 4) return null

  let weightedR = 0
  let weightedG = 0
  let weightedB = 0
  let totalWeight = 0

  let fallbackR = 0
  let fallbackG = 0
  let fallbackB = 0
  let fallbackWeight = 0

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3]!
    if (a < 180) continue
    const r = rgba[i]!
    const g = rgba[i + 1]!
    const b = rgba[i + 2]!
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
    const sat = max === 0 ? 0 : (max - min) / max

    fallbackR += r
    fallbackG += g
    fallbackB += b
    fallbackWeight += 1

    if (lum < 0.08 || lum > 0.92) continue
    const chromaWeight = 0.25 + sat * 2.2
    const midLumWeight = 1 - Math.abs(lum - 0.48) * 0.8
    const weight = Math.max(0.05, chromaWeight * midLumWeight)

    weightedR += r * weight
    weightedG += g * weight
    weightedB += b * weight
    totalWeight += weight
  }

  if (totalWeight > 0) {
    return computeDetailAmbientPalette(
      weightedR / totalWeight,
      weightedG / totalWeight,
      weightedB / totalWeight,
    )
  }
  if (fallbackWeight > 0) {
    return computeDetailAmbientPalette(
      fallbackR / fallbackWeight,
      fallbackG / fallbackWeight,
      fallbackB / fallbackWeight,
    )
  }
  return null
}

export function extractAmbientPaletteFromImage(img: HTMLImageElement): DetailAmbientPalette | null {
  if (typeof document === 'undefined' || !img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    return null
  }
  try {
    const canvas = document.createElement('canvas')
    const size = 28
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, size, size)
    const data = ctx.getImageData(0, 0, size, size).data
    return extractAmbientPaletteFromPixels(data)
  } catch {
    // Tainted cross-origin canvas or headless jsdom without 2D context.
    return null
  }
}

export async function extractAmbientPaletteFromUrl(url: string): Promise<DetailAmbientPalette | null> {
  const normalized = url.trim()
  if (!normalized || typeof Image === 'undefined') return null
  if (urlPaletteCache.has(normalized)) return urlPaletteCache.get(normalized) ?? null

  const palette = await new Promise<DetailAmbientPalette | null>((resolve) => {
    const img = new Image()
    if (!normalized.startsWith('data:') && !normalized.startsWith('blob:')) {
      img.crossOrigin = 'anonymous'
    }
    img.onload = () => resolve(extractAmbientPaletteFromImage(img))
    img.onerror = () => resolve(null)
    img.src = normalized
  })

  if (urlPaletteCache.size >= 64) {
    const oldest = urlPaletteCache.keys().next().value
    if (oldest) urlPaletteCache.delete(oldest)
  }
  urlPaletteCache.set(normalized, palette)
  return palette
}

export function ambientPaletteCssVars(palette: DetailAmbientPalette | null): Record<string, string> {
  if (!palette) return {}
  return {
    '--detail-ambient-dark-bg': palette.darkBg,
    '--detail-ambient-dark-fade': palette.darkFade,
    '--detail-ambient-dark-glow': palette.darkGlow,
    '--detail-ambient-light-bg': palette.lightBg,
    '--detail-ambient-light-fade': palette.lightFade,
    '--detail-ambient-light-glow': palette.lightGlow,
  }
}
