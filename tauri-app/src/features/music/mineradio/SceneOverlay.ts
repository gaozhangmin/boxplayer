import * as THREE from 'three'
import type {StageLyricConfig} from '@/features/media/electron/utils/radio/StageLyrics'
import {StageLyricRows} from './StageLyricRows'
import type {LyricPresentationSettings} from './lyricPresentation'
import type {PresentationLine} from './lyric-display-upstream'
import type {RealtimeBeatState} from '@/features/media/electron/utils/radio/RealtimeBeatEngine'
import type {LyricGlowFrame} from './lyric-glow-upstream'

const viewTransform = new THREE.Matrix4()
const projectionScale = new THREE.Matrix4()
/** Keep an interactive shelf in its layout camera while the visual camera orbits/zooms. */
export function stabilizeSceneOverlay(group:THREE.Group, visualCamera:THREE.Camera, layoutCamera:THREE.Camera) {
  visualCamera.updateMatrixWorld(true)
  layoutCamera.updateMatrixWorld(true)
  // Preserve screen placement even while preset lenses have different FOV/aspect.
  const visual=visualCamera.projectionMatrix.elements,layout=layoutCamera.projectionMatrix.elements
  projectionScale.makeScale(layout[0]/visual[0],layout[5]/visual[5],1)
  viewTransform.copy(visualCamera.matrixWorld).multiply(projectionScale).multiply(layoutCamera.matrixWorldInverse)
  group.matrix.compose(group.position,group.quaternion,group.scale).premultiply(viewTransform)
  group.matrixAutoUpdate=false
  group.matrixWorldNeedsUpdate=true
}

/** Original fallback titles use the same world-space lyric mesh as lyric rows. */
export class SceneTrackTitle {
  private readonly view=new StageLyricRows()
  readonly group=this.view.group
  private text=''
  private lines:PresentationLine[]=[]
  constructor(){this.view.useTimeline=false}
  setRenderer(renderer:Parameters<StageLyricRows['setRenderer']>[0]){this.view.setRenderer(renderer)}
  invalidateUploads(){this.view.invalidateUploads()}
  sync(title:string,artist:string,visible:boolean,config?:StageLyricConfig,presentation?:LyricPresentationSettings) {
    const text=[title.trim(),artist.trim()].filter(Boolean).join(' - ')
    this.group.visible=visible&&!!title.trim()
    if(!this.group.visible){
      if(this.lines.length){this.view.clear();this.lines=[];this.text=''}
      return
    }
    if(config)this.view.config={...config,cameraLock:false}
    if(presentation)this.view.presentation=presentation
    if(text!==this.text){this.view.clear();this.text=text;this.lines=[{time:0,text}]}
    this.view.sync(this.lines,0,0)
  }
  layoutBounds(){return this.view.layoutBounds()}
  update(dt:number,beat:RealtimeBeatState,frame?:LyricGlowFrame){if(this.group.visible)this.view.update(dt,beat,frame)}
  dispose(){this.view.dispose();this.lines=[];this.text=''}
}
