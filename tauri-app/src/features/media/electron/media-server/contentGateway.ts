import {resolveMediaURL} from '../../mediaPorts'
import type {MediaServerMusicTrack} from '../types/mediaServerContent'
import {useFileSourcesStore} from '@/stores/fileSources'
import {json,endpoint} from '@/features/sources/transport'
export async function getMediaServerPlaybackInfo(server:any,id:string,_source?:string){return{url:await resolveMediaURL(server.id,id),headers:{}}}
export async function getMediaServerMusicTracks(server:any):Promise<MediaServerMusicTrack[]>{
 const account=useFileSourcesStore().accounts.find(a=>a.id===server.id);if(!account)throw Error('服务器账号已移除');const plex=account.providerId==='plex',tracks:MediaServerMusicTrack[]=[]
 for(let start=0;start<10000;start+=500){const path=plex?`library/all?type=10&X-Plex-Container-Start=${start}&X-Plex-Container-Size=500`:`Users/${encodeURIComponent(account.userId||'')}/Items?Recursive=true&IncludeItemTypes=Audio&Fields=Album,AlbumArtist,Artists,MediaSources,RunTimeTicks&Limit=500&StartIndex=${start}`;const data=await json<any>(account,'GET',endpoint(account,path));const rows=plex?data.MediaContainer?.Metadata:data.Items;if(!Array.isArray(rows))throw Error('服务器音乐列表无效');for(const row of rows){const id=String(plex?row.ratingKey:row.Id);if(!id||id==='undefined')throw Error('服务器曲目标识无效');tracks.push({id,serverId:account.id,provider:account.providerId as any,serverName:account.name,title:plex?row.title:row.Name,artist:plex?row.grandparentTitle:row.Artists?.[0]||row.AlbumArtist,album:plex?row.parentTitle:row.Album,durationMs:plex?Number(row.duration)||undefined:row.RunTimeTicks?Math.round(row.RunTimeTicks/10000):undefined,sourceId:row.MediaSources?.[0]?.Id})}if(rows.length<500)return tracks}
 throw Error('服务器音乐超过10000首，请缩小扫描范围')
}
