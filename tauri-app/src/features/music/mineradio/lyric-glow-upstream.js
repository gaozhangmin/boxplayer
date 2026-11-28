// Mineradio GPL-3.0-only. Generated lyric lighting; see lyric-glow-upstream.json.
export function createLyricGlowRuntime(){
 const stageLyrics={beatGlow:0,highBloom:0,glowFollowX:0,glowFollowY:0,glowFollowRoll:0};
 const clamp01=value=>Math.max(0,Math.min(1,value)),clampRange=(value,min,max)=>Math.max(min,Math.min(max,value));
 const SKULL_PRESET_INDEX=6,SONIC_PRESET_INDEX=7;
 function getLyricSparkOpacity(data) {
  if (!data || !data.sparkMat) return 0;
  if (data.sparkMat.uniforms && data.sparkMat.uniforms.uOpacity) return Number(data.sparkMat.uniforms.uOpacity.value) || 0;
  return Number(data.sparkMat.opacity) || 0;
}
function setLyricSparkOpacity(data, value) {
  if (!data || !data.sparkMat) return;
  value = clampRange(Number(value) || 0, 0, 1);
  if (data.sparkMat.uniforms && data.sparkMat.uniforms.uOpacity) data.sparkMat.uniforms.uOpacity.value = value;
  else data.sparkMat.opacity = value;
}
function getLyricSparkSize(data) {
  if (!data || !data.sparkMat) return 0.035;
  if (data.sparkMat.uniforms && data.sparkMat.uniforms.uSize) return Number(data.sparkMat.uniforms.uSize.value) || 0.035;
  return Number(data.sparkMat.size) || 0.035;
}
function setLyricSparkSize(data, value) {
  if (!data || !data.sparkMat) return;
  value = Math.max(0.002, Number(value) || 0.035);
  if (data.sparkMat.uniforms && data.sparkMat.uniforms.uSize) data.sparkMat.uniforms.uSize.value = value;
  else data.sparkMat.size = value;
}
function setLyricSparkColor(data, color) {
  if (!data || !data.sparkMat) return;
  if (data.sparkMat.uniforms && data.sparkMat.uniforms.uColor) data.sparkMat.uniforms.uColor.value.copy(color);
  else if (data.sparkMat.color) data.sparkMat.color.copy(color);
}
 return {step(ctx){
 const t=ctx.time,fx={lyricGlow:ctx.strength>0,lyricGlowStrength:ctx.strength,lyricGlowBeat:ctx.followBeat,preset:ctx.preset},lyricSunEnergy=ctx.sunEnergy||0,beatPulse=ctx.pulse||0,beatCam={punch:0,radiusKick:0,thetaKick:0,phiKick:0,rollKick:0,...ctx.camera},skullBeatFlash=ctx.skullFlash||0;
   var lyricGlowStrength = fx.lyricGlow ? Math.min(0.85, Math.max(0, fx.lyricGlowStrength)) : 0;
  var glowDrive = Math.min(1.7, Math.max(0, lyricGlowStrength / 0.50));
  var glowBreath = lyricGlowStrength > 0 ? (0.5 + 0.5 * Math.sin(t * 1.05)) : 0;
  var musicBloom = Math.max(lyricSunEnergy, beatPulse * 0.10);
  var beatGlowRaw = fx.lyricGlowBeat && lyricGlowStrength > 0
    ? Math.max(beatPulse * 1.22, beatCam.punch * 0.86 + beatCam.radiusKick * 1.85)
    : 0;
  stageLyrics.beatGlow += (beatGlowRaw - stageLyrics.beatGlow) * (beatGlowRaw > stageLyrics.beatGlow ? 0.32 : 0.10);
  if (!isFinite(stageLyrics.beatGlow)) stageLyrics.beatGlow = 0;
  var skullLyricPreset = !!(fx && fx.preset === SKULL_PRESET_INDEX);
  var sonicLyricPreset = !!(typeof SONIC_PRESET_INDEX !== 'undefined' && fx && fx.preset === SONIC_PRESET_INDEX);
  var solarBloom = lyricGlowStrength > 0 ? (0.18 + glowBreath * 0.16 + musicBloom * 0.90 + stageLyrics.beatGlow * 1.18 + Math.sin(t * 0.37 + 1.2) * 0.035) * glowDrive : 0;
  if (skullLyricPreset && lyricGlowStrength > 0) {
    solarBloom = (0.035 + glowBreath * 0.030 + musicBloom * 0.11 + Math.pow(Math.max(0, stageLyrics.beatGlow), 1.26) * 1.45 + Math.pow(Math.max(0, skullBeatFlash || 0), 1.08) * 1.18) * glowDrive;
  }
  solarBloom = Math.max(0, Math.min(1.45, solarBloom));
  stageLyrics.highBloom += (solarBloom - stageLyrics.highBloom) * (solarBloom > stageLyrics.highBloom ? (skullLyricPreset ? 0.22 : 0.075) : (skullLyricPreset ? 0.070 : 0.050));
  if (!isFinite(stageLyrics.highBloom)) stageLyrics.highBloom = 0;
  var followDrive = fx.lyricGlowBeat && lyricGlowStrength > 0 ? Math.min(1.35, stageLyrics.beatGlow) : 0;
  var followXTarget = followDrive * (beatCam.thetaKick * 34 + beatCam.rollKick * 8);
  var followYTarget = followDrive * (beatCam.phiKick * 42 - beatCam.radiusKick * 0.48);
  var followRollTarget = followDrive * (beatCam.rollKick * 22 + beatCam.thetaKick * 10);
  stageLyrics.glowFollowX += (followXTarget - stageLyrics.glowFollowX) * 0.26;
  stageLyrics.glowFollowY += (followYTarget - stageLyrics.glowFollowY) * 0.24;
  stageLyrics.glowFollowRoll += (followRollTarget - stageLyrics.glowFollowRoll) * 0.22;
  stageLyrics.glowFollowX *= 0.92;
  stageLyrics.glowFollowY *= 0.92;
  stageLyrics.glowFollowRoll *= 0.90;

 return {...stageLyrics};
 },apply(data,ctx){
 const t=ctx.time,seed=ctx.seed||0,fx={lyricGlowBeat:ctx.followBeat,lyricGlowParticles:ctx.particles},lyricGlowStrength=ctx.strength,glowDrive=Math.min(1.7,Math.max(0,lyricGlowStrength/.50)),shelfDetailOpen=!!ctx.shelfOpen,shelfDetailLyricDim=ctx.shelfDim,shelfDetailLyricProfile={glowCap:ctx.glowCap},lyricMotion={glowLift:ctx.glowLift||1},style=ctx.style,bass=ctx.bass||0;
 const light=ctx.state||stageLyrics;
 const glowX=light.glowFollowX*(ctx.followMix??1),glowY=light.glowFollowY*(ctx.followMix??1),glowRoll=light.glowFollowRoll*(ctx.followMix??1),textJitterX=ctx.jitterX||0,textJitterY=ctx.jitterY||0;
 const lyricSunColor=ctx.colors.sun,lyricSunHotColor=ctx.colors.hot,lyricStageGlowThreeColor=()=>ctx.colors.glow;
 let solar=light.highBloom*shelfDetailLyricDim;
     if (data.glow) {
      var glowFollowX = data.glowFrameLocked ? 0.045 : 0.14;
      var glowFollowY = data.glowFrameLocked ? 0.040 : 0.12;
      data.glow.visible = !data.suppressStaticGlow;
      if (!data.suppressStaticGlow) {
        data.glow.position.set(glowX * glowFollowX + textJitterX * 0.32, glowY * glowFollowY + textJitterY * 0.36, -0.006);
        data.glow.rotation.z = glowRoll * 0.30;
      }
    }
    if (data.sun) {
      data.sun.visible = !data.suppressStaticGlow;
      if (!data.suppressStaticGlow) {
        data.sun.position.set(glowX * 0.42, 0.02 + glowY * 0.34, -0.035);
        data.sun.rotation.z = glowRoll * 0.36;
      }
    }
    if (data.sparks) {
      data.sparks.position.set(glowX * 0.24, glowY * 0.22, 0.010);
      data.sparks.rotation.z = glowRoll * 0.22;
    }

       if (data.textMat && data.textMat.uniforms.uSolar) {
        var solarTarget = light.highBloom * shelfDetailLyricDim;
        var solarEase = shelfDetailOpen && data.textMat.uniforms.uSolar.value > solarTarget ? 0.26 : 0.12;
        data.textMat.uniforms.uSolar.value += (solarTarget - data.textMat.uniforms.uSolar.value) * solarEase;
      }
      solar = light.highBloom * shelfDetailLyricDim;
      var warmth = Math.max(0, Math.min(1, solar * 1.10));
      if (data.glowMat) {
        var glowTarget = lyricGlowStrength > 0 ? Math.min(shelfDetailLyricProfile.glowCap, (0.075 + solar * 0.34 + light.beatGlow * 0.16 * shelfDetailLyricDim) * Math.min(3.0, glowDrive) * (lyricMotion.glowLift || 1)) : 0;
        if (data.suppressStaticGlow) glowTarget = 0;
        data.glowMat.opacity += (glowTarget - data.glowMat.opacity) * (glowTarget > data.glowMat.opacity ? 0.095 : (shelfDetailOpen ? 0.20 : 0.055));
        data.glowMat.color.copy(lyricStageGlowThreeColor(light.palette, '#9cffdf', 0.36)).lerp(lyricSunHotColor, warmth);
      }
      if (data.sparkMat) {
        var sparkTarget = lyricGlowStrength > 0 && fx.lyricGlowParticles && !shelfDetailOpen ? Math.min(0.42, (0.10 + solar * 0.14 + light.beatGlow * 0.10) * Math.min(1.6, glowDrive)) : 0;
        var sparkOpacity = getLyricSparkOpacity(data);
        sparkOpacity += (sparkTarget - sparkOpacity) * (sparkTarget > sparkOpacity ? 0.13 : (shelfDetailOpen ? 0.22 : 0.075));
        setLyricSparkOpacity(data, sparkOpacity);
        var sparkSizeTarget = fx.lyricGlowParticles && !shelfDetailOpen ? (0.050 + solar * 0.016 + light.beatGlow * 0.026 + bass * 0.008) : 0.035;
        setLyricSparkSize(data, getLyricSparkSize(data) + (sparkSizeTarget - getLyricSparkSize(data)) * 0.12);
        var sparkColor = lyricSunHotColor.clone().lerp(lyricSunColor, 0.22 + solar * 0.18);
        setLyricSparkColor(data, sparkColor);
      }
      if (data.sunMat) {
        var sunTarget = lyricGlowStrength > 0 && !shelfDetailOpen ? Math.min(0.88, (Math.pow(Math.min(1.35, solar), 1.08) * 0.28 + light.beatGlow * 0.20) * Math.min(2.4, glowDrive) * (style === 'shine' ? 1.18 : 1)) : 0;
        if (data.suppressStaticGlow) sunTarget = 0;
        data.sunMat.opacity += (sunTarget - data.sunMat.opacity) * (shelfDetailOpen ? 0.18 : 0.055);
        data.sunMat.color.copy(lyricSunColor).lerp(lyricSunHotColor, solar * 0.55);
      }
      if (data.sun) {
        var sunPulse = solar;
        var beatScale = fx.lyricGlowBeat ? light.beatGlow * 0.24 : 0;
        data.sun.scale.set(0.82 + sunPulse * 0.36 + beatScale + Math.sin(t * 1.6) * sunPulse * 0.018, 0.60 + sunPulse * 0.34 + beatScale * 0.72 + Math.cos(t * 1.25) * sunPulse * 0.020, 1);
        data.sun.rotation.z += Math.sin(t * 0.32 + seed) * 0.010 * sunPulse;
      }

 }};
}
