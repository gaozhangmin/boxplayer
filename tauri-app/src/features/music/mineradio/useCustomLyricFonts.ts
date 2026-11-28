import {onMounted,onBeforeUnmount,ref} from 'vue'
import {CustomLyricFontLibrary,type CustomFontState} from './customLyricFonts'

const library=new CustomLyricFontLibrary(),listeners=new Set<()=>void>()
let channel:BroadcastChannel|undefined
function notify(){for(const listener of listeners)listener()}
export function useCustomLyricFonts(onReady?:()=>void){
  const state=ref<CustomFontState>(library.state),busy=ref(false),error=ref('')
  let mounted=false
  const sync=()=>{if(!mounted)return;state.value=library.state;onReady?.()}
  async function refresh(){try{await library.refresh();if(mounted)error.value='';notify()}catch{if(mounted)error.value='自定义字体未能加载，已保留原记录；可重试'}}
  async function run<T>(action:()=>Promise<T>):Promise<T|undefined>{
    if(busy.value)return
    busy.value=true;error.value=''
    try{const result=await action();notify();channel?.postMessage('changed');return result}
    catch(reason){error.value=reason instanceof Error?reason.message:'字体操作未完成，请重试'}
    finally{busy.value=false}
  }
  onMounted(()=>{
    mounted=true;listeners.add(sync)
    if(!channel&&typeof BroadcastChannel==='function'){channel=new BroadcastChannel('boxplayer-custom-lyric-fonts');channel.onmessage=()=>{void refresh()}}
    void refresh()
  })
  onBeforeUnmount(()=>{mounted=false;listeners.delete(sync);if(!listeners.size){channel?.close();channel=undefined}})
  return {state,busy,error,refresh,upload:(file:File)=>run(()=>library.upload(file)),remove:(id:string)=>run(()=>library.remove(id)),restore:()=>run(()=>library.restore())}
}
