import UserDAL from '../user/userdal'
export function GetDriveID(user:string,_alias:string){const token=UserDAL.GetUserToken(user);return token.resource_drive_id||token.default_drive_id||token.tokenfrom}
export function GetDriveType(user:string,drive:string){return{key:GetDriveID(user,drive),title:'根目录',name:'resource'}}
export const isDrive115User=(token:{tokenfrom:string})=>token.tokenfrom==='115'
export const isQuarkUser=(token:{tokenfrom:string})=>token.tokenfrom==='quark'
