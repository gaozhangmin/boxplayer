import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import {
  extractAmbientPaletteFromImage,
  extractAmbientPaletteFromUrl,
  type DetailAmbientPalette,
} from './detailAmbientColor'

const domSrcPaletteCache = new Map<string, DetailAmbientPalette>()

/**
 * Automatically extracts a poster/backdrop-driven ambient background palette
 * for desktop Home and Media Library Category workspaces.
 * - Tracks vertical & horizontal scrolling inside the workspace and picks the
 *   poster closest to the upper-focal-row center (~28% from top, horizontally centered).
 * - Uses leading+trailing throttling (~75ms) so background color shifts continuously
 *   during trackpad momentum scrolling instead of waiting for scroll end.
 * - Uses `explicitUrl` only as the initial fallback at the top before/when no DOM image is ready.
 * - Excludes `.media-detail`, which owns its own detail ambient background.
 */
export function useWorkspaceAmbient(options: {
  containerRef: Ref<HTMLElement | undefined>
  resetKey: () => string
  explicitUrl?: () => string | undefined
  disabled?: () => boolean
}) {
  const palette = ref<DetailAmbientPalette | null>(null)
  let seq = 0
  let observer: MutationObserver | undefined
  let sampledImg: HTMLImageElement | null = null
  let sampledSrc = ''
  let scrollTimer: ReturnType<typeof setTimeout> | undefined
  let lastScrollSampleAt = 0
  let hasScrolled = false

  const ambientStyle = computed<Record<string, string>>(() => {
    if (options.disabled?.() || !palette.value) return {} as Record<string, string>
    return {
      '--workspace-ambient-dark-bg': palette.value.darkBg,
      '--workspace-ambient-dark-glow': palette.value.darkGlow,
      '--workspace-ambient-light-bg': palette.value.lightBg,
      '--workspace-ambient-light-glow': palette.value.lightGlow,
    }
  })

  function isEligibleArtwork(img: HTMLImageElement): boolean {
    if (img.closest('.media-detail, .detail-header, .unified-toolbar, .library-tools, .server-toolbar, .workspace-tabs, .source-context-menu')) {
      return false
    }
    const src = img.currentSrc || img.src || ''
    if (!src || src.endsWith('.svg') || src.startsWith('data:image/svg') || src.includes('trakt')) {
      return false
    }
    const rect = img.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return false
    if (rect.width < 52 || rect.height < 52) return false
    return true
  }

  function findFocalVisibleImage(): HTMLImageElement | null {
    const root = options.containerRef.value
    if (!root) return null
    const images = root.querySelectorAll<HTMLImageElement>('img')
    if (!images.length) return null

    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280
    const winH = typeof window !== 'undefined' ? window.innerHeight : 800
    const rootRect = root.getBoundingClientRect()
    const vpTop = Math.max(0, rootRect.top)
    const vpBottom = Math.min(winH, rootRect.bottom > 0 ? rootRect.bottom : winH)
    const vpLeft = Math.max(0, rootRect.left)
    const vpRight = Math.min(winW, rootRect.right > 0 ? rootRect.right : winW)
    const vpHeight = Math.max(1, vpBottom - vpTop)
    const vpWidth = Math.max(1, vpRight - vpLeft)
    const targetY = vpTop + vpHeight * 0.28
    const targetX = vpLeft + vpWidth * 0.5

    let bestImg: HTMLImageElement | null = null
    let bestScore = Number.POSITIVE_INFINITY
    let fallbackFirst: HTMLImageElement | null = null

    for (const img of images) {
      if (!isEligibleArtwork(img)) continue
      if (!fallbackFirst) fallbackFirst = img
      const rect = img.getBoundingClientRect()
      const interW = Math.max(0, Math.min(rect.right, vpRight) - Math.max(rect.left, vpLeft))
      const interH = Math.max(0, Math.min(rect.bottom, vpBottom) - Math.max(rect.top, vpTop))
      const area = rect.width * rect.height
      if (area <= 0 || (interW * interH) / area < 0.25) continue

      const cx = (rect.left + rect.right) * 0.5
      const cy = (rect.top + rect.bottom) * 0.5
      const score = Math.abs(cy - targetY) * 2.4 + Math.abs(cx - targetX) * 0.55
      if (score < bestScore) {
        bestScore = score
        bestImg = img
      }
    }

    return bestImg ?? fallbackFirst
  }

  function sampleFromImage(img: HTMLImageElement) {
    const src = img.currentSrc || img.src || ''
    if (src && src === sampledSrc) return
    sampledImg = img
    sampledSrc = src
    if (src) {
      const cached = domSrcPaletteCache.get(src)
      if (cached) {
        seq++
        palette.value = cached
        return
      }
    }
    const token = ++seq
    const run = () => {
      if (token !== seq || options.disabled?.()) return
      const resolvedSrc = img.currentSrc || img.src || src
      const extracted = extractAmbientPaletteFromImage(img)
      if (extracted) {
        if (resolvedSrc) domSrcPaletteCache.set(resolvedSrc, extracted)
        palette.value = extracted
      } else if (resolvedSrc) {
        void extractAmbientPaletteFromUrl(resolvedSrc).then((resolved) => {
          if (token === seq && !options.disabled?.() && resolved) {
            domSrcPaletteCache.set(resolvedSrc, resolved)
            palette.value = resolved
          }
        })
      }
    }
    if (img.complete && img.naturalWidth > 0) {
      run()
    } else {
      img.addEventListener('load', run, { once: true })
    }
  }

  function scanDom(fromScroll = false) {
    if (options.disabled?.()) return
    if (!fromScroll && !hasScrolled) {
      const explicit = options.explicitUrl?.()?.trim()
      if (explicit) return
    }
    const img = findFocalVisibleImage()
    if (!img) return
    const src = img.currentSrc || img.src || ''
    if (img !== sampledImg || (src && src !== sampledSrc)) {
      sampleFromImage(img)
    }
  }

  function onScroll(event: Event) {
    if (options.disabled?.()) return
    const root = options.containerRef.value
    if (!root) return
    const target = event.target
    if (
      target instanceof Node &&
      target !== document &&
      !root.contains(target) &&
      !target.contains(root)
    ) {
      return
    }
    hasScrolled = true
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const elapsed = now - lastScrollSampleAt
    if (elapsed >= 75) {
      lastScrollSampleAt = now
      if (scrollTimer) {
        clearTimeout(scrollTimer)
        scrollTimer = undefined
      }
      scanDom(true)
      return
    }
    if (!scrollTimer) {
      scrollTimer = setTimeout(() => {
        scrollTimer = undefined
        lastScrollSampleAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
        scanDom(true)
      }, Math.max(20, 75 - elapsed))
    }
  }

  function onResize() {
    if (options.disabled?.()) return
    if (scrollTimer) clearTimeout(scrollTimer)
    scrollTimer = setTimeout(() => {
      scrollTimer = undefined
      scanDom(hasScrolled)
    }, 140)
  }

  watch(
    () => [options.resetKey(), options.explicitUrl?.() ?? '', Boolean(options.disabled?.())] as const,
    async ([, explicit, disabled], oldVal) => {
      const routeChanged = !oldVal || oldVal[0] !== options.resetKey()
      if (routeChanged) {
        hasScrolled = false
        sampledImg = null
        sampledSrc = ''
      }
      if (disabled) return
      if (hasScrolled && !routeChanged) return
      const token = ++seq
      const trimmed = explicit.trim()
      if (trimmed) {
        sampledSrc = trimmed
        const resolved = await extractAmbientPaletteFromUrl(trimmed)
        if (token === seq && !options.disabled?.()) {
          if (resolved) palette.value = resolved
          else scanDom(false)
        }
        return
      }
      scanDom(false)
    },
    { immediate: true },
  )

  onMounted(() => {
    scanDom(false)
    if (typeof document !== 'undefined') {
      document.addEventListener('scroll', onScroll, { passive: true, capture: true })
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', onResize, { passive: true })
    }
    if (options.containerRef.value && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => scanDom(hasScrolled))
      observer.observe(options.containerRef.value, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src'],
      })
    }
  })

  onUnmounted(() => {
    if (scrollTimer) clearTimeout(scrollTimer)
    if (typeof document !== 'undefined') {
      document.removeEventListener('scroll', onScroll, { capture: true })
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', onResize)
    }
    observer?.disconnect()
  })

  return {
    ambientPalette: palette,
    ambientStyle,
  }
}
