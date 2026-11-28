// Native-imported local books are persisted inline by the original book store.
// Decode them directly: WKWebView need not issue a request to a data URL.
export function decodeInlineBook(url:string):ArrayBuffer{
 const match=/^data:([^,]*),([\s\S]*)$/.exec(url);if(!match)throw Error('本地图书内容无效')
 if(match[2]!.length>32*1024*1024)throw Error('本地图书超过内联读取限制，请从文件源打开')
 const text=match[1]!.split(';').includes('base64')?atob(match[2]!):decodeURIComponent(match[2]!)
 return Uint8Array.from(text,c=>c.charCodeAt(0)).buffer
}
