import type {IUniform} from 'three'
import type {MusicFxConfig} from '@/features/media/electron/utils/radio/FxConfig'

/** Original Mineradio custom-colour blend; automatic mode retains the cover palette. */
export function syncVisualTint(uniforms:Record<string,IUniform>,config:Pick<MusicFxConfig,'visualTintColor'|'visualTintMode'>){
 if(uniforms.uTintColor)uniforms.uTintColor.value.set(config.visualTintColor)
 if(uniforms.uTintStrength)uniforms.uTintStrength.value=config.visualTintMode==='custom'?.42:0
}
