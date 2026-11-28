import crypto from 'node:crypto'
import {HmacSHA1,CLOUD189_DATE_TRANSPORT_HEADER} from '../ports'
export const cloud189FamilyId = (familyId: string, rawId = '') => `cloud189_family:${encodeURIComponent(familyId)}:${encodeURIComponent(rawId)}`

export const cloud189Scope = (id: string | number) => {
  const value = String(id ?? '')
  if (value.startsWith('cloud189_family:')) {
    const parts = value.split(':')
    if (parts.length !== 3 || !parts[1]) throw new Error('无效的天翼家庭空间标识')
    return { familyId: decodeURIComponent(parts[1]), rawId: decodeURIComponent(parts[2]) }
  }
  return { familyId: '', rawId: ['', 'root', 'cloud189_root', '0', '/', '-11'].includes(value) ? '-11' : value }
}
