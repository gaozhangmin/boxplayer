import {getCloud139Token as getToken,getCloud139Host,cloud139Headers} from '../ports'
const apiParentId = (parentId: string | number) => {
  const id = String(parentId || '/')
  return id === 'cloud139_root' || id === '0' || id === '' ? '/' : id
}

const cloud139Request = async (user_id: string, endpoint: string, body: any): Promise<any> => {
  const token = await getToken(user_id)
  if (!token?.access_token) throw new Error('未登录 139 云盘')
  const postBody = JSON.stringify(body || {})
  let lastError = ''
  for (const url of cloud139PersonalUrls(await getCloud139Host(user_id), endpoint)) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: cloud139Headers(token.access_token, postBody),
      body: postBody
    })
    const data = await resp.json().catch(() => undefined)
    if (resp.ok && data?.success !== false && data?.code !== '9000' && data?.code !== '9008' && data?.code !== '9100') return data
    lastError = data?.message || data?.msg || data?.error_msg || `139 云盘请求失败 HTTP ${resp.status}`
    // The routed host can expose either /hcy or /orchestration. Only a missing
    // route merits trying the alternate path; validation and permission errors
    // must be returned intact instead of being masked by a later 404.
    if (resp.status !== 404 && !/route not found/i.test(lastError)) throw new Error(lastError)
  }
  throw new Error(lastError || '139 云盘请求失败')
}

const cloud139PersonalUrl = (host: string, endpoint: string) => {
  const base = host.replace(/\/+$/, '')
  if (endpoint.startsWith('/orchestration')) return `${base}${endpoint}`
  const path = new URL(base).pathname.replace(/\/+$/, '')
  if (path && path !== '/') return `${base}${endpoint}`
  if (base.endsWith('/orchestration')) return `${base}${endpoint}`
  if (base.includes('/orchestration/')) return `${base}${endpoint}`
  return `${base}/orchestration${endpoint}`
}

const cloud139PersonalUrls = (host: string, endpoint: string) => {
  const urls = [cloud139PersonalUrl(host, endpoint)]
  const withoutHcy = host.replace(/\/hcy\/orchestration\/?$/i, '/orchestration').replace(/\/hcy\/?$/i, '')
  const fallbackUrl = cloud139PersonalUrl(withoutHcy, endpoint)
  if (!urls.includes(fallbackUrl)) urls.push(fallbackUrl)
  return urls
}
export {apiParentId as cloud139ApiParentId,cloud139Request}
