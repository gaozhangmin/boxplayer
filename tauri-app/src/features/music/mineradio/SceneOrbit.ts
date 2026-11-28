import {PerspectiveCamera,Quaternion,Vector3} from 'three'

const Y=new Vector3(0,1,0),X=new Vector3(1,0,0)
export function sceneWheelPixels(delta:number,mode:number,height:number){return Math.max(-1200,Math.min(1200,delta*(mode===1?16:mode===2?height:1)))}

/** One camera interaction for every visual preset. Rotation has no angle clamps or spring-back. */
export class SceneOrbit {
  private orientation=new Quaternion()
  private yaw=new Quaternion()
  private pitch=new Quaternion()
  private offset=new Vector3()
  private up=new Vector3()
  private pointer:{id:number;x:number;y:number;startX:number;startY:number;dragged:boolean}|null=null
  private distance=1
  private targetDistance=1
  get zoomFactor(){return this.targetDistance}
  get pointerId(){return this.pointer?.id??null}
  get dragging(){return !!this.pointer?.dragged}
  begin(id:number,x:number,y:number){if(this.pointer)return false;this.pointer={id,x,y,startX:x,startY:y,dragged:false};return true}
  move(id:number,x:number,y:number,width:number,height:number,rotate=true){
    const p=this.pointer
    if(!p||p.id!==id)return false
    if(!p.dragged&&Math.hypot(x-p.startX,y-p.startY)<6)return false
    p.dragged=true
    if(rotate){
      this.yaw.setFromAxisAngle(Y,-(x-p.x)/Math.max(1,width)*Math.PI*2)
      this.pitch.setFromAxisAngle(X,-(y-p.y)/Math.max(1,height)*Math.PI*2)
      this.orientation.premultiply(this.yaw).multiply(this.pitch).normalize()
    }
    p.x=x;p.y=y
    return true
  }
  end(id:number){if(this.pointer?.id!==id)return null;const result={dragged:this.pointer.dragged};this.pointer=null;return result}
  cancel(){const id=this.pointerId;this.pointer=null;return id}
  zoom(pixels:number){if(Number.isFinite(pixels))this.targetDistance=Math.max(.25,Math.min(3.5,this.targetDistance*Math.exp(pixels*.0015)))}
  reset(){this.cancel();this.orientation.identity();this.distance=1;this.targetDistance=1}
  apply(camera:PerspectiveCamera,baseline:Vector3,target:Vector3,dt:number,reducedMotion=false){
    const ease=reducedMotion?1:1-Math.exp(-Math.max(0,dt)*20)
    this.distance+=(this.targetDistance-this.distance)*ease
    this.offset.copy(baseline).sub(target).multiplyScalar(this.distance).applyQuaternion(this.orientation)
    camera.position.copy(target).add(this.offset)
    camera.up.copy(this.up.copy(Y).applyQuaternion(this.orientation))
    camera.lookAt(target)
  }
}
