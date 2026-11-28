import useBookLibrary from './electron/store/booklibrary'
import useMusicLibrary from './electron/store/musiclibrary'
let running:Promise<void>|undefined,again=false
/** Both embedded hosts share stores. Coalesce their events and never reset book pagination concurrently. */
export function reloadMediaLibraries():Promise<void>{
 again=true
 if(running)return running
 running=(async()=>{while(again){again=false;await Promise.all([useMusicLibrary().loadFromDB(true),useBookLibrary().loadFromDB(true)])}})().finally(()=>{running=undefined})
 return running
}
