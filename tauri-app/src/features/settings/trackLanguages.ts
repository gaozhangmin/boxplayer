import { metadataLanguages } from '@/platform/metadataLanguage'

export interface LanguageChoice {
  value: string
  nativeLabel: string
  zhLabel: string
}

const ZH_NAMES: Record<string, string> = {
  'zh-CN': '简体中文',
  'zh-TW': '繁体中文',
  'en-US': '英语',
  'en-GB': '英语（英国）',
  'en-AU': '英语（澳大利亚）',
  'ja-JP': '日语',
  'ko-KR': '韩语',
  'fr-FR': '法语',
  'de-DE': '德语',
  'es-ES': '西班牙语',
  'es-MX': '西班牙语（墨西哥）',
  'ru-RU': '俄语',
  'it-IT': '意大利语',
  'pt-BR': '葡萄牙语（巴西）',
  'pt-PT': '葡萄牙语（葡萄牙）',
  'nl-NL': '荷兰语',
  'pl-PL': '波兰语',
  'tr-TR': '土耳其语',
  'ar-SA': '阿拉伯语',
  'th-TH': '泰语',
  'vi-VN': '越南语',
  'id-ID': '印度尼西亚语',
  'ms-MY': '马来语',
  'hi-IN': '印地语',
  'sv-SE': '瑞典语',
  'nb-NO': '书面挪威语',
  'da-DK': '丹麦语',
  'fi-FI': '芬兰语',
  'cs-CZ': '捷克语',
  'hu-HU': '匈牙利语',
  'ro-RO': '罗马尼亚语',
  'uk-UA': '乌克兰语',
  'el-GR': '希腊语',
  'he-IL': '希伯来语',
  'hr-HR': '克罗地亚语',
  'ca-ES': '加泰罗尼亚语',
  'sl-SI': '斯洛伐克语',
  'bg-BG': '保加利亚语',
  'et-EE': '爱沙尼亚语',
  'lt-LT': '立陶宛语',
  'lv-LV': '拉脱维亚语',
}

const PRIORITY_CODES = ['zh-CN', 'zh-TW', 'en-US', 'ja-JP', 'ko-KR', 'fr-FR', 'de-DE', 'es-ES', 'ru-RU']

const orderedMetadataChoices: LanguageChoice[] = (() => {
  const byCode = new Map(metadataLanguages.map(item => [item.value, item]))
  const list: LanguageChoice[] = []
  const used = new Set<string>()
  for (const code of PRIORITY_CODES) {
    const item = byCode.get(code)
    if (item) {
      list.push({ value: item.value, nativeLabel: item.label, zhLabel: ZH_NAMES[item.value] ?? item.label })
      used.add(item.value)
    }
  }
  for (const item of metadataLanguages) {
    if (!used.has(item.value)) {
      list.push({ value: item.value, nativeLabel: item.label, zhLabel: ZH_NAMES[item.value] ?? item.label })
    }
  }
  return list
})()

export function formatLanguageOption(choice: LanguageChoice, en: boolean): string {
  if (en) return choice.nativeLabel
  if (choice.nativeLabel === choice.zhLabel) return choice.nativeLabel
  return `${choice.nativeLabel} - ${choice.zhLabel}`
}

export function metadataLanguageChoices(en: boolean): Array<{ value: string; label: string }> {
  return orderedMetadataChoices.map(choice => ({
    value: choice.value,
    label: formatLanguageOption(choice, en),
  }))
}

const LEGACY_LABELS: Record<string, [string, string]> = {
  zh: ['中文 (zh)', 'Chinese (zh)'],
  'zh-Hans': ['简体中文 (zh-Hans)', 'Simplified Chinese (zh-Hans)'],
  'zh-Hant': ['繁体中文 (zh-Hant)', 'Traditional Chinese (zh-Hant)'],
  chi: ['中文 (chi)', 'Chinese (chi)'],
  zho: ['中文 (zho)', 'Chinese (zho)'],
  en: ['英语 (en)', 'English (en)'],
  eng: ['英语 (eng)', 'English (eng)'],
  ja: ['日语 (ja)', 'Japanese (ja)'],
  jpn: ['日语 (jpn)', 'Japanese (jpn)'],
  ko: ['韩语 (ko)', 'Korean (ko)'],
  kor: ['韩语 (kor)', 'Korean (kor)'],
}

export function trackLanguageChoices(currentValue: string, en: boolean): Array<{ value: string; label: string }> {
  const base = [
    { value: '', label: en ? 'Default' : '默认' },
    ...metadataLanguageChoices(en),
  ]
  const saved = currentValue.trim()
  if (saved && !base.some(item => item.value === saved)) {
    const legacy = LEGACY_LABELS[saved]
    base.splice(1, 0, { value: saved, label: legacy ? legacy[en ? 1 : 0] : saved })
  }
  return base
}
