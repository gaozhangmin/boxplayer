import {useFileSourcesStore} from '@/stores/fileSources'
export default ()=>({get servers(){return useFileSourcesStore().accounts.filter(a=>['plex','emby','jellyfin'].includes(a.providerId)).map(a=>({...a,type:a.providerId,name:a.name,accessToken:'native-account'}))},ensureLoaded(){}})
