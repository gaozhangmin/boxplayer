import { isNative, listSystemFonts } from '@/platform/native'

export const CURATED_SYSTEM_FONTS: readonly string[] = [
  'PingFang SC',
  'PingFang TC',
  'Hiragino Sans GB',
  'Heiti SC',
  'Songti SC',
  'Kaiti SC',
  'Helvetica Neue',
  'Arial',
  'SF Pro',
  'Noto Sans CJK SC',
  'Source Han Sans SC',
  'Microsoft YaHei',
]

let cachedFonts: string[] | null = null
let pendingLoad: Promise<string[]> | null = null

export function resetSystemFontsCache() {
  cachedFonts = null
  pendingLoad = null
}

function normalizeFontList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || trimmed.startsWith('.') || trimmed.length > 128 || /\p{Cc}/u.test(trimmed)) continue
    if (seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

export async function loadSystemFonts(): Promise<string[]> {
  if (cachedFonts) return cachedFonts
  if (!isNative()) return [...CURATED_SYSTEM_FONTS]
  if (!pendingLoad) {
    pendingLoad = listSystemFonts()
      .then(list => {
        const clean = normalizeFontList(list)
        cachedFonts = clean.length ? clean : [...CURATED_SYSTEM_FONTS]
        return cachedFonts
      })
      .catch(() => [...CURATED_SYSTEM_FONTS])
      .finally(() => {
        pendingLoad = null
      })
  }
  return pendingLoad
}

const PRIORITY_FONT_ORDER = [
  'PingFang SC',
  'PingFang TC',
  'PingFang HK',
  'Hiragino Sans GB',
  'Heiti SC',
  'Songti SC',
  'Kaiti SC',
  'STHeiti',
  'Helvetica Neue',
  'Arial',
  'Noto Sans CJK SC',
  'Source Han Sans SC',
  'Microsoft YaHei',
]

export function orderedFontChoices(available: readonly string[], currentValue: string): string[] {
  const clean = normalizeFontList(available.length ? [...available] : [...CURATED_SYSTEM_FONTS])
  const set = new Set(clean)
  const prioritized: string[] = []
  for (const name of PRIORITY_FONT_ORDER) {
    if (set.has(name)) {
      prioritized.push(name)
      set.delete(name)
    }
  }
  const rest = Array.from(set).sort((a, b) => a.localeCompare(b))
  const combined = [...prioritized, ...rest]
  const saved = currentValue.trim()
  if (saved && !combined.includes(saved)) {
    return [saved, ...combined]
  }
  return combined
}
