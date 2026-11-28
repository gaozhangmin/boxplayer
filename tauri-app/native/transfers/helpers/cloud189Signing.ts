import crypto from 'node:crypto'
import {HmacSHA1,CLOUD189_DATE_TRANSPORT_HEADER} from '../ports'
export const CLOUD189_VERSION = '6.2'

export const CLOUD189_PC = 'TELEPC'

export const CLOUD189_CHANNEL_ID = 'web_cloud.189.cn'

export const cloud189ClientSuffix = () => ({
  clientType: CLOUD189_PC,
  version: CLOUD189_VERSION,
  channelId: CLOUD189_CHANNEL_ID,
  rand: `${Math.floor(Math.random() * 100000)}_${Math.floor(Math.random() * 10000000000)}`
})

const httpDate = () => new Date().toUTCString()

const requestPath = (fullUrl: string) => {
  try {
    return new URL(fullUrl).pathname || '/'
  } catch {
    return '/'
  }
}

export const cloud189SignatureHeaders = (sessionKey: string, sessionSecret: string, method: string, fullUrl: string, params = '') => {
  const date = httpDate()
  let text = `SessionKey=${sessionKey}&Operate=${method.toUpperCase()}&RequestURI=${requestPath(fullUrl)}&Date=${date}`
  if (params) text += `&params=${params}`
  return {
    Date: date,
    [CLOUD189_DATE_TRANSPORT_HEADER]: date,
    SessionKey: sessionKey,
    'X-Request-ID': crypto.randomUUID(),
    Signature: HmacSHA1(text, sessionSecret).toString().toUpperCase()
  }
}
