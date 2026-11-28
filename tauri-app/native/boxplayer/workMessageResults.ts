/** Bounded display projection; no share links, file capabilities or arbitrary reply fields. */
export function publicWorkResults(reply:unknown){
 if(!reply||typeof reply!=='object'||!('results' in reply)||!Array.isArray(reply.results))return []
 return reply.results.slice(0,50).flatMap((row:unknown)=>{
  if(!row||typeof row!=='object')return []
  const item=row as Record<string,unknown>
  if(typeof item.episode!=='string'||!/^(?:MOVIE|S\d{1,3}E\d{1,4})$/.test(item.episode)||!['replaced','not_found'].includes(String(item.outcome)))return []
  const note=typeof item.note==='string'?item.note.replace(/https?:\/\/[^\s<>"']+/gi,'[链接已省略]').replace(/Bearer\s+[^\s,;]+/gi,'Bearer [REDACTED]').replace(/((?:token|cookie|authorization|secret|password)\s*[:=]\s*)[^\s,;]+/gi,'$1[REDACTED]').slice(0,2000):''
  return [{episode:item.episode,outcome:item.outcome as 'replaced'|'not_found',note,...(typeof item.sizeBytes==='number'&&Number.isSafeInteger(item.sizeBytes)&&item.sizeBytes>=0?{sizeBytes:item.sizeBytes}:{})}]
 })
}
