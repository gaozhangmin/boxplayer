import {nativeCall} from '@/platform/native'
export default {IsSuccess:(code:number)=>code>=200&&code<300,async GetBlob(url:string,user:string){const data=await nativeCall<string>('source_artwork',{sourceId:user,fileId:'book-cover',thumbnail:url});const r=await fetch(data);return{code:r.status,body:await r.blob()}}}
