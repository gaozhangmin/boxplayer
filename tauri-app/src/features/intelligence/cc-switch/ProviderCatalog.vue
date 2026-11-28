<script setup lang="ts">
import {computed,ref} from 'vue'
import {Search,SlidersHorizontal,X,ArrowLeft} from 'lucide-vue-next'
import {entries,catalogText,type CatalogPreset,type PresetEntry} from './catalog'
import {PRESET_GROUP_ORDER,groupPresetRows,matchPresetRow,sortPresetRowsByName,sectionPresetRows,presetRowGroup,presetRowName,presetDomain,presetVersionLabel,loginAccountKey,presetRowNeedsRouting,type PresetGroup,type PresetRowItem} from '@cc/components/providers/forms/presetGroups'
import {getIcon,getIconUrl,adaptSvgToTheme,needsLightBacking} from '@cc/icons/extracted'
const emit=defineEmits<{select:[preset:CatalogPreset|undefined]}>()
const query=ref(''),category=ref<'all'|PresetGroup>('all'),versions=ref<PresetRowItem>(),search=ref<HTMLInputElement>()
const t=(key:string)=>catalogText(key)
const grouped=groupPresetRows(entries).filter(row=>presetRowGroup(row)!=='login')
const matches=computed(()=>sortPresetRowsByName(grouped.flatMap(row=>{const match=matchPresetRow(row,query.value,t);return match?[{row,hits:match.versions}]:[]}),t))
const rows=computed(()=>matches.value.filter(({row})=>category.value==='all'||presetRowGroup(row)===category.value))
const sections=computed(()=>sectionPresetRows(rows.value))
const count=(group:'all'|PresetGroup)=>matches.value.filter(({row})=>group==='all'||presetRowGroup(row)===group).length
const groups=computed(()=>['all',...PRESET_GROUP_ORDER.filter(group=>grouped.some(row=>presetRowGroup(row)===group))] as ('all'|PresetGroup)[])
function choose(row:PresetRowItem,hits:number[]){if(row.versions.length===1){emit('select',row.versions[0].preset);return}if(hits.length===1){emit('select',row.versions[hits[0]].preset);return}versions.value=row}
function detail(row:PresetRowItem){const entry=row.versions[0];if(presetRowGroup(row)==='login')return t(`providerPreset.loginWith.${loginAccountKey('claude-desktop',entry.preset)}`);return row.versions.length>1?catalogText('providerPreset.versionCount','zh',{domain:presetDomain(entry.preset),n:row.versions.length}):presetDomain(entry.preset)}
function svg(entry:PresetEntry){return adaptSvgToTheme(getIcon(entry.preset.icon||''))}
function label(row:PresetRowItem){return presetRowName(row,t)}
</script>
<template>
 <section class="cc-switch-catalog" aria-label="添加 AI 供应商">
  <template v-if="versions">
   <header class="cc-versions-heading"><button @click="versions=undefined"><ArrowLeft :size="17"/>返回供应商</button><h3>{{label(versions)}}</h3></header>
   <div class="cc-provider-grid"><button v-for="entry in versions.versions" :key="entry.id" class="cc-preset-row" @click="emit('select',entry.preset)"><span class="cc-preset-icon" :class="{light:needsLightBacking(entry.preset.icon)}"><img v-if="getIconUrl(entry.preset.icon||'')" :src="getIconUrl(entry.preset.icon||'')" alt=""/><span v-else-if="svg(entry)" v-html="svg(entry)"/><span v-else>{{entry.preset.name.charAt(0)}}</span></span><span class="cc-preset-copy"><strong>{{entry.preset.name}}</strong><span>{{presetVersionLabel(entry,t)}}</span></span></button></div>
  </template>
  <template v-else>
   <div class="cc-search"><Search :size="18"/><input ref="search" v-model="query" :placeholder="t('providerPreset.searchPlaceholder')" :aria-label="t('providerPreset.searchAriaLabel')" @keydown.esc="query=''"/><button v-if="query" :aria-label="t('providerPreset.clearSearch')" @click="query='';search?.focus()"><X :size="16"/></button></div>
   <div class="cc-catalog-columns">
    <nav :aria-label="t('providerPreset.categoriesLabel')"><button v-for="group in groups" :key="group" :class="{active:category===group}" :aria-pressed="category===group" @click="category=group"><span>{{t('providerPreset.group.'+group)}}</span><span>{{count(group)}}</span></button></nav>
    <div class="cc-catalog-results">
     <button class="cc-preset-row cc-custom" @click="emit('select',undefined)"><span class="cc-preset-icon"><SlidersHorizontal :size="21"/></span><span class="cc-preset-copy"><strong>自定义配置</strong><span>手动填写请求地址和 API Key</span></span></button>
     <p v-if="!rows.length" class="cc-empty">{{catalogText('providerPreset.noResults','zh',{query})}}</p>
     <section v-for="section in sections" :key="section.group"><h3>{{t('providerPreset.group.'+section.group)}}</h3><div class="cc-provider-grid"><button v-for="{row,hits} in section.items" :key="row.key" class="cc-preset-row" :title="label(row)" @click="choose(row,hits)"><span class="cc-preset-icon" :class="{light:needsLightBacking(row.versions[0].preset.icon)}"><img v-if="getIconUrl(row.versions[0].preset.icon||'')" :src="getIconUrl(row.versions[0].preset.icon||'')" alt=""/><span v-else-if="svg(row.versions[0])" v-html="svg(row.versions[0])"/><span v-else>{{label(row).charAt(0)}}</span></span><span class="cc-preset-copy"><strong>{{label(row)}}</strong><span>{{detail(row)}}</span></span><span v-if="presetRowNeedsRouting('claude-desktop',row)" class="cc-routing">需要路由</span></button></div></section>
    </div>
   </div>
  </template>
 </section>
</template>
<style scoped>
.cc-switch-catalog{display:flex;flex-direction:column;min-height:420px;height:min(680px,70vh);color:var(--foreground)}.cc-search{display:flex;align-items:center;gap:10px;padding:11px 14px;border:1px solid var(--control-border);border-radius:8px;margin:0 0 16px;background:var(--background);color:var(--muted-text)}.cc-search:focus-within{outline:2px solid color-mix(in srgb,var(--primary) 30%,transparent);border-color:var(--primary)}.cc-search input{border:0;outline:0!important;background:transparent;width:100%;color:var(--foreground);min-width:0}.cc-search button{border:0;background:transparent;padding:0;color:inherit}.cc-catalog-columns{display:flex;gap:20px;min-height:0;flex:1}.cc-catalog-columns nav{width:168px;flex-shrink:0;display:flex;flex-direction:column;gap:3px;overflow:auto}.cc-catalog-columns nav button{display:flex;justify-content:space-between;padding:10px 12px;border:0;border-radius:7px;background:transparent;color:var(--foreground);text-align:left}.cc-catalog-columns nav button>span:last-child{color:var(--muted-text)}.cc-catalog-columns nav button.active{background:var(--secondary);font-weight:600}.cc-catalog-results{overflow-y:auto;min-width:0;flex:1;padding-right:5px}.cc-catalog-results h3{font-size:13px;font-weight:500;color:var(--muted-text);margin:22px 2px 10px}.cc-provider-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:9px 12px}.cc-switch-catalog button.cc-preset-row{display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--border);border-radius:12px;background:var(--background);color:var(--foreground);text-align:left;min-width:0;transition:background .15s,border-color .15s;box-shadow:none}.cc-switch-catalog button.cc-preset-row:hover,.cc-switch-catalog button.cc-preset-row:focus-visible{background:var(--secondary);border-color:var(--control-border);filter:none}.cc-custom{width:100%}.cc-preset-icon{display:flex;align-items:center;justify-content:center;flex-shrink:0;width:34px;height:34px;border:1px solid var(--border);border-radius:8px;overflow:hidden}.cc-preset-icon.light{background:#fff}.cc-preset-icon img{width:100%;height:100%;object-fit:contain}.cc-preset-icon>span{display:flex;align-items:center;justify-content:center;width:24px;height:24px}.cc-preset-icon :deep(svg){width:24px;height:24px}.cc-preset-copy{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}.cc-preset-copy strong{font-size:14px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cc-preset-copy>span{font-size:12px;color:var(--muted-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cc-routing{flex-shrink:0;font-size:10px;line-height:16px;color:var(--muted-text);border:1px solid var(--border);border-radius:7px;padding:0 5px}.cc-versions-heading{display:flex;align-items:center;gap:16px;margin-bottom:18px}.cc-versions-heading button{display:flex;align-items:center;gap:6px;border:0;background:var(--secondary);color:var(--foreground);padding:8px 12px;border-radius:8px}.cc-empty{padding:20px;color:var(--muted-text)}@media(max-width:640px){.cc-catalog-columns{flex-direction:column;gap:12px}.cc-catalog-columns nav{width:100%;flex-direction:row;overflow-x:auto;flex-shrink:0}.cc-catalog-columns nav button{white-space:nowrap;gap:12px}}
</style>
