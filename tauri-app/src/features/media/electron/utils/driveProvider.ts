export const getStoredTokenProvider=(token:any)=>token?.tokenfrom||'unknown'

import {providerIcon} from '@/features/files/sourcePresentation'
import {providers} from '@/features/sources/contracts'
export const getDriveProviderIcon=(provider:string)=>providerIcon(provider)||''
export const getDriveProviderLabel=(provider:string)=>providers.find(([id])=>id===provider)?.[1]||provider
