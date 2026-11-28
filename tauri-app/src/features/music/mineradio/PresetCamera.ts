import {Vector3} from 'three'
import {defaultOrbitStateForPreset} from './cover-upstream'

/** Original camera coordinates, in the host cover geometry's world units. */
export class PresetCamera {
  readonly position=new Vector3()
  private preset:number|null=null
  private worldScale=1
  update(preset:number,worldScale:number){
    if(this.preset===preset){
      this.position.multiplyScalar(worldScale/this.worldScale)
      this.worldScale=worldScale
      return false
    }
    const preserve=preset===5&&this.preset!==null
    this.preset=preset
    if(preserve){
      this.position.multiplyScalar(worldScale/this.worldScale)
      this.worldScale=worldScale
      return false
    }
    this.worldScale=worldScale
    const {theta,phi,radius}=defaultOrbitStateForPreset(preset)
    this.position.set(radius*Math.cos(phi)*Math.sin(theta),radius*Math.sin(phi),radius*Math.cos(phi)*Math.cos(theta)).multiplyScalar(worldScale)
    return true
  }
  reset(){this.preset=null}
}
