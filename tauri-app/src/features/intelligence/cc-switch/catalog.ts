import {claudeDesktopProviderPresets,type ClaudeDesktopProviderPreset} from '@cc/config/claudeDesktopProviderPresets'
import zh from '@cc/i18n/locales/zh.json'
import en from '@cc/i18n/locales/en.json'
export type CatalogPreset=ClaudeDesktopProviderPreset
export type AnyPreset=CatalogPreset
export interface PresetEntry{id:string;preset:CatalogPreset}
export const entries:PresetEntry[]=claudeDesktopProviderPresets.filter(preset=>!preset.hidden).map((preset,index)=>({id:`cc-switch-${index}`,preset}))
export function catalogText(key:string,locale='zh',params:Record<string,string|number>={}):string{
 const read=(dictionary:unknown)=>key.split('.').reduce<unknown>((value,key)=>value&&typeof value==='object'?(value as Record<string,unknown>)[key]:undefined,dictionary)
 let value=read(locale.startsWith('zh')?zh:en)??read(en)??key
 if(typeof value!=='string')return key
 return value.replace(/\{\{(\w+)\}\}/g,(_match,key)=>String(params[key]??''))
}
