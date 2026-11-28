import type {MusicPlayerCommand} from './electron/store/musicplayerstore'
/** OS play/pause actions are idempotent; they must not invert an already matching state. */
export function mediaSessionCommand(action:unknown,playing:boolean):MusicPlayerCommand|undefined{
 if(action==='play')return playing?undefined:'toggle'
 if(action==='pause')return playing?'toggle':undefined
 if(action==='next'||action==='prev'||action==='toggle')return action
}
