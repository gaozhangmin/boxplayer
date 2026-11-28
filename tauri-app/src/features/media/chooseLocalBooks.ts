import {nativeCall} from '@/platform/native'
export async function chooseLocalBooks(){const files=await nativeCall<Array<{name:string;base64:string}>>('media_choose_books');return files.map(file=>new File([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],file.name))}
