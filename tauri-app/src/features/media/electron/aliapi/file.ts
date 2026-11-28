import {readMediaText} from '../../mediaPorts'
export default {async ApiFileDownText(user:string,_drive:string,file:string,_size:number,limit=524288,..._args:unknown[]){return readMediaText(user,file,limit)}}
