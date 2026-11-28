import { getSettings, isNative } from './native'
import languages from './metadataLanguages.json'

export const metadataLanguages: ReadonlyArray<{ value: string; label: string }> = languages
export const defaultMetadataLanguage = 'zh-CN'
export function validateMetadataLanguage(value: unknown): string {
  if (typeof value !== 'string' || !metadataLanguages.some(language => language.value === value)) throw new Error('不支持的元数据语言')
  return value
}
/** Missing fields in older settings retain the previous metadata default, never UI language. */
export function metadataLanguageFromSettings(settings: { metadataLanguage?: unknown }): string {
  return validateMetadataLanguage(settings.metadataLanguage === undefined ? defaultMetadataLanguage : settings.metadataLanguage)
}
export async function getMetadataLanguage(explicit?: string): Promise<string> {
  if (explicit !== undefined) return validateMetadataLanguage(explicit)
  if (!isNative()) return defaultMetadataLanguage
  return metadataLanguageFromSettings(await getSettings())
}
