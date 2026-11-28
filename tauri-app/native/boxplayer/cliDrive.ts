// Original provider factories only. Tokens below are opaque sentinels: native
// account authorization replaces them on each request; no CLI auth store exists.
// @ts-expect-error Original JavaScript provider module has no TypeScript declaration.
import {createAliyunProvider} from './providers/providers/aliyun.mjs'
// @ts-expect-error Original JavaScript provider module has no TypeScript declaration.
import {createPikpakProvider} from './providers/providers/pikpakProvider.mjs'
// @ts-expect-error Original JavaScript provider module has no TypeScript declaration.
import {createCloud123Provider} from './providers/providers/cloud123Provider.mjs'
// @ts-expect-error Original JavaScript provider module has no TypeScript declaration.
import {createDrive115Provider} from './providers/providers/drive115Provider.mjs'
export type CliToken=Record<string,unknown>&{access_token?:string;refresh_token?:string;device_id?:string;expire_time?:string}
export interface CliDriveProvider{files:{list(input:any):Promise<any[]>;mkdir(input:any):Promise<any>;renameBatch(input:any):Promise<any[]>;moveBatch(input:any):Promise<any[]>;trash(input:any):Promise<unknown>}}
export async function loadCliDriveProvider(platform:string):Promise<CliDriveProvider>{const factory=({aliyun:createAliyunProvider,pikpak:createPikpakProvider,cloud123:createCloud123Provider,'115':createDrive115Provider} as Record<string,()=>CliDriveProvider>)[platform];if(!factory)throw new Error('网盘协议不支持');return factory()}
export async function resolveCliToken(_platform:string,_userId:string,_provider?:CliDriveProvider):Promise<CliToken>{return {access_token:'native-account',device_id:'native-account'}}
export function asDriveAuthError(error:unknown){return error}
