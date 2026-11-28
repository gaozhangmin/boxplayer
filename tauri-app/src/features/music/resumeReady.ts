/** loadfile accepts a request before mpv has opened the stream. Seek only after that session has a timeline. */
export async function waitForMusicTimeline(sessionId:string,read:()=>Promise<any>,current:()=>boolean,timeoutMs=15000){
 let expired = false
 let timer: ReturnType<typeof setTimeout> | undefined
 const deadline = new Promise<boolean>((resolve, reject) => {
  timer = setTimeout(() => {
   expired = true
   if (current()) reject(Error('Music timeline unavailable'))
   else resolve(false)
  }, timeoutMs)
 })
 async function poll() {
  while (!expired && current()) {
   const result = await read()
   if (expired || !current()) return false
   if (!result?.ok || (result.sessionId && result.sessionId !== sessionId)) throw Error('Music session unavailable')
   if (Number.isFinite(result.status?.duration) && result.status.duration > 0 && !result.status.loading) return true
   await new Promise(resolve => setTimeout(resolve, 50))
  }
  return false
 }
 try {
  return await Promise.race([deadline, poll()])
 } finally {
  clearTimeout(timer)
 }
}
