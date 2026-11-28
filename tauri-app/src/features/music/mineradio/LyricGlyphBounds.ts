import * as THREE from 'three'

/** Measure only drawn glyph UVs in lyric-root units, excluding transparent canvas padding. */
export class LyricGlyphBounds {
 private readonly box=new THREE.Box3()
 private readonly inverse=new THREE.Matrix4()
 private readonly point=new THREE.Vector3()
 measure(root:THREE.Object3D,meshes:readonly THREE.Mesh[]){
  if(!root.visible)return null
  root.updateWorldMatrix(true,true)
  this.inverse.copy(root.matrixWorld).invert();this.box.makeEmpty()
  for(const mesh of meshes){
   let shown=true
   for(let owner:THREE.Object3D|null=mesh;owner&&owner!==root;owner=owner.parent)if(!owner.visible){shown=false;break}
   if(!shown)continue
   const material=mesh.material as THREE.ShaderMaterial,plane=mesh.geometry as THREE.PlaneGeometry
   if(!mesh.visible||!plane.parameters||!material.uniforms?.uTextMin||Number(material.uniforms.uOpacity?.value)<=.001)continue
   const minX=Number(material.uniforms.uTextMin.value),maxX=Number(material.uniforms.uTextMax.value),uv=mesh.userData.lyricUvBounds
   const minY=uv?.minY??0,maxY=uv?.maxY??1,{width,height}=plane.parameters
   if(![minX,maxX,minY,maxY,width,height].every(Number.isFinite))continue
   for(const x of[minX,maxX])for(const y of[minY,maxY]){
    this.point.set((x-.5)*width,(y-.5)*height,0).applyMatrix4(mesh.matrixWorld).applyMatrix4(this.inverse)
    this.box.expandByPoint(this.point)
   }
  }
  if(this.box.isEmpty())return null
  return {w:Math.max(.01,this.box.max.x-this.box.min.x),h:Math.max(.01,this.box.max.y-this.box.min.y)}
 }
}
