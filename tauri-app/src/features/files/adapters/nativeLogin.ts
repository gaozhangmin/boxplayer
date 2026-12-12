import {computed,ref,reactive,onUnmounted,watch} from 'vue'
import QRCode from 'qrcode'
import {asAppError,nativeCall} from '@/platform/native'
import {testHttpConnection} from '@/features/sources/testConnection'
import {accountSave} from '@/features/sources/transport'
import {useFileSourcesStore} from '@/stores/fileSources'
import type {Account} from '@/features/sources/contracts'
import {nativeProvider,getDriveProviderMeta,message} from './sourceServices'
export function useNativeLogin(props:{provider?:string;sourceName?:string},emit:{(event:'connected'):void;(event:'cancel'):void}){
 let requestId=crypto.randomUUID(),opened=false,pendingCancel:Promise<unknown>|undefined
 const loginVisible=ref(true),loginProvider=ref(props.provider||'aliyun'),loginProviders=['aliyun','cloud123','115','139','189','guangya','baidu','pikpak','quark','dropbox','onedrive','box','google','smb','nfs','ftp','webdav','alist']
 const loginCur=ref(props.provider==='aliyun'?1:2),loginStatus=ref<'process'|'error'|'finish'|'wait'>('process'),loginLoading=ref(false),qrCodeUrl=ref(''),qrCodeStatusType=ref<'info'|'error'|'success'>('info'),qrCodeStatusTips=ref('请扫码登录'),busy=ref(false),sms=ref(''),phone=ref(''),code=ref(''),username=ref(''),password=ref('')
 const connectionFailure=ref('');let remoteController:AbortController|undefined
 function cancelRemoteConnection(){remoteController?.abort();void nativeCall('auth_cancel',{requestId}).catch(()=>{})}
 const remoteDriveForm=reactive({name:props.sourceName||'',url:'',username:'',password:'',rootPath:'/',mountPort:'',backupAddresses:''})
 let session='',kind='',timer:ReturnType<typeof setTimeout>|undefined,generation=0,alive=true
 function cancelActiveLogin(){
  remoteController?.abort();remoteController=undefined
  const activeId=requestId;requestId=crypto.randomUUID()
  pendingCancel=nativeCall('auth_cancel',{requestId:activeId}).catch(()=>{})
 }
 watch(loginProvider, () => {
  remoteDriveForm.backupAddresses = ''
  connectionFailure.value = ''
  void clear()
  cancelActiveLogin()
  busy.value = false
  loginLoading.value = false
  loginStatus.value = 'process'
  qrCodeUrl.value = ''
  qrCodeStatusType.value = 'info'
  qrCodeStatusTips.value = '请扫码登录'
  loginCur.value = loginProvider.value === 'aliyun' ? 1 : 2
  if (opened && loginVisible.value) handleModalOpen()
 })
 const commands:Record<string,string>={'115':'drive115',quark:'quark',aliyun:'alipan','189':'cloud189'}
 async function clear(preserveSession=false){generation++;if(timer)clearTimeout(timer);timer=undefined;const previous=session;session='';if(previous&&kind&&!preserveSession)await nativeCall(kind+'_cancel',{sessionId:previous}).catch(()=>{})}
 async function connected(_account:Account){if(!alive)return;await useFileSourcesStore().refresh();if(!alive)return;loginVisible.value=false;emit('connected')}
 async function execute(action:()=>Promise<void>){if(busy.value)return;busy.value=true;try{await action()}catch(error){if(alive){loginStatus.value='error';qrCodeStatusType.value='error';qrCodeStatusTips.value=(error as {message?:string}).message||String(error);if(['smb','nfs','ftp','webdav','alist'].includes(loginProvider.value)){if(!/CANCELLED|已取消|abort|Cancelled/i.test(qrCodeStatusTips.value))connectionFailure.value=/401|403/.test(qrCodeStatusTips.value)?'用户名或密码不正确。请重试。':qrCodeStatusTips.value}else message.error(qrCodeStatusTips.value)}}finally{busy.value=false;loginLoading.value=false}}
 async function poll(current:number){
  const previous=session;if(!alive||generation!==current||!previous)return
  try{
   const result=await nativeCall<{account?:Account;status:string}>(kind+'_poll',{sessionId:previous})
   if(!alive||generation!==current)return
   if(result.account){session='';loginStatus.value='finish';await connected(result.account);return}
   qrCodeStatusTips.value=result.status==='scanned'?'已扫码，请在手机确认':loginProvider.value==='aliyun'?'请再次扫码完成开放平台授权':'请扫码登录'
   if(['expired','cancelled','error'].includes(result.status)){
    if(loginProvider.value==='aliyun'&&result.status==='expired'){qrCodeStatusTips.value='第二次授权二维码已过期，点击二维码刷新';qrCodeStatusType.value='error';return}
    await clear();qrCodeStatusTips.value='二维码已失效，请刷新';return
   }
   timer=setTimeout(()=>void poll(current),2000)
  }catch(error){if(alive&&generation===current){qrCodeStatusTips.value=(error as {message?:string}).message||String(error);qrCodeStatusType.value='error';loginLoading.value=false;await clear()}}
 }
 async function qr(){await execute(async()=>{
  if(pendingCancel){const cancelling=pendingCancel;pendingCancel=undefined;await cancelling}
  const previous=session,second=loginProvider.value==='aliyun'&&loginCur.value===2&&!!previous
  await clear(second);kind=commands[loginProvider.value];if(!kind)return
  loginLoading.value=true;loginStatus.value='process';qrCodeUrl.value=''
  if(loginProvider.value==='aliyun'&&!second){loginCur.value=1;qrCodeStatusTips.value='请在登录窗口完成第一次扫码或账号登录'}
  const current=generation,activeRequestId=requestId
  const result=await nativeCall<{sessionId:string;content?:string;imageDataUrl?:string}>(loginProvider.value==='aliyun'?(second?'alipan_renew':'aliyun_begin'):kind+'_begin',loginProvider.value==='aliyun'?(second?{sessionId:previous}:{requestId:activeRequestId,name:props.sourceName||''}):loginProvider.value==='189'?{requestId:activeRequestId,name:props.sourceName||''}:loginProvider.value==='115'?{clientId:'',clientSecret:null,name:props.sourceName||'115'}:{name:props.sourceName||''})
  if(!alive||current!==generation){await nativeCall(kind+'_cancel',{sessionId:result.sessionId}).catch(()=>{});return}
  let image='';try{image=result.imageDataUrl||(result.content?await QRCode.toDataURL(result.content,{width:250,margin:2}):'')}catch(error){await nativeCall(kind+'_cancel',{sessionId:result.sessionId}).catch(()=>{});throw error}
  if(!image){await nativeCall(kind+'_cancel',{sessionId:result.sessionId}).catch(()=>{});throw Error('二维码生成失败，请重试')}
  if(!alive||current!==generation){await nativeCall(kind+'_cancel',{sessionId:result.sessionId}).catch(()=>{});return}
  session=result.sessionId;qrCodeUrl.value=image;if(loginProvider.value==='aliyun')loginCur.value=2
  qrCodeStatusType.value='info';qrCodeStatusTips.value=loginProvider.value==='aliyun'?'第一次登录已完成，请再次扫码完成开放平台授权':'请扫码登录';timer=setTimeout(()=>void poll(current),2000)
 })}
 async function oauth(){await execute(async()=>{if(pendingCancel){const cancelling=pendingCancel;pendingCancel=undefined;await cancelling}const current=generation;if(!alive)return;const providerId=nativeProvider(loginProvider.value),activeRequestId=requestId;const account=await nativeCall<Account>('oauth_login',{requestId:activeRequestId,providerId,clientId:'',clientSecret:null,name:props.sourceName||'',callbackPort:['dropbox','box','baidu','123'].includes(providerId)?53684:0});if(alive&&current===generation)await connected(account)})}
 async function reopenOAuth(){
  if(!busy.value){await oauth();return}
  try{await nativeCall('oauth_reopen',{requestId})}
  catch(error){if(alive)message.error(asAppError(error).message)}
 }
 async function submitRemoteDrive() {
  await execute(async () => {
   remoteController = new AbortController()
   connectionFailure.value = ''
   const provider = loginProvider.value
   const {name, url, username, password, rootPath, mountPort, backupAddresses} = remoteDriveForm
   let saved: Account

   if (['smb', 'nfs', 'ftp'].includes(provider)) {
    if (provider === 'nfs' && mountPort && (!/^\d+$/.test(mountPort) || Number(mountPort) < 1 || Number(mountPort) > 65535)) {
     throw Error('请输入有效的 Mount 端口')
    }
    saved = await nativeCall<Account>('network_share_connect', {
     requestId, provider, name: name || props.sourceName || provider.toUpperCase(), address: url,
     username, password, rootPath, mountPort: provider === 'nfs' && mountPort ? Number(mountPort) : null,
     backupAddresses,
    })
   } else {
    const base = new URL(url)
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
     throw Error('请输入有效的 HTTP(S) 地址')
    }
    if (provider === 'alist') {
     saved = await nativeCall('server_login', {
      requestId, providerId: 'alist', baseUrl: base.href, name, username, password, otpCode: null,
     })
    } else {
     const account: Account = {
      id: '', providerId: 'webdav', name: name || 'WebDAV', baseUrl: base.href, authOrigins: [base.origin],
     }
     const bytes = new TextEncoder().encode(username + ':' + password)
     const headers = {Authorization: 'Basic ' + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))}
     const root = rootPath.trim()
     if (root && root !== '/') account.baseUrl = base.href.replace(/\/$/, '') + '/' + root.replace(/^\//, '')
     await testHttpConnection(account, headers, remoteController.signal)
     remoteController.signal.throwIfAborted()
     saved = await accountSave(account, {headers}, backupAddresses)
    }
   }
   remoteDriveForm.password = ''
   await connected(saved)
  })
 }
 async function sendGuangyaSmsCode(){await execute(async()=>{if(sms.value)await nativeCall('guangya_cancel',{sessionId:sms.value}).catch(()=>{});const result=await nativeCall<{sessionId:string}>('guangya_sms',{requestId,phoneNumber:phone.value.trim(),name:props.sourceName||''});if(!alive){await nativeCall('guangya_cancel',{sessionId:result.sessionId}).catch(()=>{});return}sms.value=result.sessionId})}
 async function submitGuangyaLogin(){await execute(async()=>{if(!sms.value)throw Error('请先获取短信验证码');const sessionId=sms.value;sms.value='';const account=await nativeCall<Account>('guangya_login',{requestId,sessionId,code:code.value});code.value='';await connected(account)})}
 async function submitPikPakLogin(){await execute(async()=>{const account=await nativeCall<Account>('pikpak_login',{requestId,name:props.sourceName||'',username:username.value,password:password.value});password.value='';await connected(account)})}
 async function openCloud139Login(){await execute(async()=>{const current=generation;const account=await nativeCall<Account>('cloud139_web_login',{requestId,name:props.sourceName||''});if(alive&&current===generation)await connected(account)})}
 function handleModalOpen(){opened=true;if(commands[loginProvider.value])void qr();else if(['cloud123','baidu','dropbox','onedrive','box','google'].includes(loginProvider.value))void oauth()}
 function handleClose(){opened=false;void clear();cancelActiveLogin()}
 onUnmounted(()=>{alive=false;remoteController?.abort();void clear();void nativeCall('auth_cancel',{requestId}).catch(()=>{});if(sms.value)void nativeCall('guangya_cancel',{sessionId:sms.value}).catch(()=>{});remoteDriveForm.password='';password.value=''})
 return {connectionFailure,cancelRemoteConnection,loginVisible,loginProvider,loginProviders,getLoginProviderMeta:getDriveProviderMeta,activeLoginProviderMeta:computed(()=>getDriveProviderMeta(loginProvider.value)),loginCur,loginStatus,loginLoading,qrCodeUrl,qrCodeStatusType,qrCodeStatusTips,drive115Tips:qrCodeStatusTips,drive115Loading:busy,cloud139Loading:busy,cloud189QrStatusType:qrCodeStatusType,cloud189Tips:qrCodeStatusTips,cloud189Loading:busy,guangyaPhone:phone,guangyaCode:code,guangyaLoading:busy,guangyaSmsState:sms,pikpakUsername:username,pikpakPassword:password,pikpakLoading:busy,quarkQrImageUrl:qrCodeUrl,quarkQrStatusType:qrCodeStatusType,quarkTips:qrCodeStatusTips,quarkLoading:busy,dropboxLoading:busy,onedriveLoading:busy,boxLoading:busy,googleLoading:busy,remoteDriveForm,remoteDriveLoading:busy,handleModalOpen,handleClose,handleRefreshQrCodeUrl:qr,handleRefresh115Qr:qr,openCloud139Login,handleOpen189:qr,sendGuangyaSmsCode,submitGuangyaLogin,handleReopenCloud123:reopenOAuth,handleReopenBaidu:reopenOAuth,submitPikPakLogin,handleOpenQuark:qr,handleReopenDropbox:reopenOAuth,handleReopenOneDrive:reopenOAuth,handleReopenBox:reopenOAuth,handleReopenGoogle:reopenOAuth,submitRemoteDrive}
}
