// Mineradio GPL-3.0-only. Generated lyric motion/glitch/progress; see lyric-motion-upstream.json.
export function createLyricMotionRuntime(random=Math.random){
 const clampRange=(v,a,b)=>Math.max(a,Math.min(b,v));
 return {sparks(THREE,group,ctx){
 const textWorldW=ctx.textWorldW,worldH=ctx.worldH,dotTexture=ctx.dot,pal=null,lyricBeatGlowThreeColor=()=>ctx.color,uniforms={uPixel:ctx.pixel},fx={lyricGlowParticles:ctx.enabled};
   var sparkCount = 132;
  var pgeo = new THREE.BufferGeometry();
  var ppos = new Float32Array(sparkCount * 3);
  var pseed = new Float32Array(sparkCount);
  for (var i = 0; i < sparkCount; i++) {
    var angle = random() * Math.PI * 2;
    var ring = 0.78 + Math.pow(random(), 1.45) * 0.58;
    var rx = textWorldW * (0.50 + random() * 0.22) + 0.10;
    var ry = worldH * (0.42 + random() * 0.22) + 0.08;
    ppos[i * 3] = Math.cos(angle) * rx * ring + (random() - 0.5) * textWorldW * 0.12;
    ppos[i * 3 + 1] = Math.sin(angle) * ry * ring + (random() - 0.5) * worldH * 0.14;
    ppos[i * 3 + 2] = (random() - 0.5) * 0.24;
    pseed[i] = random() * 1000;
  }
  pgeo.setAttribute('position', new THREE.BufferAttribute(ppos, 3));
  pgeo.setAttribute('seed', new THREE.BufferAttribute(pseed, 1));
  var pmat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: dotTexture },
      uSize: { value: 0.052 },
      uOpacity: { value: 0 },
      uColor: { value: lyricBeatGlowThreeColor(pal, '#fff7d2', 0.30) },
      uPixel: uniforms.uPixel
    },
    vertexShader: [
      'attribute float seed;',
      'uniform float uSize;',
      'uniform float uPixel;',
      'varying float vSeed;',
      'void main(){',
      '  vSeed = seed;',
      '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
      '  float jitter = 0.58 + fract(sin(seed * 19.17) * 43758.5453) * 1.18;',
      '  float depth = clamp(2.2 / max(0.35, -mv.z), 0.54, 1.55);',
      '  gl_PointSize = uSize * jitter * depth * uPixel * 120.0;',
      '  gl_Position = projectionMatrix * mv;',
      '}'
    ].join('\n'),
    fragmentShader: [
      'precision highp float;',
      'uniform sampler2D uMap;',
      'uniform vec3 uColor;',
      'uniform float uOpacity;',
      'varying float vSeed;',
      'void main(){',
      '  vec4 tex = texture2D(uMap, gl_PointCoord);',
      '  float twinkle = 0.72 + fract(sin(vSeed * 7.31) * 91.7) * 0.28;',
      '  gl_FragColor = vec4(uColor * twinkle, tex.a * uOpacity);',
      '}'
    ].join('\n'),
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending
  });
  var sparks = new THREE.Points(pgeo, pmat);
  sparks.renderOrder = 44;
  sparks.visible = !!fx.lyricGlowParticles;
  group.add(sparks);


 return {sparks,sparkMat:pmat,basePositions:new Float32Array(ppos)};
 },prepare(group,ctx){
 const stageLyrics={transitionLineStep:ctx.lineStep||0},payload={mode:ctx.singleLine?'single':'cinema'},normalizeLyricDisplayMode=value=>value,lyricMotionProfile=()=>ctx.motion;
   var lineStep = clampRange(Number(stageLyrics.transitionLineStep) || 0, -2, 2);
  var singleLineSwap = payload && normalizeLyricDisplayMode(payload.mode) === 'single';
  var enterDir = singleLineSwap ? 0 : (lineStep > 0 ? -1 : (lineStep < 0 ? 1 : 0));
  var motionProfile = lyricMotionProfile();
  var singleLineStartX = singleLineSwap ? 0 : (random() - 0.5) * 0.045;
  group.position.set(singleLineStartX, 0.20, 1.46 - Math.abs(enterDir) * 0.055);
  group.scale.setScalar(0.96);
  group.userData.age = 0;
  group.userData.state = 'in';
  group.userData.lastLyricProgress = -1;
  group.userData.targetLyricProgress = 0;
  group.userData.shownLyricProgress = 0;
  group.userData.enterDirection = enterDir;
  group.userData.exitDirection = 0;
  group.userData.motionStyle = motionProfile.style;
  group.userData.floatSeed = random() * 100;
  group.userData.glitchSeed = random() * 997;
  group.userData.glitchBurst = 0;
  group.userData.glitchHold = 0;
  group.userData.glitchNextAt = 0;
  group.userData.glitchLastBeatAt = -10;


 },step(mesh,data,ctx){
 const dt=ctx.dt,t=ctx.time,lyricMotion=ctx.motion,isCurrent=ctx.current!==false,previewMotionLock=!!ctx.preview;
 const stageLyrics={beatGlow:ctx.beatGlow||0},beatCam={punch:0,thetaKick:0,phiKick:0,radiusKick:0,rollKick:0,...ctx.camera},beatPulse=ctx.pulse||0,bass=ctx.bass||0;
 const fx={cinemaShake:ctx.shake||0},verticalFloatOn=!previewMotionLock&&ctx.verticalFloat!==false,lyricFloatAmp=verticalFloatOn?(lyricMotion.floatAmp||1):0,skullMouthLyrics=!!ctx.skullMouth,singleLineSwap=!!ctx.singleLine;
 mesh.userData.age=(mesh.userData.age||0)+dt;
 let a=Math.min(1,mesh.userData.age/(isCurrent?lyricMotion.enter:lyricMotion.exit));a=a*a*(3-2*a);
 const lineStepWorld=clampRange(Number(data.lineWorldStep)||lyricMotion.slide,.20,.94),style=mesh.userData.motionStyle||lyricMotion.style,seed=mesh.userData.floatSeed||0;
     if (previewMotionLock) {
      if (!mesh.userData.progressPreviewMotionLocked) {
        mesh.userData.progressPreviewHoldX = Number(mesh.position.x) || 0;
        mesh.userData.progressPreviewHoldY = Number(mesh.position.y) || 0;
        mesh.userData.progressPreviewHoldZ = Number(mesh.position.z) || 0;
        mesh.userData.progressPreviewHoldScale = Number(mesh.scale.x) || 1;
        mesh.userData.progressPreviewHoldRotationZ = Number(mesh.rotation.z) || 0;
        mesh.userData.progressPreviewMotionLocked = true;
      }
      mesh.userData.progressPreviewMotionBlend = 0;
    } else {
      if (mesh.userData.progressPreviewMotionLocked) {
        mesh.userData.progressPreviewMotionLocked = false;
        mesh.userData.progressPreviewMotionBlend = 0;
      }
      if (isFinite(Number(mesh.userData.progressPreviewMotionBlend)) && Number(mesh.userData.progressPreviewMotionBlend) < 1) {
        mesh.userData.progressPreviewMotionBlend = Math.min(1, Number(mesh.userData.progressPreviewMotionBlend) + dt / 0.32);
      } else {
        mesh.userData.progressPreviewMotionBlend = 1;
      }
    }

 var previewMotionBlend=previewMotionLock?0:clampRange(Number(mesh.userData.progressPreviewMotionBlend),0,1);
     var glitchAmount = !previewMotionLock && style === 'glitch' ? clampRange(Number(lyricMotion.glitch) || 0, 0, 1.5) : 0;
    var glitchSlice = style === 'glitch' ? clampRange(Number(lyricMotion.glitchSlice) || 0, 0, 1.4) : 0;
    var glitchRate = style === 'glitch' ? clampRange(Number(lyricMotion.glitchRate) || 1, 0.45, 2.2) : 1;
    var glitchJitter = style === 'glitch' ? clampRange(Number(lyricMotion.glitchJitter) || 0, 0, 1.8) : 0;
    var glitchCameraDrive = 0;
    var glitchPulse = 0;
    if (glitchAmount > 0) {
      var beatShake = clampRange(Math.abs(beatCam.rollKick) * 1.5 + Math.abs(beatCam.thetaKick) * 0.8 + Math.abs(beatCam.radiusKick) * 1.25 + beatCam.punch * 1.05, 0, 1.35);
      var rawBeatDrive = clampRange(Math.max(beatPulse * 1.12, stageLyrics.beatGlow * 0.86, beatShake) * (0.86 + clampRange(Number(fx && fx.cinemaShake) || 0, 0, 1.8) * 0.10), 0, 1.55);
      var beatFollowDrive = lyricMotion.glitchCameraBind ? rawBeatDrive : 0;
      var rhythmGate = lyricMotion.glitchCameraBind ? clampRange((beatFollowDrive - 0.14) / 0.58, 0, 1) : 1;
      glitchCameraDrive = beatFollowDrive;
      if (!isFinite(mesh.userData.glitchNextAt) || mesh.userData.glitchNextAt <= 0) {
        mesh.userData.glitchNextAt = t + (0.09 + random() * 0.34) / (0.62 + glitchRate * 0.42);
      }
      if (lyricMotion.glitchCameraBind && beatFollowDrive > 0.22 && t - (mesh.userData.glitchLastBeatAt || -10) > 0.055) {
        mesh.userData.glitchBurst = Math.max(mesh.userData.glitchBurst || 0, beatFollowDrive * rhythmGate * (0.52 + glitchJitter * 0.18 + random() * 0.58));
        mesh.userData.glitchHold = Math.max(mesh.userData.glitchHold || 0, (0.014 + random() * 0.060) * (0.75 + glitchJitter * 0.20));
        mesh.userData.glitchSeed = random() * 997;
        mesh.userData.glitchLastBeatAt = t;
        mesh.userData.glitchNextAt = Math.min(mesh.userData.glitchNextAt, t + (0.055 + random() * 0.16));
      }
      if (t >= mesh.userData.glitchNextAt) {
        if (!lyricMotion.glitchCameraBind || beatFollowDrive > 0.30) {
          var randomBurst = 0.12 + Math.pow(random(), 0.52) * (lyricMotion.glitchCameraBind ? 0.48 : 0.66);
          randomBurst *= lyricMotion.glitchCameraBind ? rhythmGate : 1;
          mesh.userData.glitchBurst = Math.max(mesh.userData.glitchBurst || 0, randomBurst);
          mesh.userData.glitchHold = Math.max(mesh.userData.glitchHold || 0, (0.010 + random() * 0.076) * (0.80 + glitchJitter * 0.18));
          mesh.userData.glitchSeed = random() * 997;
        }
        mesh.userData.glitchNextAt = t + (lyricMotion.glitchCameraBind ? (0.14 + random() * 0.55) : (0.075 + random() * 0.52)) / (0.58 + glitchRate * 0.46);
      }
      mesh.userData.glitchHold = Math.max(0, (mesh.userData.glitchHold || 0) - dt);
      var decay = mesh.userData.glitchHold > 0 ? Math.pow(0.22, dt) : Math.pow(0.018, dt);
      mesh.userData.glitchBurst = Math.max(0, (mesh.userData.glitchBurst || 0) * decay);
      glitchPulse = clampRange(((mesh.userData.glitchBurst || 0) * rhythmGate + beatFollowDrive * (0.16 + glitchJitter * 0.045)) * glitchAmount, 0, 1.95);
    }
    if (data.textMat && data.textMat.uniforms) {
      if (data.textMat.uniforms.uGlitchBurst) data.textMat.uniforms.uGlitchBurst.value = glitchPulse;
      if (data.textMat.uniforms.uGlitchSeed) data.textMat.uniforms.uGlitchSeed.value = mesh.userData.glitchSeed || seed || 0;
    }
    var glitchJitterSeed = mesh.userData.glitchSeed || seed;
    var jitterScale = 0.50 + glitchJitter * 0.62;
    var textJitterX = glitchPulse ? Math.sin(t * (61.0 + glitchRate * 26.0) + glitchJitterSeed) * (0.011 + glitchSlice * 0.023) * (0.65 + glitchPulse * 0.55) * jitterScale : 0;
    var textJitterY = glitchPulse ? Math.cos(t * (37.0 + glitchRate * 15.0) + glitchJitterSeed * 1.7) * (0.003 + glitchSlice * 0.005) * (0.55 + glitchPulse * 0.45) * jitterScale : 0;

     var shownProgress = mesh.userData.shownLyricProgress || 0;
    if (isCurrent && data.textMat && data.textMat.uniforms && data.textMat.uniforms.uProgress) {
      var targetProgress = clampRange(Number(mesh.userData.targetLyricProgress) || 0, 0, 1);
      shownProgress = clampRange(Number(data.textMat.uniforms.uProgress.value) || 0, 0, 1);
      if (mesh.userData.nativeKaraokeProgress) {
        shownProgress = targetProgress;
      } else {
        var progressDiff = targetProgress - shownProgress;
        var progressEase = Math.abs(progressDiff) > 0.42 ? Math.max(0.52, lyricMotion.progressEase * 1.55) : lyricMotion.progressEase;
        if (mesh.userData.age < 0.16) progressEase = Math.max(progressEase, 0.28);
        shownProgress = clampRange(shownProgress + progressDiff * progressEase, 0, 1);
      }
      data.textMat.uniforms.uProgress.value = shownProgress;
      mesh.userData.shownLyricProgress = shownProgress;
    }

     if (data.textMesh) {
      data.textMesh.position.x += (textJitterX - data.textMesh.position.x) * (glitchPulse ? 0.74 : 0.22);
      data.textMesh.position.y += (textJitterY - data.textMesh.position.y) * (glitchPulse ? 0.74 : 0.22);
    }
    if (data.readability) {
      data.readability.position.x += (textJitterX * 0.46 - data.readability.position.x) * (glitchPulse ? 0.58 : 0.18);
      data.readability.position.y += (textJitterY * 0.40 - data.readability.position.y) * (glitchPulse ? 0.58 : 0.18);
    }
    if (data.context) {
      data.context.position.x += (textJitterX * 0.28 - data.context.position.x) * (glitchPulse ? 0.44 : 0.12);
    }

 if(isCurrent){      var breathe = (Math.sin(t * 0.92 + seed) * 0.050 + Math.sin(t * 0.41 + seed * 0.7) * 0.028) * lyricFloatAmp * previewMotionBlend;
      if (previewMotionLock) {
        mesh.position.set(
          Number(mesh.userData.progressPreviewHoldX) || 0,
          Number(mesh.userData.progressPreviewHoldY) || 0,
          Number(mesh.userData.progressPreviewHoldZ) || 0
        );
        mesh.scale.setScalar(Number(mesh.userData.progressPreviewHoldScale) || 1);
        mesh.rotation.z = Number(mesh.userData.progressPreviewHoldRotationZ) || 0;
      } else if (skullMouthLyrics) {
        var mouthMeshY = -0.070 + (Math.sin(t * 0.50 + seed) * 0.018 + Math.sin(t * 1.12 + seed) * 0.006) * previewMotionBlend;
        var mouthMeshZ = 0.018 + Math.cos(t * 0.46 + seed) * 0.007 * previewMotionBlend;
        var mouthMeshScale = 1.08 + a * 0.040 + breathe * 0.12 + bass * 0.024 + beatPulse * 0.014;
        if (!mesh.userData.skullMouthMeshLocked) {
          mesh.position.set(0, mouthMeshY, mouthMeshZ);
          mesh.userData.skullMouthMeshLocked = true;
        } else {
          mesh.position.x += (0 - mesh.position.x) * 0.18;
          mesh.position.y += (mouthMeshY - mesh.position.y) * 0.16;
          mesh.position.z += (mouthMeshZ - mesh.position.z) * 0.18;
        }
        mesh.scale.setScalar(previewMotionBlend < 1 ? mesh.scale.x + (mouthMeshScale - mesh.scale.x) * 0.06 : mouthMeshScale);
        var mouthRotationTarget = (Math.sin(t * 0.30 + seed) * 0.010 + textJitterX * 0.20 + glitchCameraDrive * glitchAmount * 0.012) * previewMotionBlend;
        mesh.rotation.z = previewMotionBlend < 1 ? mesh.rotation.z + (mouthRotationTarget - mesh.rotation.z) * 0.18 : mouthRotationTarget;
      } else {
        mesh.userData.skullMouthMeshLocked = false;
        var rootScaleTarget = 0.96 + a * 0.055 + breathe + bass * 0.038 + beatPulse * 0.014;
        mesh.scale.setScalar(previewMotionBlend < 1 ? mesh.scale.x + (rootScaleTarget - mesh.scale.x) * 0.06 : rootScaleTarget);
        if (singleLineSwap) {
          mesh.position.y += ((0.18 + (verticalFloatOn ? (Math.sin(t * 0.55 + seed) * 0.055 + Math.sin(t * 1.35 + seed) * 0.014) * previewMotionBlend : 0)) - mesh.position.y) * 0.075;
          mesh.position.z += ((1.48 + (verticalFloatOn ? Math.cos(t * 0.48 + seed) * 0.080 * previewMotionBlend : 0)) - mesh.position.z) * 0.080;
        } else {
          var enterDir = mesh.userData.enterDirection || 0;
          var enterOffsetY = enterDir * lineStepWorld * (1 - a);
          var progressLift = -shownProgress * 0.026;
          mesh.position.y += ((0.20 + enterOffsetY + progressLift + (verticalFloatOn ? (Math.sin(t * 0.55 + seed) * 0.046 + Math.sin(t * 1.35 + seed) * 0.012) * previewMotionBlend : 0)) - mesh.position.y) * (enterDir ? 0.115 : 0.080);
          mesh.position.z += ((1.48 - Math.abs(enterDir) * 0.045 * (1 - a) + (verticalFloatOn ? Math.cos(t * 0.48 + seed) * 0.070 * previewMotionBlend : 0)) - mesh.position.z) * 0.090;
        }
        var rootRotationTarget = (Math.sin(t * 0.34 + seed) * (style === 'smooth' ? 0.006 : (style === 'float' ? 0.026 : 0.018)) + textJitterX * 0.18 + glitchCameraDrive * glitchAmount * 0.014) * previewMotionBlend;
        mesh.rotation.z = previewMotionBlend < 1 ? mesh.rotation.z + (rootRotationTarget - mesh.rotation.z) * 0.18 : rootRotationTarget;
      }
}else if(previewMotionLock){mesh.position.set(Number(mesh.userData.progressPreviewHoldX)||0,Number(mesh.userData.progressPreviewHoldY)||0,Number(mesh.userData.progressPreviewHoldZ)||0);mesh.scale.setScalar(Number(mesh.userData.progressPreviewHoldScale)||1);mesh.rotation.z=Number(mesh.userData.progressPreviewHoldRotationZ)||0;}else{
    if (singleLineSwap) {
      mesh.position.z -= dt * 0.26;
      mesh.position.y += dt * 0.08;
      mesh.scale.setScalar(0.98 - a * 0.06);
  
    }else{    if (!isFinite(mesh.userData.exitStartY)) mesh.userData.exitStartY = mesh.position.y;
    if (!isFinite(mesh.userData.exitStartZ)) mesh.userData.exitStartZ = mesh.position.z;
    var exitDir = mesh.userData.exitDirection || 0;
    mesh.position.y += ((mesh.userData.exitStartY + exitDir * lineStepWorld * 1.02 * a + 0.050 * a) - mesh.position.y) * (lyricMotion.style === 'quick' ? 0.24 : 0.18);
    mesh.position.z += ((mesh.userData.exitStartZ - 0.24 * a) - mesh.position.z) * 0.16;
    mesh.scale.setScalar(0.98 - a * 0.06);
}}
 return {a,seed,textJitterX,textJitterY,glitchPulse,shownProgress};
 },particles(data,ctx){
 const dt=ctx.dt,t=ctx.time,seed=ctx.seed||0,bass=ctx.bass||0,mid=ctx.mid||0,stageLyrics={beatGlow:ctx.beatGlow||0},fx={lyricGlowParticles:ctx.particles};
 const getLyricSparkOpacity=data=>data.sparkMat?.uniforms?.uOpacity?.value??data.sparkMat?.opacity??0;
       if (data.sparks && data.sparkMat) data.sparks.visible = fx.lyricGlowParticles || getLyricSparkOpacity(data) > 0.015;
      if (data.sparks && data.basePositions) {
        var pos = data.sparks.geometry.attributes.position;
        var arr = pos.array, base = data.basePositions;
        data.sparks.rotation.z += ((fx.lyricGlowParticles ? 0.0009 : 0.00025) + stageLyrics.beatGlow * 0.0007) * (dt * 60);
        data.sparks.rotation.x = Math.sin(t * 0.12 + seed) * 0.012;
        for (var si = 0; si < arr.length / 3; si++) {
          var s = si * 12.989 + seed;
          var particleBeat = fx.lyricGlowParticles ? stageLyrics.beatGlow : 0;
          var dustBreath = fx.lyricGlowParticles ? (0.62 + 0.38 * Math.sin(t * (0.32 + (si % 7) * 0.025) + s)) : 0.18;
          var drift = fx.lyricGlowParticles ? 1 : 0.30;
          arr[si * 3] = base[si * 3] + Math.sin(t * (0.18 + (si % 5) * 0.025) + s) * (0.045 + bass * 0.030 + particleBeat * 0.052) * drift + Math.cos(t * 0.11 + s) * 0.018 * dustBreath;
          arr[si * 3 + 1] = base[si * 3 + 1] + Math.cos(t * (0.16 + (si % 6) * 0.024) + s) * (0.042 + mid * 0.026 + particleBeat * 0.046) * drift + Math.sin(t * 0.13 + s) * 0.016 * dustBreath;
          arr[si * 3 + 2] = base[si * 3 + 2] + Math.sin(t * (0.24 + (si % 4) * 0.035) + s) * (0.036 + particleBeat * 0.028) * drift;
        }
        pos.needsUpdate = true;
      }

 }};
}
