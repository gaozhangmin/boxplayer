import {toast} from 'vue-sonner'
import {listen} from '@tauri-apps/api/event'
import {isNative} from '@/platform/native'
import {loadSecureAIConfig} from './secureConfig'
import useMediaSettings from '@/features/media/electron/setting/settingstore'
import {MEDIARY_CHANGED_EVENT} from '@/features/media/electron/services/mediaAcquisition/mediaryBridge'
let initialized:Promise<void>|undefined
export function initializeIntelligence(){return initialized??= (async()=>{if(!isNative())return;const apply=async()=>{const config=await loadSecureAIConfig();useMediaSettings().$patch(config.settings||{})};try{await apply()}catch(error){toast.error((error as Error).message||'AI配置无法读取，请在设置中重试')}await listen('intelligence:config-changed',()=>{void apply().catch(error=>toast.error((error as Error).message))});await listen('boxplayer:changed',()=>window.dispatchEvent(new Event(MEDIARY_CHANGED_EVENT)));await listen<{message:string}>('acquisition:notification-error',event=>toast.error(event.payload.message))})()}
