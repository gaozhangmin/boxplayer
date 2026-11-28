<script setup lang="ts">
import {computed,ref,onBeforeUnmount} from 'vue'
import {Search,Undo2,History,X,RotateCcw,ChevronRight} from 'lucide-vue-next'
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
  <div class="console-tools"><label class="console-search"><Search :size="14"/><input v-model="query" aria-label="搜索视觉控制台功能" placeholder="搜索功能，如：粒子、歌词"/></label><button class="fx-mini-btn" :disabled="!history.length" title="撤销上一步设置" @click="undo()"><Undo2 :size="13"/> 撤销</button><button class="fx-mini-btn" :aria-expanded="historyOpen" @click="historyOpen=!historyOpen"><History :size="13"/> 历史</button><button class="console-close" aria-label="关闭视觉控制台" @click="emit('close')"><X :size="14"/></button></div>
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
    <div v-if="group.toggles" class="console-switches"><label v-for="toggle in group.toggles" :key="toggle.key"><span>{{toggle.label}}</span><input type="checkbox" role="switch" :checked="!!modelValue[toggle.key]" :aria-label="toggle.label" @change="update(toggle.key,($event.target as HTMLInputElement).checked,toggle.label)"/></label></div>
    <SonicAudioPanel v-if="group.id==='sonic-audio'" :active="visible&&(open.has(group.id)||!!query)" :automatic="modelValue.sonicAudioAutoTrack" :read="readSonicAudio"/>
    <div v-for="color in group.colors" :key="color.key" class="lyric-color-row"><input type="color" class="lyric-color-picker" :value="modelValue[color.key]" :aria-label="color.label" @input="update(color.key,($event.target as HTMLInputElement).value,color.label)"/><span>{{color.label}}<small>{{modelValue[color.key]}}</small></span><button class="fx-mini-btn ghost" @click="resetColor(color.key,color.label)">默认</button></div>
    <div v-for="slider in group.sliders" :key="slider.key" class="fx-slider"><label :for="`fx-${slider.key}`">{{slider.label}}</label><input :id="`fx-${slider.key}`" type="range" :min="slider.min" :max="slider.max" :step="slider.step" :value="modelValue[slider.key]" :style="{'--range-fill': `${Math.max(0,Math.min(100,(Number(modelValue[slider.key])-slider.min)/(slider.max-slider.min)*100))}%`}" @input="update(slider.key,Number(($event.target as HTMLInputElement).value),slider.label)"/><output>{{Number(modelValue[slider.key]).toFixed(slider.step>=1?0:slider.step<.01?3:2)}}</output><button class="fx-param-reset" :aria-label="`恢复${slider.label}默认值`" @click="update(slider.key,DEFAULT_MUSIC_FX[slider.key],slider.label)"><RotateCcw :size="12"/></button></div>
   </div>
  </section><p v-if="!groups.length" class="console-empty">没有匹配的设置</p>
 </aside>
</template>
<style scoped>
.mineradio-visual-console{--glass-bg:rgba(15,17,21,.94);--glass-shadow:0 18px 55px #0006;--fc-accent-rgb:210,220,232;position:absolute;inset:auto 20px 138px auto;width:min(444px,calc(100% - 32px));max-height:calc(100% - 170px);color:#edf1f7;background:var(--glass-bg);z-index:32;animation:none;transform:none;scrollbar-gutter:stable}
.mineradio-visual-console.show{right:20px;opacity:1;pointer-events:auto;transform:none}
.fx-head{display:flex;align-items:center;gap:8px}.fx-head>div{flex:1}.fx-head .fx-mini-btn{flex:none;width:auto;padding:0 10px}.fx-sub{font-size:9px;letter-spacing:1.3px;color:#ffffff60;margin-top:5px}.console-close{background:transparent;border:0;color:#aaa;cursor:pointer}.console-tools{display:flex;gap:6px;margin:16px 0 10px}.console-tools button{display:flex;gap:4px;align-items:center;justify-content:center;flex:none;padding:0 8px}.console-tools button:disabled{opacity:.35}.console-search{display:flex;align-items:center;gap:6px;border:1px solid #ffffff18;border-radius:8px;padding:0 8px;min-width:0;flex:1}.console-search input{background:none;border:0;color:inherit;min-width:0;width:100%;font-size:11px;height:30px;outline:0}nav{display:grid;grid-template-columns:repeat(6,1fr);gap:3px;border-bottom:1px solid #ffffff10;padding:0 0 10px}nav button{background:none;color:#ffffff70;border:0;border-radius:8px;font-size:11px;padding:8px 0;cursor:pointer}nav button.active{color:#fff;background:#ffffff12}nav button:focus-visible,.fx-fold-head:focus-visible{outline:2px solid #a6c2df}.fx-fold-head{width:100%;background:none;border:0;text-align:left;font:inherit}.fx-fold-body{padding-top:4px}.fx-slider{margin:13px 0}.fx-slider>label{display:flex;justify-content:space-between;font-size:11px;color:#ffffffa6}.console-range{display:flex;align-items:center;gap:9px;margin-top:6px}.console-range input{flex:1;min-width:0;accent-color:#b3c3d5}.console-range button{border:0;background:transparent;color:#ffffff60;padding:4px;cursor:pointer}.console-switches label{display:flex;justify-content:space-between;align-items:center;font-size:11px;margin:10px 0}.console-switches input{accent-color:#b3c3d5}.lyric-color-row{display:flex;gap:10px;align-items:center;margin:10px 0}.lyric-color-row>span{flex:1;font-size:11px}.lyric-color-row small{display:block;color:#ffffff50;font-size:9px}.lyric-color-row .fx-mini-btn{flex:none;width:48px}.console-choice{border:0;padding:0;margin:12px 0;display:flex;gap:5px;flex-wrap:wrap}.console-choice legend{font-size:11px;margin-bottom:8px;color:#ffffff80}.console-choice .fx-mini-btn{min-width:46px;flex:1;padding:0 8px}.console-history{display:flex;flex-direction:column;max-height:150px;overflow:auto;background:#080b10;border-radius:8px;padding:6px}.console-history button{background:none;border:0;color:#b7c6d9;text-align:left;padding:6px;cursor:pointer}.console-empty{color:#9da7b4;text-align:center;font-size:12px}
@media(max-width:600px){.mineradio-visual-console{bottom:148px;right:12px;max-height:calc(100% - 180px)}}
.custom-font-controls{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}.custom-font-row{display:flex;gap:3px;max-width:100%}.custom-font-row>button:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.custom-font-controls small,.custom-font-controls p{width:100%;font-size:10px;line-height:1.5;color:#ffffff80}.custom-font-controls .fx-mini-btn{padding:5px 8px}.custom-font-controls button:disabled{opacity:.4;cursor:default}
</style>

<style scoped>
.mineradio-visual-console .fx-fold-head{display:flex!important;align-items:center;justify-content:space-between;padding:13px 12px;cursor:pointer;color:#edf1f7}
.mineradio-visual-console .fx-fold-title{display:grid;gap:5px}.mineradio-visual-console .fx-fold-title strong{font-size:12px}.mineradio-visual-console .fx-fold-title small{font-size:10px;color:#ffffff60}
.mineradio-visual-console .fx-fold-body .fx-slider{display:grid;grid-template-columns:minmax(78px,92px) minmax(0,1fr) 38px 24px;align-items:center;gap:8px;margin:8px 0;padding:9px 10px}.mineradio-visual-console .fx-slider label{display:block;white-space:normal;line-height:1.4}.mineradio-visual-console .fx-slider output{font-size:10px;color:#ffffff80;text-align:right;font-variant-numeric:tabular-nums}.fx-param-reset{display:grid;place-items:center;padding:4px;border:0;background:transparent;color:#ffffff70;cursor:pointer}.mineradio-visual-console .fx-fold-body[hidden]{display:none!important}
.custom-font-controls{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}.custom-font-row{display:flex;gap:3px;max-width:100%}.custom-font-row>button:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.custom-font-controls small,.custom-font-controls p{width:100%;font-size:10px;line-height:1.5;color:#ffffff80}.custom-font-controls .fx-mini-btn{padding:5px 8px}.custom-font-controls button:disabled{opacity:.4;cursor:default}
</style>

<style scoped>
.mineradio-visual-console {
  --saved-panel-glass-bg: rgba(20, 12, 12, .68);
  --saved-panel-glass-filter: blur(12px) saturate(1.8) brightness(1.16);
  --saved-panel-glass-svg-filter: url(#mineradio-control-glass-filter) saturate(1);
  --saved-panel-glass-shadow: inset 0 0 2px 1px rgba(255, 255, 255, .35), inset 0 0 10px 4px rgba(255, 255, 255, .15), 0 4px 16px rgba(17, 17, 26, .05), 0 8px 24px rgba(17, 17, 26, .05), 0 16px 56px rgba(17, 17, 26, .05), inset 0 4px 16px rgba(17, 17, 26, .05), inset 0 8px 24px rgba(17, 17, 26, .05), inset 0 16px 56px rgba(17, 17, 26, .05);
  --saved-panel-glass-radius: 50px;
  --saved-button-glass-bg: rgba(36, 12, 10, .48);
  --saved-button-glass-filter: blur(12px) saturate(1.8) brightness(1.16);
  --saved-button-glass-svg-filter: url(#mineradio-control-glass-filter) saturate(1);
  --saved-button-glass-shadow: inset 0 0 2px 1px rgba(255, 255, 255, .34), inset 0 0 10px 4px rgba(255, 255, 255, .13), 0 10px 30px rgba(0, 0, 0, .18);
  --saved-button-glass-hover-bg: rgba(255, 255, 255, .055);
  --saved-button-glass-hover-shadow: inset 0 0 2px 1px rgba(255, 255, 255, .42), inset 0 0 12px 5px rgba(255, 255, 255, .17), 0 12px 34px rgba(0, 0, 0, .22), 0 0 18px rgba(255, 255, 255, .06);
  --fc-accent:#fff;--fc-accent-rgb:255,255,255;
  width:min(360px,calc(100% - 28px));padding:10px 12px 18px;bottom:var(--music-queue-bottom,138px);max-height:calc(100% - var(--music-queue-bottom,138px) - 18px);border-radius:18px;scrollbar-gutter:auto;
}
.console-chrome{position:sticky;top:-10px;z-index:4;margin:-2px -8px 8px;padding:5px 6px 6px;background:rgba(28,21,21,.94);border:1px solid #ffffff18;border-radius:14px;backdrop-filter:blur(24px);box-shadow:0 8px 24px #0005}
.console-tools{gap:4px;margin:0 0 5px;padding:3px;border:1px solid #ffffff14;border-radius:10px;background:#ffffff04;min-height:27px;align-items:center}
.console-search{border:0;padding:0 6px;gap:6px}.console-search input{height:26px;font-size:10px}.console-tools .fx-mini-btn{min-height:25px;height:25px;padding:0 5px;font-size:9px;border-radius:7px}.console-tools .console-close{padding:2px;min-width:16px;display:grid;place-items:center;color:#a6a1a1;background:none;border:0}
nav{border:0;padding:0;gap:2px}nav button{font-size:10px;padding:7px 0;min-height:27px;border-radius:8px;color:#aaa}nav button.active{background:#ffffff1a;box-shadow:inset 0 0 1px 1px #ffffff40,0 3px 12px #0004;color:#fff}
.mineradio-visual-console .fx-console-group{border-radius:12px;margin-bottom:9px}.mineradio-visual-console .fx-console-group-head{min-height:48px;padding:10px!important}.mineradio-visual-console .fx-fold-title strong{font-size:11px}.mineradio-visual-console .fx-fold-title small{font-size:9px;line-height:1.5;color:#ffffff58}.fx-fold.open .arrow{transform:rotate(90deg)}
.mineradio-visual-console .fx-fold-body{padding:0 10px 10px}.mineradio-visual-console .fx-fold-body .fx-slider{grid-template-columns:minmax(68px,80px) minmax(0,1fr) 34px 24px;gap:7px;min-height:36px;padding:7px 9px;border-radius:11px;margin:8px 0}.mineradio-visual-console .fx-slider label{font-size:9.5px;color:#ffffff80}.mineradio-visual-console .fx-slider input[type=range]{accent-color:#fff;height:18px}.mineradio-visual-console .fx-slider output{font-size:9px;color:#ffffff66}.fx-param-reset{border:1px solid #ffffff24!important;border-radius:50%;width:22px;height:22px;padding:3px!important;background:#0003!important}
.console-switches{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:8px 0}.console-switches label{box-sizing:border-box;min-width:0;min-height:34px;margin:0;padding:8px 10px;font-size:10px;line-height:1.3;color:#ffffff8c;border:1px solid #ffffff14;border-radius:11px;background:#0008;cursor:pointer}.console-switches input{appearance:none;flex:none;width:7px;height:7px;margin-left:7px;border:0;border-radius:50%;background:#3e3b3b;cursor:pointer}.console-switches input:checked{background:#eee;box-shadow:0 0 7px #ffffff30}.console-switches input:focus-visible{outline:2px solid #b7d7e9;outline-offset:4px}
@media(max-width:500px){.mineradio-visual-console{width:calc(100% - 24px);right:12px}.mineradio-visual-console.show{right:12px}}
.custom-font-controls{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}.custom-font-row{display:flex;gap:3px;max-width:100%}.custom-font-row>button:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.custom-font-controls small,.custom-font-controls p{width:100%;font-size:10px;line-height:1.5;color:#ffffff80}.custom-font-controls .fx-mini-btn{padding:5px 8px}.custom-font-controls button:disabled{opacity:.4;cursor:default}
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
