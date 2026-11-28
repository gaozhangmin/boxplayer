/** Fixed public messages only; never forward provider/model errors or title text. */
export class AlreadyTrackedError extends Error {
 constructor(){super('该媒体已加入追更，不能重复创建；请使用立即巡检或换源')}
}
export function knownAcquisitionError(error:unknown):string|undefined{
 return error instanceof AlreadyTrackedError?new AlreadyTrackedError().message:undefined
}
