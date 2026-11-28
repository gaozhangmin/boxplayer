/** Refract the actual stage pixels. WebKit cannot apply the original SVG backdrop filter. */
export function refractStagePixels(source: Uint8ClampedArray, output: Uint8ClampedArray, width: number, height: number, chromatic: number) {
  const spread = Math.max(0, Math.min(2, Number.isFinite(chromatic) ? chromatic : 1)) * 11
  for (let y = 0; y < height; y++) {
    const ny = (y + .5) / height * 2 - 1
    for (let x = 0; x < width; x++) {
      const nx = (x + .5) / width * 2 - 1
      const rim = Math.pow(Math.max(Math.abs(nx), Math.abs(ny)), 3)
      const sx = x - nx * rim * Math.min(28, width * .05)
      const sy = Math.max(0, Math.min(height - 1, Math.round(y - ny * rim * height * .19)))
      const offset = (y * width + x) * 4
      for (let channel = 0; channel < 3; channel++) {
        const cx = Math.max(0, Math.min(width - 1, Math.round(sx + (channel - 1) * spread * (.25 + rim))))
        const from = (sy * width + cx) * 4
        output[offset + channel] = source[from + channel] * source[from + 3] / 255
      }
      output[offset + 3] = 255
    }
  }
}

/** Bounded, synchronous post-render crop; no screenshots, URLs, readback of user files or second GL context. */
export class StageGlass {
  private sample: HTMLCanvasElement | null = null
  private image: ImageData | null = null
  private lastAt = -Infinity
  private failed = false
  draw(source: HTMLCanvasElement, target: HTMLCanvasElement, chromatic = 1, now = performance.now()) {
    if (this.failed || now - this.lastAt < 50 || document.hidden) return
    this.lastAt = now
    const stage = source.getBoundingClientRect(), bar = target.getBoundingClientRect()
    if (!stage.width || !stage.height || !bar.width || !bar.height) return
    const scale = Math.min(1, 800 / bar.width, 144 / bar.height)
    const width = Math.max(1, Math.round(bar.width * scale)), height = Math.max(1, Math.round(bar.height * scale))
    this.sample ??= document.createElement('canvas')
    if (this.sample.width !== width || this.sample.height !== height) { this.sample.width = width; this.sample.height = height; this.image = null }
    try {
      const sample = this.sample.getContext('2d', {willReadFrequently: true}), out = target.getContext('2d')
      if (!sample || !out) return
      sample.clearRect(0, 0, width, height)
      sample.drawImage(source, (bar.left - stage.left) / stage.width * source.width, (bar.top - stage.top) / stage.height * source.height, bar.width / stage.width * source.width, bar.height / stage.height * source.height, 0, 0, width, height)
      const pixels = sample.getImageData(0, 0, width, height)
      this.image ??= out.createImageData(width, height)
      refractStagePixels(pixels.data, this.image.data, width, height, chromatic)
      if (target.width !== width || target.height !== height) { target.width = width; target.height = height }
      out.putImageData(this.image, 0, 0)
    } catch {
      // Context loss/security restrictions leave the existing CSS glass available.
      this.failed = true
      target.width = 0
    }
  }
}
