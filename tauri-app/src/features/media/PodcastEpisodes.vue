<script setup lang="ts">
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import {ref,watch,onUnmounted} from 'vue'
import {useI18n} from '@/lib/i18n'
import {retryWithFocus} from '@/lib/retryFocus'
import {loadPodcast,type Episode} from './podcasts'
import useMusicPlayer from './electron/store/musicplayerstore'
const props=defineProps<{url:string;title:string}>(),emit=defineEmits<{close:[]}>(),rows=ref<Episode[]>([]),error=ref(''),loading=ref(true)
const {t,language}=useI18n(), region=ref<HTMLElement>()
function retry(event: MouseEvent){return retryWithFocus(event,region.value,reload,'.podcast-retry, li button, [data-empty]')}
let controller:AbortController|undefined
async function reload(){
  controller?.abort()
  const target=new AbortController();controller=target
  loading.value=true;error.value='';rows.value=[]
  try{const result=await loadPodcast(props.url,target.signal);if(!target.signal.aborted)rows.value=result}
  catch(e){if(!target.signal.aborted)error.value=e instanceof Error?e.message:String(e)}
  finally{if(!target.signal.aborted)loading.value=false}
}
watch(()=>props.url,reload,{immediate:true})
onUnmounted(()=>controller?.abort())
function play(row:Episode){const track={user_id:'public',drive_id:'public',file_id:row.id,parent_file_id:props.url,file_name:row.title,local_url:row.url};useMusicPlayer().loadMusic({...track,parent_file_name:props.title,encType:'',password:'',playlist:[track]});emit('close')}
</script><template><section ref="region" class="podcast-episodes" tabindex="-1" :aria-label="title"><header><button @click="emit('close')">{{t('back')}}</button><h2>{{title}}</h2></header><ContentLoading v-if="loading" :label="language==='en' ? 'Loading episodes' : '正在读取节目'"/><div v-if="error" class="podcast-load-error"><p role="alert">{{error}}</p><button type="button" class="podcast-retry" @click="retry">{{t('retry')}}</button></div><p v-if="!loading&&!error&&!rows.length" data-empty tabindex="-1" role="status">{{language==='en' ? 'No playable episodes in this feed.' : '此订阅中没有可播放节目'}}</p><ul><li v-for="row in rows" :key="row.id"><button @click="play(row)">{{row.title}}</button><small>{{row.published}}</small></li></ul></section></template><style scoped>.podcast-episodes{padding:24px;position:absolute;inset:0;overflow:auto;background:var(--background);z-index:20}.podcast-episodes header{display:flex;gap:16px;align-items:center}.podcast-episodes li{padding:14px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between}.podcast-episodes button{cursor:pointer;text-align:left;color:var(--foreground);font:inherit;background:transparent;border:0}</style>

<style scoped>.podcast-load-error{min-height:220px;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;text-align:center;overflow-wrap:anywhere;color:var(--muted-text)}.podcast-episodes .podcast-retry{padding:6px 16px;border-radius:7px;background:var(--secondary);color:var(--foreground)}</style>
