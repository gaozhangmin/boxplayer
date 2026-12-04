<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import QRCode from 'qrcode'
import { X, CircleUserRound, BadgeCheck, RefreshCw, UserRoundPlus, ExternalLink, LogOut } from 'lucide-vue-next'
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from 'reka-ui'
import { Button } from '@/components/ui/button'
import { nativeCall, asAppError } from '@/platform/native'
import { useFileSourcesStore } from '@/stores/fileSources'
import type { Account } from './contracts'
import { useMembershipStore } from '@/stores/membership'
import { storeToRefs } from 'pinia'
const emit=defineEmits<{close:[]}>(),sources=useFileSourcesStore()
const accounts=computed(()=>sources.accounts.filter(a=>a.providerId==='boxplayer'))
const memberStore=useMembershipStore()
const {selectedId:selected,membership}=storeToRefs(memberStore)
const busy=ref(false),error=ref(''),qr=ref(''),code=ref(''),confirm=ref(false)
const tier=computed(()=>membership.value?.isPro?memberStore.label:'标准账户')
const activeMember = computed(() => !!selected.value && membership.value?.accountId === selected.value && membership.value.isPro && !qr.value)
const period = computed(() => {
  const value = membership.value
  if (!value) return ''
  if (value.currentPeriodEnd) {
    const end = new Date(value.currentPeriodEnd)
    if (Number.isFinite(end.getTime())) return '有效期至 ' + end.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
  }
  return [value.productId, value.plan].some(id => /(?:^|[._])(?:lifetime|lifetimely)$/.test(id || '')) ? '终身会员' : ''
})
let alive=true,sequence=0,requestId='',sessionId='',timer:ReturnType<typeof setTimeout>|undefined
function cancel(){clearTimeout(timer);if(requestId)void nativeCall('auth_cancel',{requestId}).catch(()=>{});if(sessionId)void nativeCall('boxplayer_cancel',{sessionId}).catch(()=>{});requestId='';sessionId='';qr.value='';code.value=''}
async function refresh(){const generation=++sequence;error.value='';if(!selected.value)return;busy.value=true;await memberStore.refresh();if(alive&&sequence===generation){error.value=memberStore.error;busy.value=false}}
async function login(){cancel();const generation=++sequence;busy.value=true;memberStore.invalidate();error.value='';requestId=crypto.randomUUID();try{const result=await nativeCall<{sessionId:string;content:string;userCode:string;interval:number;expiresIn:number}>('boxplayer_begin',{requestId});if(!alive||generation!==sequence){void nativeCall('boxplayer_cancel',{sessionId:result.sessionId}).catch(()=>{});return}requestId='';sessionId=result.sessionId;const image=await QRCode.toDataURL(result.content,{width:240,margin:2});if(!alive||generation!==sequence)return;qr.value=image;code.value=result.userCode;busy.value=false;poll(generation,result.sessionId,Math.max(2,result.interval)*1000,Date.now()+result.expiresIn*1000)}catch(cause){if(alive&&generation===sequence){cancel();error.value=asAppError(cause).message;busy.value=false}}}
function poll(generation:number,id:string,interval:number,expires:number){timer=setTimeout(async()=>{if(!alive||generation!==sequence)return;if(Date.now()>=expires){cancel();error.value='二维码已过期，请重新登录';return}try{const result=await nativeCall<{pending:boolean;account?:Account}>('boxplayer_poll',{sessionId:id});if(!alive||generation!==sequence)return;if(result.pending){poll(generation,id,interval,expires);return}if(result.account?.providerId!=='boxplayer')throw new Error('账号确认响应无效');cancel();await sources.refresh();if(!alive||generation!==sequence)return;selected.value=result.account.id;await refresh()}catch(cause){if(alive&&generation===sequence){cancel();error.value=asAppError(cause).message}}},interval)}
async function logout(){if(!confirm.value){confirm.value=true;return}const id=selected.value;cancel();++sequence;busy.value=true;memberStore.invalidate();try{await nativeCall('account_remove',{accountId:id});await sources.refresh();selected.value=accounts.value[0]?.id||'';confirm.value=false}catch(cause){if(alive)error.value=asAppError(cause).message}finally{if(alive)busy.value=false}}
async function purchase(){try{await nativeCall('open_website',{target:'pro'})}catch(cause){if(alive)error.value=asAppError(cause).message}}
async function browserLogin(){if(!sessionId)return;try{await nativeCall('boxplayer_browser',{sessionId})}catch(cause){if(alive)error.value=asAppError(cause).message}}
onMounted(async()=>{try{await sources.refresh();if(!alive)return;if(!accounts.value.some(a=>a.id===selected.value))memberStore.select(accounts.value[0]?.id||'');await refresh()}catch(cause){if(alive)error.value=asAppError(cause).message}})
onUnmounted(()=>{alive=false;++sequence;cancel()})
function onFocus(){if(!busy.value&&!qr.value)void memberStore.refresh({maxAgeMs:30_000})}
onMounted(()=>window.addEventListener('focus',onFocus))
onUnmounted(()=>window.removeEventListener('focus',onFocus))
</script>
<template>
 <DialogRoot :open="true" @update:open="open=>{if(!open)emit('close')}"><DialogPortal><DialogOverlay class="bp-account-overlay"/><DialogContent class="bp-account-dialog" :class="{ 'member-dialog': activeMember }">
  <header><button aria-label="关闭 BoxPlayer 账号" @click="emit('close')"><X :size="21"/></button><DialogTitle>{{ activeMember ? '我的会员' : 'BoxPlayer 账号' }}</DialogTitle></header>
  <template v-if="activeMember">
    <section class="member-pass">
      <span class="member-state"><BadgeCheck :size="14" />会员有效</span>
      <DialogDescription class="member-tier">{{ tier }}</DialogDescription>
      <p v-if="period" class="member-period">{{ period }}</p>
    </section>
    <div class="member-details">
      <div class="member-account">
        <CircleUserRound :size="22" aria-hidden="true"/>
        <div><span class="identity-label">当前账号</span>
          <select v-if="accounts.length > 1" aria-label="当前 BoxPlayer 账号" v-model="selected" :disabled="busy" @change="confirm=false;refresh()">
            <option v-for="account in accounts" :key="account.id" :value="account.id">{{ account.name }}</option>
          </select>
          <strong v-else>{{ accounts[0]?.name }}</strong>
        </div>
      </div>
      <button type="button" :disabled="busy" @click="refresh"><RefreshCw/>刷新会员状态</button>
      <button type="button" @click="purchase"><ExternalLink/>在官网查看会员方案</button>
    </div>
    <p v-if="error || memberStore.error" role="alert">{{ error || memberStore.error }}</p>
    <div class="member-actions">
      <Button variant="outline" :disabled="busy" @click="login"><UserRoundPlus :size="16"/>登录其他账号</Button>
      <Button variant="ghost" :disabled="busy" @click="logout"><LogOut :size="15"/>{{ confirm?'确认退出本机账号':'退出登录' }}</Button>
      <Button v-if="confirm" variant="ghost" @click="confirm=false">取消</Button>
    </div>
  </template>
  <template v-else>
  <DialogDescription class="description">登录以查看会员权益，网盘和媒体服务器账号独立管理。</DialogDescription>
  <CircleUserRound class="avatar" :size="48"/>
  <select v-if="accounts.length" v-model="selected" aria-label="BoxPlayer 账号" :disabled="busy||!!qr" @change="confirm=false;refresh()"><option v-for="account in accounts" :key="account.id" :value="account.id">{{ account.name }}</option></select>
  <strong v-if="membership">{{ tier }}</strong><p v-if="membership?.currentPeriodEnd" class="description">有效期至 {{ new Date(membership.currentPeriodEnd).toLocaleDateString() }}</p>
  <p v-if="error || memberStore.error" role="alert">{{ error || memberStore.error }}</p>
  <div v-if="qr" class="qr"><img :src="qr" alt="BoxPlayer 账号登录二维码"/><strong>{{ code }}</strong><p>扫码或在浏览器中登录后确认</p><Button variant="outline" @click="browserLogin">在浏览器登录</Button><Button variant="ghost" @click="++sequence;cancel()">取消登录</Button></div>
  <Button v-else :disabled="busy" @click="login">{{ busy?'正在读取…':accounts.length?'登录其他 BoxPlayer 账号':'扫码登录 BoxPlayer' }}</Button>
  <div v-if="selected&&!qr" class="actions"><Button variant="ghost" :disabled="busy" @click="refresh">刷新会员状态</Button><Button variant="ghost" :disabled="busy" @click="logout">{{ confirm?'确认退出本机账号':'退出登录' }}</Button><Button v-if="confirm" variant="ghost" @click="confirm=false">取消</Button></div>
  <Button variant="outline" @click="purchase">在官网查看会员方案</Button>
  </template>
 </DialogContent></DialogPortal></DialogRoot>
</template>
<style scoped>
.bp-account-overlay{position:fixed;inset:0;z-index:110;background:#0002;backdrop-filter:blur(1px)}.bp-account-dialog{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:111;width:min(440px,92vw);max-height:90vh;overflow:auto;background:var(--background);color:var(--foreground);border:1px solid var(--control-border);border-radius:18px;padding:18px 28px 28px;box-shadow:0 20px 70px #0004;display:flex;flex-direction:column;align-items:center;gap:16px;outline:none}.bp-account-dialog header{position:relative;width:100%;min-height:38px;display:grid;place-items:center;font-size:15px;font-weight:600}.bp-account-dialog header button{position:absolute;left:0;top:0;width:36px;height:36px;display:grid;place-items:center;border-radius:50%;border:1px solid var(--control-border);background:var(--control-surface)}.avatar{color:var(--primary);margin-top:8px}.description{font-size:13px;color:var(--muted-text);text-align:center;margin:0}.qr{display:flex;flex-direction:column;align-items:center;gap:10px}.qr img{width:240px;height:240px;max-width:100%;border-radius:10px}[role=alert]{color:#b93838;font-size:13px}.actions{display:flex;flex-wrap:wrap;justify-content:center;gap:4px}select{max-width:100%;padding:8px 12px;background:var(--control-surface);border:1px solid var(--control-border);border-radius:8px}

.member-dialog { width:min(460px,94vw); padding:20px; align-items:stretch; gap:14px; }
.member-dialog header { margin-bottom:2px; }
.member-pass { position:relative; isolation:isolate; overflow:hidden; padding:22px 24px; min-height:142px; display:flex; flex-direction:column; align-items:flex-start; justify-content:center; border-radius:15px; color:#f4fff7; background:linear-gradient(115deg,#173c32,#21533f 64%,#46735a); }
.member-pass::after { content:""; position:absolute; z-index:-1; right:-80px; top:-75px; width:270px; height:270px; border-radius:50%; background:repeating-radial-gradient(circle,transparent 0 6px,#c0edca29 7px,transparent 8px 11px); pointer-events:none; }
.member-state { display:inline-flex; align-items:center; gap:5px; font-size:12px; font-weight:600; color:#d3f8da; }
.member-tier { margin:14px 0 0; font-size:clamp(21px,4vw,29px); font-weight:650; letter-spacing:-.7px; line-height:1.15; }
.member-period { margin:8px 0 0; font-size:13px; color:#deeee3; }
.member-details { border:1px solid var(--control-border); border-radius:12px; overflow:hidden; }
.member-account,.member-details > button { display:flex; align-items:center; gap:12px; padding:12px 16px; }
.member-account > svg { color:var(--primary); flex:none; }
.member-account > div { display:grid; min-width:0; gap:3px; }
.identity-label { font-size:12px; color:var(--muted-text); }
.member-account strong { font-size:14px; overflow-wrap:anywhere; }
.member-details > button { width:100%; text-align:left; color:inherit; background:transparent; border:0; border-top:1px solid var(--control-border); font-size:13px; }
.member-details > button:hover { background:var(--muted); }
.member-details > button svg { width:16px; height:16px; color:var(--muted-text); }
.member-actions { display:flex; flex-wrap:wrap; align-items:center; gap:4px; }
.member-actions > :first-child { margin-right:auto; }
</style>
