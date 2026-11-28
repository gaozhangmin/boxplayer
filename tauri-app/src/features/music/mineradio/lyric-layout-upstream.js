// Mineradio GPL-3.0-only. Generated lyric root layout; see lyric-layout-upstream.json.
export function createLyricLayout(THREE,group){
 const stageLyrics={group,current:null,outgoing:[],lockFitScale:1,snapCameraLockFrames:0};
 const camera=new THREE.PerspectiveCamera(),coverRef=new THREE.Object3D(),skullRef=new THREE.Object3D(),unitScale=new THREE.Matrix4();coverRef.matrixAutoUpdate=skullRef.matrixAutoUpdate=false;
 let particles=null,skullParticleGroup=null,fx={},shelfFrame={},lastLocked=false,lastWorldScale=1;
 const orbit={centerLocked:false,recentering:false},shelfHoverCue={value:0},SKULL_PRESET_INDEX=6;
 let shelfVisibility=0,shelfPinnedOpen=false,innerWidth=1,innerHeight=1;
 const shelfManager={getMode:()=>shelfFrame.mode,hasOpenContent:()=>shelfFrame.open},shelfAlwaysVisible=()=>shelfFrame.presence==='always';
 const clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
 const lyricCameraDir=new THREE.Vector3();
const lyricCameraRight=new THREE.Vector3();
const lyricCameraUp=new THREE.Vector3();
const lyricCameraTarget=new THREE.Vector3();
const lyricLayoutBase=new THREE.Vector3();
const lyricLayoutTarget=new THREE.Vector3();
const lyricCoverWorldPos=new THREE.Vector3();
const lyricCoverWorldQuat=new THREE.Quaternion();
const lyricBaseQuat=new THREE.Quaternion();
const lyricTiltEuler=new THREE.Euler(0, 0, 0, 'YXZ');
const lyricTiltQuat=new THREE.Quaternion();
const lyricTargetQuat=new THREE.Quaternion();
const LYRIC_CAMERA_LOCK_MAX_SCALE=0.80;
 const skullLyricMouthLocal=new THREE.Vector3(0.025, -0.72, 0.62);
const skullLyricMouthTarget=new THREE.Vector3();
const skullLyricMouthForward=new THREE.Vector3();
const skullLyricMouthQuat=new THREE.Quaternion();
const skullLyricReadableQuat=new THREE.Quaternion();
 function setStageLyricViewBasisFromCameraOrQuaternion(fallbackQuat) {
  if (fallbackQuat) {
    lyricCameraDir.set(0, 0, 1).applyQuaternion(fallbackQuat);
    lyricCameraRight.set(1, 0, 0).applyQuaternion(fallbackQuat);
    lyricCameraUp.set(0, 1, 0).applyQuaternion(fallbackQuat);
  } else if (camera) {
    camera.getWorldDirection(lyricCameraDir);
    lyricCameraRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    lyricCameraUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
  } else {
    lyricCameraDir.set(0, 0, 1);
    lyricCameraRight.set(1, 0, 0);
    lyricCameraUp.set(0, 1, 0);
  }
  lyricCameraDir.normalize();
  lyricCameraRight.normalize();
  lyricCameraUp.normalize();
}
function applyStageLyricLayoutOffset(target, x, y, z) {
  return target
    .addScaledVector(lyricCameraRight, x || 0)
    .addScaledVector(lyricCameraUp, y || 0)
    .addScaledVector(lyricCameraDir, z || 0);
}
function stageLyricTargetQuaternion(baseQuat, tiltX, tiltY) {
  lyricTiltEuler.set((tiltX || 0) * Math.PI / 180, (tiltY || 0) * Math.PI / 180, 0, 'YXZ');
  lyricTiltQuat.setFromEuler(lyricTiltEuler);
  return lyricTargetQuat.copy(baseQuat || lyricBaseQuat).multiply(lyricTiltQuat);
}
function getStageLyricLockBounds() {
  var maxW = 0, maxH = 0;
  function take(mesh) {
    if (!mesh || !mesh.userData || !mesh.userData.lyric) return;
    var d = mesh.userData.lyric;
    var meshScale = Math.max(mesh.scale && isFinite(mesh.scale.x) ? mesh.scale.x : 1, mesh.scale && isFinite(mesh.scale.y) ? mesh.scale.y : 1);
    maxW = Math.max(maxW, (d.textWorldW || d.worldW || 6.1) * meshScale);
    maxH = Math.max(maxH, (d.textWorldH || d.worldH || 1.0) * meshScale);
  }
  take(stageLyrics.current);
  for (var i = 0; i < stageLyrics.outgoing.length; i++) take(stageLyrics.outgoing[i]);
  return { w: maxW || 5.4, h: maxH || 0.78 };
}
function lyricCameraLockFit(layoutScale, layoutX, layoutY, distance) {
  if (!camera || !camera.isPerspectiveCamera) return 1;
  layoutScale = Math.max(0.1, layoutScale || 1);
  var fov = (camera.fov || 45) * Math.PI / 180;
  var dist = Math.max(1.4, distance || 4.85);
  var visibleH = 2 * Math.tan(fov * 0.5) * dist;
  var visibleW = visibleH * (camera.aspect || (innerWidth / Math.max(1, innerHeight)) || 1.78);
  var bounds = getStageLyricLockBounds();
  var skullSafe = !!(fx && fx.preset === SKULL_PRESET_INDEX);
  var safeW = Math.max(visibleW * (skullSafe ? 0.36 : 0.42), visibleW * (skullSafe ? 0.70 : 0.84) - Math.abs(layoutX || 0) * (skullSafe ? 1.36 : 1.22));
  var safeH = Math.max(visibleH * (skullSafe ? 0.16 : 0.18), visibleH * (skullSafe ? 0.34 : 0.44) - Math.abs(layoutY || 0) * (skullSafe ? 0.98 : 0.82));
  var scaledW = Math.max(0.01, bounds.w * layoutScale);
  var scaledH = Math.max(0.01, bounds.h * layoutScale);
  var viewportFit = Math.min(1, safeW / scaledW, safeH / scaledH);
  var lockScaleCap = Math.min(1, (skullSafe ? 0.94 : LYRIC_CAMERA_LOCK_MAX_SCALE) / layoutScale);
  return clampRange(Math.min(viewportFit, lockScaleCap), skullSafe ? 0.36 : 0.42, 1);
}
 function shouldOffsetLyricsForShelfDetail() {
  if (!shelfManager || !shelfManager.getMode || shelfManager.getMode() !== 'side') return false;
  return !!(shelfManager.hasOpenContent && shelfManager.hasOpenContent());
}
function shouldAvoidStageLyricsForShelf() {
  if (!shelfManager || !shelfManager.getMode || shelfManager.getMode() !== 'side') return false;
  if (shelfAlwaysVisible()) return true;
  if (shelfPinnedOpen) return true;
  if (shelfManager.hasOpenContent && shelfManager.hasOpenContent()) return true;
  return !!(shelfVisibility > 0.24 || (shelfHoverCue && shelfHoverCue.value > 0.28));
}
 function anchor(owner,target){if(!owner)return null;owner.updateWorldMatrix(true,false);target.matrix.copy(owner.matrixWorld).premultiply(unitScale);target.visible=owner.visible;target.updateMatrixWorld(true);return target;}
 return {step(ctx){
 const worldScale=ctx.worldScale||1;group.position.divideScalar(lastWorldScale);group.scale.divideScalar(lastWorldScale);unitScale.makeScale(1/worldScale,1/worldScale,1/worldScale);
 camera.copy(ctx.camera);camera.position.divideScalar(worldScale);camera.updateMatrixWorld(true);
 particles=anchor(ctx.cover,coverRef);skullParticleGroup=anchor(ctx.skull,skullRef);
 fx={preset:ctx.preset,lyricScale:ctx.scale,lyricOffsetX:ctx.x,lyricOffsetY:ctx.y,lyricOffsetZ:ctx.z,lyricTiltX:ctx.tiltX,lyricTiltY:ctx.tiltY,lyricCameraLock:ctx.lock,lyricDisplayMode:ctx.displayMode,lyricTranslationMode:ctx.translationMode};
 shelfFrame=ctx.shelf;shelfVisibility=shelfFrame.visibility||0;shelfHoverCue.value=shelfFrame.hover||0;shelfPinnedOpen=!!shelfFrame.pinned;
 orbit.centerLocked=!!ctx.edgeGuard;innerWidth=ctx.width||1;innerHeight=ctx.height||1;
 stageLyrics.current=ctx.bounds?{userData:{lyric:{textWorldW:ctx.bounds.w,textWorldH:ctx.bounds.h}},scale:{x:1,y:1}}:null;
 if((ctx.lock&&!lastLocked)||ctx.snap)stageLyrics.snapCameraLockFrames=Math.max(stageLyrics.snapCameraLockFrames,ctx.snap||8);lastLocked=ctx.lock;
 const sonicLyricPreset=ctx.preset===7,normalizeLyricDisplayMode=value=>value||'cinema',normalizeLyricTranslationMode=value=>value||'multi';
   var layoutScale = clampRange(Number(fx.lyricScale) || 1, 0.35, 1.65);
  var layoutX = clampRange(Number(fx.lyricOffsetX) || 0, -4.0, 4.0);
  var layoutY = clampRange(Number(fx.lyricOffsetY) || 0, -2.4, 2.7);
  var layoutZ = clampRange(Number(fx.lyricOffsetZ) || 0, -3.2, 3.2);
  var layoutTiltX = clampRange(Number(fx.lyricTiltX) || 0, -84, 84);
  var layoutTiltY = clampRange(Number(fx.lyricTiltY) || 0, -84, 84);
  var skullMouthLyrics = !!(camera && fx && fx.preset === SKULL_PRESET_INDEX && skullParticleGroup && skullParticleGroup.visible);
  var shelfDetailOpen = !!(shelfManager && shelfManager.hasOpenContent && shelfManager.hasOpenContent());
  var skullShelfDetailOpen = !!(fx && fx.preset === SKULL_PRESET_INDEX && shelfDetailOpen);
  var normalShelfDetailOpen = !!(shelfDetailOpen && !skullShelfDetailOpen);
  var multiLayerLyricsActive = normalizeLyricDisplayMode(fx && fx.lyricDisplayMode) !== 'single' || normalizeLyricTranslationMode(fx && fx.lyricTranslationMode) !== 'off';
  var stageLyricRenderBase = shelfDetailOpen ? 24 : 260;
  stageLyrics.group.renderOrder = stageLyricRenderBase;
  var shelfDetailLyricProfile = shelfDetailOpen ? {
    opacity: skullShelfDetailOpen ? 0.30 : 0.38,
    readability: skullShelfDetailOpen ? 0.20 : 0.26,
    bloom: skullShelfDetailOpen ? 0.20 : 0.24,
    glowCap: skullShelfDetailOpen ? 0.050 : 0.070,
    outgoing: skullShelfDetailOpen ? 0.34 : 0.42,
    easeDown: 0.34
  } : {
    opacity: 0.96,
    readability: 0.86,
    bloom: 1,
    glowCap: 1.0,
    outgoing: 1,
    easeDown: 0.16
  };
  var shelfLyricAvoid = shouldAvoidStageLyricsForShelf();
  if (!skullMouthLyrics && shelfLyricAvoid && fx.lyricCameraLock) {
    layoutScale *= 0.72;
    layoutX = clampRange(layoutX - 1.36, -4.0, 4.0);
    layoutY = clampRange(layoutY + 0.06, -2.4, 2.7);
    layoutZ = clampRange(layoutZ + 0.72, -3.2, 3.2);
  } else if (!skullMouthLyrics && shouldOffsetLyricsForShelfDetail()) {
    layoutScale *= normalShelfDetailOpen ? 0.56 : 0.70;
    layoutX = clampRange(layoutX - (normalShelfDetailOpen ? 1.78 : 1.58), -4.0, 4.0);
    layoutY = clampRange(layoutY + (normalShelfDetailOpen ? 0.18 : 0.08), -2.4, 2.7);
    layoutZ = clampRange(layoutZ + 0.84, -3.2, 3.2);
  }
  if (skullMouthLyrics) {
    layoutScale *= skullShelfDetailOpen ? 0.52 : (shelfLyricAvoid ? 0.58 : 0.66);
    if (shelfLyricAvoid && !skullShelfDetailOpen) {
      layoutX = clampRange(layoutX - 0.36, -4.0, 4.0);
      layoutY = clampRange(layoutY + 0.02, -2.4, 2.7);
      layoutZ = clampRange(layoutZ + 0.18, -3.2, 3.2);
    }
  }
  if (sonicLyricPreset && !fx.lyricCameraLock && !skullMouthLyrics) {
    layoutY = clampRange(layoutY - 0.34, -2.4, 2.7);
    layoutZ = clampRange(layoutZ + 0.16, -3.2, 3.2);
  }
  var lockBaseDistance = 4.85;
  var lockDistance = lockBaseDistance + layoutZ;
  var cameraLockedLyrics = fx.lyricCameraLock && camera;
  var skullLyricEdgeGuard = !!(fx && fx.preset === SKULL_PRESET_INDEX && (orbit.centerLocked || orbit.recentering));
  var lockFit = (cameraLockedLyrics || skullLyricEdgeGuard || skullMouthLyrics) ? lyricCameraLockFit(layoutScale, layoutX, layoutY, skullMouthLyrics ? Math.max(2.2, 4.4 + layoutZ) : lockDistance) : 1;
  if (skullMouthLyrics) lockFit = Math.min(lockFit, 1.12);
  if (!isFinite(stageLyrics.lockFitScale)) stageLyrics.lockFitScale = 1;
  stageLyrics.lockFitScale += (lockFit - stageLyrics.lockFitScale) * (lockFit < stageLyrics.lockFitScale ? 0.18 : 0.10);
  stageLyrics.group.scale.setScalar(layoutScale * stageLyrics.lockFitScale);
  if (skullMouthLyrics) {
    stageLyrics.snapCameraLockFrames = 0;
    skullParticleGroup.updateMatrixWorld(true);
    skullLyricMouthTarget.copy(skullLyricMouthLocal).applyMatrix4(skullParticleGroup.matrixWorld);
    skullParticleGroup.getWorldQuaternion(skullLyricMouthQuat);
    skullLyricMouthForward.set(0, 0, 1).applyQuaternion(skullLyricMouthQuat);
    skullLyricMouthTarget.addScaledVector(skullLyricMouthForward, 0.020);
    skullLyricReadableQuat.copy(skullLyricMouthQuat);
    setStageLyricViewBasisFromCameraOrQuaternion(skullLyricMouthQuat);
    lyricLayoutTarget.copy(skullLyricMouthTarget);
    applyStageLyricLayoutOffset(lyricLayoutTarget, layoutX, layoutY, layoutZ);
    stageLyricTargetQuaternion(skullLyricReadableQuat, layoutTiltX, layoutTiltY);
    stageLyrics.group.userData = stageLyrics.group.userData || {};
    if (!stageLyrics.group.userData.skullMouthLocked) {
      stageLyrics.group.position.copy(lyricLayoutTarget);
      stageLyrics.group.quaternion.copy(lyricTargetQuat);
      stageLyrics.group.userData.skullMouthLocked = true;
    } else {
      stageLyrics.group.position.lerp(lyricLayoutTarget, 0.26);
      stageLyrics.group.quaternion.slerp(lyricTargetQuat, 0.30);
    }
  } else if (cameraLockedLyrics) {
    if (stageLyrics.group.userData) stageLyrics.group.userData.skullMouthLocked = false;
    setStageLyricViewBasisFromCameraOrQuaternion(null);
    lyricLayoutBase.copy(camera.position).addScaledVector(lyricCameraDir, lockBaseDistance);
    lyricCameraTarget.copy(lyricLayoutBase);
    applyStageLyricLayoutOffset(lyricCameraTarget, layoutX, layoutY, layoutZ);
    stageLyricTargetQuaternion(camera.quaternion, layoutTiltX, layoutTiltY);
    if (stageLyrics.snapCameraLockFrames > 0) {
      stageLyrics.group.position.copy(lyricCameraTarget);
      stageLyrics.group.quaternion.copy(lyricTargetQuat);
      if (stageLyrics.snapCameraLockFrames > 0) stageLyrics.snapCameraLockFrames -= 1;
    } else {
      var lockPosEase = 0.24;
      var lockQuatEase = 0.22;
      stageLyrics.group.position.lerp(lyricCameraTarget, lockPosEase);
      stageLyrics.group.quaternion.slerp(lyricTargetQuat, lockQuatEase);
    }
  } else {
    if (stageLyrics.group.userData) stageLyrics.group.userData.skullMouthLocked = false;
    stageLyrics.snapCameraLockFrames = 0;
    if (particles) {
      particles.updateMatrixWorld(true);
      particles.getWorldPosition(lyricCoverWorldPos);
      particles.getWorldQuaternion(lyricCoverWorldQuat);
    } else {
      lyricCoverWorldPos.set(0, 0, 0);
      lyricCoverWorldQuat.identity();
    }
    setStageLyricViewBasisFromCameraOrQuaternion(lyricCoverWorldQuat);
    lyricLayoutBase.copy(lyricCoverWorldPos);
    lyricLayoutTarget.copy(lyricLayoutBase);
    applyStageLyricLayoutOffset(lyricLayoutTarget, layoutX, layoutY, layoutZ);
    stageLyrics.group.position.copy(lyricLayoutTarget);
    stageLyricTargetQuaternion(lyricCoverWorldQuat, layoutTiltX, layoutTiltY);
    stageLyrics.group.quaternion.copy(lyricTargetQuat);
  }

 const value={locked:!!cameraLockedLyrics,skullMouth:skullMouthLyrics,fit:stageLyrics.lockFitScale};
 group.position.multiplyScalar(worldScale);group.scale.multiplyScalar(worldScale);lastWorldScale=worldScale;
 return value;
 }};
}
