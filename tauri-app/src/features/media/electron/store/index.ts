import {defineStore} from 'pinia'
import {useSettingsStore} from '@/stores/settings'
export {default as useKeyboardStore,type KeyboardState} from './keyboardstore'
export const useAppStore=defineStore('media-app',{state:()=>({pageMusic:null as import('./appstore').IPageMusic|null,pageDocx:null as import('./appstore').IPageDocx|null,pageSheet:null as import('./appstore').IPageSheet|null,pageCode:null as import('./appstore').IPageCode|null,pageImage:null as import('./appstore').IPageImage|null,pageEpub:null as any,appTab:'music',mediaLibrarySection:'music',appTheme:'system',appDark:false}),actions:{toggleTab(tab:string){window.dispatchEvent(new CustomEvent('boxplayer:media-view',{detail:tab}))}}})
export {default as useSettingStore} from '../setting/settingstore'
