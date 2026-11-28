<script setup lang="ts">
import ContentLoading from '@/features/files/electron/ContentLoading.vue'
import {ref,onMounted,onUnmounted} from 'vue'
import {loadPodcast,type Episode} from './podcasts'
import useMusicPlayer from './electron/store/musicplayerstore'
const props=defineProps<{url:string;title:string}>(),emit=defineEmits<{close:[]}>(),rows=ref<Episode[]>([]),error=ref(''),loading=ref(true),controller=new AbortController();let disposed=false
onMounted(async()=>{try{const result=await loadPodcast(props.url,controller.signal);if(!disposed)rows.value=result}catch(e){if(!disposed)error.value=String((e as Error).message)}finally{loading.value=false}})
onUnmounted(()=>{disposed=true;controller.abort()})
function play(row:Episode){const track={user_id:'public',drive_id:'public',file_id:row.id,parent_file_id:props.url,file_name:row.title,local_url:row.url};useMusicPlayer().loadMusic({...track,parent_file_name:props.title,encType:'',password:'',playlist:[track]});emit('close')}
</script><template><section class="podcast-episodes"><header><button @click="emit('close')">返回</button><h2>{{title}}</h2></header><ContentLoading v-if="loading" label="正在读取节目"/><p v-if="error" class="podcast-load-error" role="alert">{{error}}</p><p v-if="!loading&&!error&&!rows.length">此订阅中没有可播放节目</p><ul><li v-for="row in rows" :key="row.id"><button @click="play(row)">{{row.title}}</button><small>{{row.published}}</small></li></ul></section></template><style scoped>.podcast-episodes{padding:24px;position:absolute;inset:0;overflow:auto;background:var(--background);z-index:20}.podcast-episodes header{display:flex;gap:16px;align-items:center}.podcast-episodes li{padding:14px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between}.podcast-episodes button{cursor:pointer;text-align:left;color:var(--foreground);font:inherit;background:transparent;border:0}</style>

<style scoped>.podcast-load-error{min-height:220px;display:flex;align-items:center;justify-content:center;text-align:center;overflow-wrap:anywhere;color:var(--muted-text)}</style>
