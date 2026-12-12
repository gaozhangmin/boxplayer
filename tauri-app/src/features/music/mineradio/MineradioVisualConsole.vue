<script setup lang="ts">
import {computed,ref,onBeforeUnmount} from 'vue'
import {Search,Undo2,History,X,RotateCcw,ChevronRight} from 'lucide-vue-next'
import BpSwitch from '@/components/bp/BpSwitch.vue'
import {DEFAULT_MUSIC_FX,type MusicFxConfig} from '@/features/media/electron/utils/radio/FxConfig'
import {consoleTabs,consoleGroups,type ConsoleTab} from './visualConsoleSchema'
import './console-upstream.css'
import {useCustomLyricFonts} from './useCustomLyricFonts'
import SonicAudioPanel from './SonicAudioPanel.vue'
import type {SonicAudioCapture} from './sonic-audio-upstream'
const props=defineProps<{modelValue:MusicFxConfig;visible:boolean;readSonicAudio?:()=>SonicAudioCapture|null}>()
const emit=defineEmits<{'update:modelValue':[value:MusicFxConfig];close:[];hotkeys:[]}>()
const active=ref<ConsoleTab>('common'),query=ref(''),open=ref(new Set(['presets','view-controls'])),historyOpen=ref(false)
const history=ref<{label:string;config:MusicFxConfig}[]>([])
const customFonts=useCustomLyricFonts(),fontInput=ref<HTMLInputElement>()
let disposed=false
onBeforeUnmount(()=>{disposed=true})
function bindFontInput(element:unknown){fontInput.value=element instanceof HTMLInputElement?element:undefined}
async function uploadFont(event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0],previous=props.modelValue.lyricFont;input.value='';if(!file)return;const key=await customFonts.upload(file);if(key&&!disposed&&props.modelValue.lyricFont===previous)update('lyricFont',key,'上传歌词字体')}
async function removeFont(id:string){await customFonts.remove(id);if(!disposed&&!customFonts.error.value&&props.modelValue.lyricFont===`custom:${id}`)update('lyricFont','sans','移除歌词字体')}
const groups=computed(()=>consoleGroups.filter(g=>query.value.trim()?`${g.title} ${g.subtitle} ${g.choices?.map(c=>c.label+' '+c.options.map(o=>o.label+' '+(o.detail||'')).join(' ')).join(' ')} ${g.sliders?.map(s=>s.label).join(' ')} ${g.toggles?.map(t=>t.label).join(' ')}`.includes(query.value.trim()):g.tab===active.value))
function commit(config:MusicFxConfig,label:string){history.value=[{label,config:{...props.modelValue}},...history.value].slice(0,30);emit('update:modelValue',{...config})}
function update(key:keyof MusicFxConfig,value:unknown,label:string){commit({...props.modelValue,[key]:value,...(key==='visualTintColor'?{visualTintMode:'custom' as const}:{})},label)}
function resetColor(key:keyof MusicFxConfig,label:string){commit({...props.modelValue,[key]:DEFAULT_MUSIC_FX[key],...(key==='visualTintColor'?{visualTintMode:'auto' as const}:{})},label)}
function undo(index=0){const item=history.value[index];if(!item)return;emit('update:modelValue',{...item.config});history.value=history.value.slice(index+1);historyOpen.value=false}
function toggle(id:string){const next=new Set(open.value);next.has(id)?next.delete(id):next.add(id);open.value=next}
</script>
<template>
 <aside v-if="visible" class="mineradio-visual-console show" aria-label="视觉控制台" @dblclick.stop @keydown.esc.stop="emit('close')" @keydown.stop>
  <div class="console-chrome">
  <div class="console-tools"><label class="console-search"><Search :size="14" :stroke-width="1.75"/><input v-model="query" aria-label="搜索视觉控制台功能" placeholder="搜索功能，如：粒子、歌词"/></label><button class="fx-mini-btn" :disabled="!history.length" title="撤销上一步设置" @click="undo()"><Undo2 :size="13" :stroke-width="1.75"/> 撤销</button><button class="fx-mini-btn" :aria-expanded="historyOpen" @click="historyOpen=!historyOpen"><History :size="13" :stroke-width="1.75"/> 历史</button><button class="console-close" aria-label="关闭视觉控制台" @click="emit('close')"><X :size="14" :stroke-width="1.75"/></button></div>
  <div v-if="historyOpen" class="console-history"><button v-for="(item,index) in history" :key="index" @click="undo(index)">{{item.label}}</button><p v-if="!history.length">暂无设置历史</p></div>
  <nav role="tablist" aria-label="视觉控制台分类"><button v-for="tab in consoleTabs" :key="tab.id" role="tab" :aria-selected="active===tab.id" :class="{active:active===tab.id}" @click="active=tab.id;query=''">{{tab.label}}</button></nav>
  </div>
  <section v-for="group in groups" :key="group.id" class="fx-fold fx-console-group" :class="{open:open.has(group.id)||!!query}" :data-group="group.id">
   <button class="fx-fold-head fx-console-group-head" :aria-expanded="open.has(group.id)||!!query" @click="toggle(group.id)"><span class="fx-fold-title"><strong>{{group.title}}</strong><small>{{group.subtitle}}</small></span><ChevronRight class="arrow" :size="12"/></button>
   <div class="fx-fold-body fx-console-group-body" v-show="open.has(group.id)||!!query" :inert="!(open.has(group.id)||!!query)" :hidden="!(open.has(group.id)||!!query)">
    <slot v-if="group.slot" :name="group.slot" :commit="commit"/>
    <fieldset v-for="choice in group.choices" :key="choice.key" :class="choice.key==='lyricFont'?'console-font-choice':choice.key==='lyricTextureClarity'?'console-quality-choice':'console-choice'"><legend>{{choice.label}}</legend>
     <div v-if="choice.key==='lyricFont'" class="fx-font-grid expanded"><button v-for="option in choice.options" :key="option.value" type="button" :data-font="option.value" :class="{active:modelValue.lyricFont===option.value}" :aria-pressed="modelValue.lyricFont===option.value" @click="update('lyricFont',option.value,choice.label)">{{option.label}}</button></div>
     <div v-if="choice.key==='lyricFont'" class="custom-font-controls">
      <input :ref="bindFontInput" type="file" accept=".ttf,.otf,.woff,.woff2" hidden aria-label="选择歌词字体文件" @change="uploadFont"/>
      <div v-for="font in customFonts.state.value.fonts" :key="font.id" class="custom-font-row"><button class="fx-mini-btn" :class="{active:modelValue.lyricFont===`custom:${font.id}`}" :aria-pressed="modelValue.lyricFont===`custom:${font.id}`" @click="update('lyricFont',`custom:${font.id}`,'歌词字体')">{{font.name}}</button><button class="fx-mini-btn" :disabled="customFonts.busy.value" :aria-label="`移除字体 ${font.name}`" @click="removeFont(font.id)"><X :size="12"/></button></div>
      <button class="fx-mini-btn" :disabled="customFonts.busy.value||customFonts.state.value.fonts.length>=6" @click="fontInput?.click()">上传字体</button>
      <button v-if="customFonts.state.value.removed" class="fx-mini-btn" :disabled="customFonts.busy.value||customFonts.state.value.fonts.length>=6" @click="customFonts.restore()">撤销删除</button>
      <small>TTF / OTF / WOFF / WOFF2 · 小于 3.6 MB · 最多 6 款</small>
      <p v-if="customFonts.error.value" role="status">{{customFonts.error.value}} <button class="fx-mini-btn" @click="customFonts.refresh()">重试加载</button></p>
     </div>
     <div v-else-if="choice.key==='lyricTextureClarity'" class="fx-seg lyric-texture-quality-seg" role="group" aria-label="歌词纹理清晰度"><button v-for="option in choice.options" :key="option.value" type="button" :data-lyric-texture-clarity="option.value" :title="option.title" :class="{active:modelValue.lyricTextureClarity===option.value}" :aria-pressed="modelValue.lyricTextureClarity===option.value" @click="update('lyricTextureClarity',option.value,choice.label)"><span>{{option.label}}</span><small>{{option.detail}}</small></button></div>
     <template v-else><button v-for="option in choice.options" :key="option.value" class="fx-mini-btn" :class="{active:modelValue[choice.key]===option.value}" :aria-pressed="modelValue[choice.key]===option.value" @click="update(choice.key,option.value,choice.label)">{{option.label}}</button></template>
    </fieldset>
    <div v-if="group.toggles" class="console-switches"><label v-for="toggle in group.toggles" :key="toggle.key"><span>{{toggle.label}}</span><BpSwitch :model-value="!!modelValue[toggle.key]" :aria-label="toggle.label" @update:model-value="update(toggle.key, $event, toggle.label)"/></label></div>
    <SonicAudioPanel v-if="group.id==='sonic-audio'" :active="visible&&(open.has(group.id)||!!query)" :automatic="modelValue.sonicAudioAutoTrack" :read="readSonicAudio"/>
    <div v-for="color in group.colors" :key="color.key" class="lyric-color-row"><input type="color" class="lyric-color-picker" :value="modelValue[color.key]" :aria-label="color.label" @input="update(color.key,($event.target as HTMLInputElement).value,color.label)"/><span>{{color.label}}<small>{{modelValue[color.key]}}</small></span><button class="fx-mini-btn ghost" @click="resetColor(color.key,color.label)">默认</button></div>
    <div v-for="slider in group.sliders" :key="slider.key" class="fx-slider"><label :for="`fx-${slider.key}`">{{slider.label}}</label><input :id="`fx-${slider.key}`" type="range" :min="slider.min" :max="slider.max" :step="slider.step" :value="modelValue[slider.key]" :style="{'--range-fill': `${Math.max(0,Math.min(100,(Number(modelValue[slider.key])-slider.min)/(slider.max-slider.min)*100))}%`}" @input="update(slider.key,Number(($event.target as HTMLInputElement).value),slider.label)"/><output>{{Number(modelValue[slider.key]).toFixed(slider.step>=1?0:slider.step<.01?3:2)}}</output><button class="fx-param-reset" :aria-label="`恢复${slider.label}默认值`" @click="update(slider.key,DEFAULT_MUSIC_FX[slider.key],slider.label)"><RotateCcw :size="12" :stroke-width="1.75"/></button></div>
   </div>
  </section><p v-if="!groups.length" class="console-empty">没有匹配的设置</p>
 </aside>
</template>
<style scoped>
.mineradio-visual-console{--glass-bg:var(--bp-surface-player,rgba(20,21,24,.94));--glass-shadow:0 18px 55px #0006;--fc-accent:var(--bp-brand-primary,#f3903f);--fc-accent-rgb:var(--bp-brand-primary-rgb,243,144,63);position:absolute;inset:auto 20px var(--music-queue-bottom,138px) auto;width:min(380px,calc(100% - 28px));max-height:calc(100% - var(--music-queue-bottom,138px) - 18px);padding:10px 12px 18px;border-radius:var(--bp-radius-lg,16px);color:#edf1f7;background:var(--glass-bg);z-index:32;animation:none;transform:none}
.mineradio-visual-console.show{right:20px;opacity:1;pointer-events:auto;transform:none}
.console-chrome{position:sticky;top:-10px;z-index:4;margin:-2px -8px 8px;padding:6px 8px;background:rgba(24,24,28,.95);border:1px solid rgba(255,255,255,.12);border-radius:var(--bp-radius-md,12px);backdrop-filter:blur(24px);box-shadow:0 8px 24px #0005}
.console-tools{display:flex;gap:6px;margin:0 0 6px;padding:3px 4px;border:1px solid rgba(255,255,255,.1);border-radius:var(--bp-radius-sm,8px);background:rgba(255,255,255,.04);min-height:30px;align-items:center}
.console-tools button{display:flex;gap:4px;align-items:center;justify-content:center;flex:none;padding:0 7px}
.console-tools button:disabled{opacity:.35}
.console-search{display:flex;align-items:center;gap:6px;border:0;padding:0 6px;min-width:0;flex:1}
.console-search input{background:none;border:0;color:inherit;min-width:0;width:100%;font-size:11.5px;height:28px;outline:0}
.console-tools .fx-mini-btn{min-height:26px;height:26px;padding:0 7px;font-size:11px;border-radius:7px}
.console-tools .console-close{padding:4px;min-width:24px;min-height:24px;display:grid;place-items:center;color:rgba(255,255,255,.7);background:none;border:0;cursor:pointer}
nav{display:grid;grid-template-columns:repeat(6,1fr);gap:2px;border:0;padding:0}
nav button{background:none;color:rgba(255,255,255,.65);border:0;border-radius:8px;font-size:11px;padding:7px 0;min-height:28px;cursor:pointer}
nav button.active{color:#fff;background:rgba(255,255,255,.12);box-shadow:inset 0 0 0 1px rgba(255,255,255,.18)}
nav button:focus-visible,.fx-fold-head:focus-visible,.console-close:focus-visible,.fx-param-reset:focus-visible{outline:2px solid var(--bp-border-focus,#f3903f);outline-offset:2px}
.mineradio-visual-console .fx-console-group{border-radius:12px;margin-bottom:9px}
.mineradio-visual-console .fx-fold-head{display:flex!important;align-items:center;justify-content:space-between;width:100%;background:none;border:0;text-align:left;font:inherit;min-height:48px;padding:10px 12px!important;cursor:pointer;color:#edf1f7}
.mineradio-visual-console .fx-fold-title{display:grid;gap:4px}
.mineradio-visual-console .fx-fold-title strong{font-size:12px;font-weight:600}
.mineradio-visual-console .fx-fold-title small{font-size:11px;line-height:1.45;color:rgba(255,255,255,.55)}
.fx-fold.open .arrow{transform:rotate(90deg)}
.mineradio-visual-console .fx-fold-body{padding:0 10px 10px}
.mineradio-visual-console .fx-fold-body[hidden]{display:none!important}
.mineradio-visual-console .fx-fold-body .fx-slider{display:grid;grid-template-columns:minmax(74px,88px) minmax(0,1fr) 38px 24px;align-items:center;gap:7px;min-height:36px;padding:7px 9px;border-radius:11px;margin:8px 0}
.mineradio-visual-console .fx-slider label{display:block;white-space:normal;line-height:1.4;font-size:11px;color:rgba(255,255,255,.78)}
.mineradio-visual-console .fx-slider input[type=range]{accent-color:var(--bp-brand-primary,#f3903f);height:18px}
.mineradio-visual-console .fx-slider output{font-size:11px;color:rgba(255,255,255,.65);text-align:right;font-variant-numeric:tabular-nums}
.fx-param-reset{display:grid;place-items:center;border:1px solid rgba(255,255,255,.2)!important;border-radius:50%;width:22px;height:22px;padding:3px!important;background:rgba(0,0,0,.22)!important;color:rgba(255,255,255,.7);cursor:pointer}
.console-switches{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:8px 0}
.console-switches label{box-sizing:border-box;display:flex;justify-content:space-between;align-items:center;gap:8px;min-width:0;min-height:38px;margin:0;padding:8px 10px;font-size:11.5px;line-height:1.3;color:rgba(255,255,255,.82);border:1px solid rgba(255,255,255,.12);border-radius:11px;background:rgba(0,0,0,.45);cursor:pointer}
.lyric-color-row{display:flex;gap:10px;align-items:center;margin:10px 0}
.lyric-color-row>span{flex:1;font-size:11.5px}
.lyric-color-row small{display:block;color:rgba(255,255,255,.55);font-size:11px}
.lyric-color-row .fx-mini-btn{flex:none;width:48px}
.console-choice{border:0;padding:0;margin:12px 0;display:flex;gap:5px;flex-wrap:wrap}
.console-choice legend{font-size:11px;margin-bottom:8px;color:rgba(255,255,255,.65)}
.console-choice .fx-mini-btn{min-width:46px;flex:1;padding:0 8px}
.console-history{display:flex;flex-direction:column;max-height:150px;overflow:auto;background:#080b10;border-radius:8px;padding:6px}
.console-history button{background:none;border:0;color:#d4d4d8;text-align:left;padding:6px;cursor:pointer}
.console-empty{color:#a1a1aa;text-align:center;font-size:12px}
.custom-font-controls{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}
.custom-font-row{display:flex;gap:3px;max-width:100%}
.custom-font-row>button:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.custom-font-controls small,.custom-font-controls p{width:100%;font-size:11px;line-height:1.5;color:rgba(255,255,255,.62)}
.custom-font-controls .fx-mini-btn{padding:5px 8px}
.custom-font-controls button:disabled{opacity:.4;cursor:default}
@media(max-width:500px){.mineradio-visual-console{width:calc(100% - 24px);right:12px}.mineradio-visual-console.show{right:12px}}
</style>

<style scoped>
.mineradio-visual-console .fx-slider input[type=range]{appearance:none;-webkit-appearance:none;width:100%;min-width:0;height:18px;margin:0;background:transparent;cursor:pointer;outline-offset:4px}
.mineradio-visual-console .fx-slider input[type=range]::-webkit-slider-runnable-track{height:6px;border:1px solid #aaa8;border-radius:999px;background:linear-gradient(to right,#fff 0 var(--range-fill),#424444 var(--range-fill) 100%)}
.mineradio-visual-console .fx-slider input[type=range]::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:13px;height:13px;margin-top:-4.5px;border:0;border-radius:50%;background:#fff;box-shadow:0 0 1px #fff8}
.mineradio-visual-console .fx-slider input[type=range]::-moz-range-track{height:4px;border:1px solid #aaa8;border-radius:999px;background:#424444}
.mineradio-visual-console .fx-slider input[type=range]::-moz-range-progress{height:4px;border-radius:999px;background:#fff}
.mineradio-visual-console .fx-slider input[type=range]::-moz-range-thumb{width:13px;height:13px;border:0;border-radius:50%;background:#fff}
.custom-font-controls{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}.custom-font-row{display:flex;gap:3px;max-width:100%}.custom-font-row>button:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.custom-font-controls small,.custom-font-controls p{width:100%;font-size:10px;line-height:1.5;color:#ffffff80}.custom-font-controls .fx-mini-btn{padding:5px 8px}.custom-font-controls button:disabled{opacity:.4;cursor:default}
</style>

<style scoped>
/* The archived sheet ends in a later black-panel theme. Restore this selected reference's glass treatment explicitly. */
.mineradio-visual-console{background:var(--saved-panel-glass-bg)!important;box-shadow:var(--saved-panel-glass-shadow)!important;backdrop-filter:var(--saved-panel-glass-filter)!important;-webkit-backdrop-filter:var(--saved-panel-glass-filter)!important}
.mineradio-visual-console .fx-fold,.mineradio-visual-console .fx-slider,.mineradio-visual-console .fx-mini-btn{background:var(--saved-button-glass-bg)!important;box-shadow:var(--saved-button-glass-shadow)!important;backdrop-filter:var(--saved-button-glass-filter)!important;-webkit-backdrop-filter:var(--saved-button-glass-filter)!important}
.custom-font-controls{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}.custom-font-row{display:flex;gap:3px;max-width:100%}.custom-font-row>button:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.custom-font-controls small,.custom-font-controls p{width:100%;font-size:10px;line-height:1.5;color:#ffffff80}.custom-font-controls .fx-mini-btn{padding:5px 8px}.custom-font-controls button:disabled{opacity:.4;cursor:default}
</style>

<style scoped>
.console-font-choice,.console-quality-choice{border:0;padding:0;margin:12px 0}
.console-font-choice legend,.console-quality-choice legend{font-size:11px;margin-bottom:8px;color:#ffffff80}
.custom-font-controls{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}.custom-font-row{display:flex;gap:3px;max-width:100%}.custom-font-row>button:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.custom-font-controls small,.custom-font-controls p{width:100%;font-size:10px;line-height:1.5;color:#ffffff80}.custom-font-controls .fx-mini-btn{padding:5px 8px}.custom-font-controls button:disabled{opacity:.4;cursor:default}
</style>
