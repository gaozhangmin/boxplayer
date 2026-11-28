export const skullAssetPath='/assets/@mineradio/skull-decimation-points.bin';
// Mineradio GPL-3.0-only. Generated visual and beat runtime; see cover-upstream.json.
export const coverVertexShader="\nprecision highp float;\nuniform float uTime, uBass, uMid, uTreble, uBeat, uEnergy, uBurstAmt;\nuniform float uPreset, uIntensity, uDepth, uPointScale, uSpeed, uTwist;\nuniform float uVinylSpin;\nuniform float uColorBoost, uScatter, uCoverRes, uBgFade;\nuniform float uHasCover, uHasDepth, uEdgeEnabled, uAiBoost;\nuniform float uMouseActive, uPixel, uColorMixT, uLoading;\nuniform sampler2D uCoverTex, uPrevCoverTex, uEdgeTex, uRippleTex;\nuniform int uRippleCount;\nuniform vec2 uMouseXY, uHandXY;\nuniform float uHandActive, uGestureGrip;\nuniform vec3 uTintColor;\nuniform float uTintStrength;\nattribute vec2 aUv;\nattribute float aRand;\nvarying vec3 vColor;\nvarying float vBright, vRipple, vEdgeBoost, vAlpha, vSourceLum;\n\n#define PI 3.14159265359\n\nvec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}\nvec4 mod289v(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}\nvec4 perm(vec4 x){return mod289v(((x*34.0)+1.0)*x);}\nfloat snoise(vec3 v){\n  const vec2 C=vec2(1.0/6.0,1.0/3.0);\n  const vec4 D=vec4(0.0,0.5,1.0,2.0);\n  vec3 i=floor(v+dot(v,C.yyy));\n  vec3 x0=v-i+dot(i,C.xxx);\n  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g;\n  vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);\n  vec3 x1=x0-i1+C.xxx;\n  vec3 x2=x0-i2+C.yyy;\n  vec3 x3=x0-D.yyy;\n  i=mod289(i);\n  vec4 p=perm(perm(perm(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));\n  float n_=0.142857142857;\n  vec3 ns=n_*D.wyz-D.xzx;\n  vec4 j=p-49.0*floor(p*ns.z*ns.z);\n  vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);\n  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy;\n  vec4 h=1.0-abs(x)-abs(y);\n  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);\n  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0;\n  vec4 sh=-step(h,vec4(0.0));\n  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;\n  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);\n  vec4 norm=inversesqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));\n  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;\n  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);\n  m=m*m;\n  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));\n}\n\nfloat hash11(float p) {\n  return fract(sin(p * 127.1) * 43758.5453123);\n}\n\nvec2 safeCoverUv(vec2 uv) {\n  return clamp(uv, vec2(0.0012), vec2(0.9988));\n}\n\nvec3 sampleNewCoverColor(vec2 uv) {\n  return texture2D(uCoverTex, safeCoverUv(uv)).rgb;\n}\n\nvec3 samplePrevCoverColor(vec2 uv) {\n  return texture2D(uPrevCoverTex, safeCoverUv(uv)).rgb;\n}\n\nvec4 sampleEdgeColor(vec2 uv) {\n  return texture2D(uEdgeTex, safeCoverUv(uv));\n}\n\nfloat rippleSumAt(vec2 p, out float maxAmp) {\n  float sum = 0.0; maxAmp = 0.0;\n  for (int ri = 0; ri < 12; ri++) {\nif (ri >= uRippleCount) break;\nfloat vCoord = (float(ri) + 0.5) / 12.0;\nvec4 rd = texture2D(uRippleTex, vec2(0.5, vCoord));\nfloat age = rd.z; float str = rd.w;\nif (str < 0.005 || age < 0.0 || age > 2.0) continue;\nfloat dx = p.x - rd.x, dy = p.y - rd.y;\nfloat dist = sqrt(dx*dx + dy*dy);\nfloat lifeN = age / 2.0;\nfloat fadeIn  = smoothstep(0.0, 0.06, age);\nfloat fadeOut = 1.0 - smoothstep(0.7, 1.0, lifeN);\nfloat env = fadeIn * fadeOut;\n// v7.1: 把幅度放大 — 中心凸起更高更宽\nfloat bulgeW = 0.55 + age * 0.80;\nfloat bulge  = exp(-dist*dist / (2.0 * bulgeW * bulgeW)) * (1.0 - smoothstep(0.0, 0.55, lifeN));\nfloat waveR  = age * 2.10;\nfloat ringW  = 0.40 + age * 0.22;\nfloat ring   = exp(-pow((dist - waveR) / ringW, 2.0));\n// v7.1: 提升整体幅度 ×2\nfloat local  = (bulge * 2.4 + ring * 1.30) * env * str;\nsum += local;\nmaxAmp = max(maxAmp, abs(local));\n  }\n  return sum;\n}\n\nvoid main(){\n  float t = uTime * uSpeed;\n  vec3 pos;\n  vec2 sampleUv = safeCoverUv(aUv);\n  // 切歌颜色渐变: 在新旧封面间 mix\n  vec3 newCol = sampleNewCoverColor(sampleUv);\n  vec3 prevCol = samplePrevCoverColor(sampleUv);\n  vec3 coverColor = mix(prevCol, newCol, clamp(uColorMixT, 0.0, 1.0));\n  vec4 edge = sampleEdgeColor(sampleUv);\n  float depthVal = edge.r;\n  float edgeVal  = edge.g;\n  float fgMask   = edge.b;\n  float lumVal   = edge.a;\n  float maxRippleAmp = 0.0;\n  float rippleZ = 0.0;\n\n  vec3 defaultColor = mix(\nvec3(0.36, 0.28, 0.72),\nmix(vec3(0.85, 0.55, 0.95), vec3(0.45, 0.78, 0.95), aUv.x),\naUv.y\n  );\n  vColor = mix(defaultColor, coverColor, uHasCover);\n  vAlpha = 1.0;\n\n  // 律动强度的真实倍数 (放大 intensity 滑块的影响)\n  float K = uIntensity * 1.6;   // 滑块 1.0 → K=1.6, 滑块 1.6 → K=2.56\n\n  // ====================================================\n  //  Preset 0: SILK — 丝绸 (xy 平面, z 涟漪)\n  //  v7.1: 全部位移 ×2.5\n  // ====================================================\n  if (uPreset < 0.5) {\npos = position;\nrippleZ = rippleSumAt(pos.xy, maxRippleAmp);\n\nfloat midN = snoise(vec3(pos.x*1.4, pos.y*1.4, t*0.55)) * 0.6\n           + snoise(vec3(pos.x*2.8+5.0, pos.y*2.8-3.0, t*0.85)) * 0.4;\nfloat midMask = 0.55 + 0.45 * snoise(vec3(pos.x*0.4, pos.y*0.4, t*0.18));\nfloat midDisp = midN * uMid * 0.55 * midMask * K;       // 0.20 → 0.55\n\nfloat trebleJ = snoise(vec3(pos.x*6.5, pos.y*6.5, t*3.5 + aRand*4.0)) * uTreble * 0.18 * K;  // 0.06→0.18\nfloat bassBreath = snoise(vec3(pos.x*0.35, pos.y*0.35, t*0.4)) * uBass * 0.42 * K;          // 0.14→0.42\n\n// AI 深度: 显著强化 (0.85 → 1.4)\nfloat depthZ = (depthVal - 0.5) * uAiBoost * uDepth * 1.40 * uHasDepth;\n\npos.z = rippleZ * 1.30 + midDisp + trebleJ + bassBreath + depthZ;\n  }\n\n  // ====================================================\n  //  Preset 1: TUNNEL — 隧道 + 自旋\n  // ====================================================\n  else if (uPreset < 1.5) {\n// v7.1: 整体自旋 — 整管缓慢绕 Z 轴\nfloat spin = t * 0.12;\nfloat angle = aUv.x * 2.0 * PI + spin;\nfloat flow = aUv.y - t * 0.08 * (1.0 + uBass * 0.55);\nflow = fract(flow);\nfloat zPos = (flow - 0.5) * 9.0;\nfloat baseR = 2.0 - uBass * 0.28 * K;                  // bass 收缩更明显\nfloat ripG  = sin(angle * 5.0 + zPos * 1.4 + t * 2.2) * 0.10 * (uMid + uTreble) * K;   // 0.04→0.10\nfloat r = baseR + ripG;\npos.x = cos(angle) * r;\npos.y = sin(angle) * r;\npos.z = zPos;\n\nsampleUv = vec2(aUv.x, flow);\nsampleUv = safeCoverUv(sampleUv);\nnewCol = sampleNewCoverColor(sampleUv);\nprevCol = samplePrevCoverColor(sampleUv);\ncoverColor = mix(prevCol, newCol, clamp(uColorMixT, 0.0, 1.0));\nvColor = mix(defaultColor, coverColor, uHasCover);\n\nfloat depthFade = smoothstep(-4.5, 4.5, zPos);\nvColor *= 0.4 + depthFade * 0.7;\n  }\n\n  // ====================================================\n  //  Preset 2: ORBIT — 星球 (保留自转)\n  //  v7.1: 律动幅度加大\n  // ====================================================\n  else if (uPreset < 2.5) {\nfloat theta = aUv.x * 2.0 * PI;\nfloat phi   = (aUv.y - 0.5) * PI;\nfloat baseR = 2.2;\nfloat trebFlare = snoise(vec3(theta * 1.5, phi * 1.5, t * 0.7)) * uTreble * 0.85 * K;   // 0.40→0.85\nfloat bassExpand = uBass * 0.35 * K;                                                      // 0.18→0.35\nfloat r = baseR * (1.0 + bassExpand) + trebFlare;\n\npos.x = r * cos(phi) * cos(theta);\npos.y = r * sin(phi);\npos.z = r * cos(phi) * sin(theta);\n\nfloat yaw = t * 0.18;\nfloat cy = cos(yaw), sy = sin(yaw);\npos.xz = mat2(cy, -sy, sy, cy) * pos.xz;\n  }\n\n  // ====================================================\n  //  Preset 3: VOID — 虚空 (无粒子, 适合自定义背景)\n  // ====================================================\n  else if (uPreset < 3.5) {\npos = vec3((aUv.x - 0.5) * 0.01, (aUv.y - 0.5) * 0.01, -90.0);\nvAlpha = 0.0;\nvColor = vec3(0.0);\nmaxRippleAmp = 0.0;\n  }\n\n  // ====================================================\n  //  Preset 4: VINYL RECORD\n  //  A real record layout: circular album cover in the center, black vinyl\n  //  grooves outside, and a complete white particle rim.\n  // ====================================================\n  else if (uPreset < 4.5) {\nfloat bassDrive = smoothstep(0.08, 0.78, uBass + uBeat * 0.82);\nfloat highDrive = smoothstep(0.05, 0.46, uTreble);\nfloat hiResGuard = smoothstep(1.08, 1.55, uCoverRes);\nfloat edgeGuard = mix(1.0, 0.38, hiResGuard);\nfloat depthGuard = mix(1.0, 0.44, hiResGuard);\nfloat grooveGuard = mix(1.0, 0.48, hiResGuard);\nfloat beatGuard = mix(1.0, 0.36, hiResGuard);\n\nvec2 p = (aUv - 0.5) * 5.12;\nfloat spin = uVinylSpin;\nfloat cs = cos(spin), sn = sin(spin);\nvec2 rp = mat2(cs, -sn, sn, cs) * p;\nfloat d = length(p);\nfloat angle0 = atan(p.y, p.x);\nfloat recordR = 2.46;\nfloat coverR = 1.18;\nfloat recordAlpha = 1.0 - smoothstep(recordR - 0.02, recordR + 0.05, d);\nfloat coverMask = 1.0 - smoothstep(coverR - 0.012, coverR + 0.018, d);\nfloat border = exp(-pow((d - coverR) / 0.064, 2.0)) * edgeGuard;\nfloat outerRim = exp(-pow((d - (recordR - 0.050)) / 0.055, 2.0)) * edgeGuard;\nfloat vinylN = clamp((d - coverR) / max(0.001, recordR - coverR), 0.0, 1.0);\n\npos = vec3(rp * (1.0 + bassDrive * 0.012 * beatGuard + uBeat * 0.026 * beatGuard), 0.0);\nvAlpha = recordAlpha;\n\nif (coverMask > 0.02) {\n  vec2 coverUv = p / (coverR * 2.0) + 0.5;\n  newCol = sampleNewCoverColor(coverUv);\n  prevCol = samplePrevCoverColor(coverUv);\n  coverColor = mix(prevCol, newCol, clamp(uColorMixT, 0.0, 1.0));\n  if (hiResGuard > 0.001) {\n    vec2 sx = vec2(0.0026, 0.0);\n    vec2 sy = vec2(0.0, 0.0026);\n    vec3 softNew = (sampleNewCoverColor(coverUv + sx) + sampleNewCoverColor(coverUv - sx) + sampleNewCoverColor(coverUv + sy) + sampleNewCoverColor(coverUv - sy)) * 0.25;\n    vec3 softPrev = (samplePrevCoverColor(coverUv + sx) + samplePrevCoverColor(coverUv - sx) + samplePrevCoverColor(coverUv + sy) + samplePrevCoverColor(coverUv - sy)) * 0.25;\n    coverColor = mix(coverColor, mix(softPrev, softNew, clamp(uColorMixT, 0.0, 1.0)), hiResGuard * 0.42);\n  }\n  vColor = mix(defaultColor, coverColor, uHasCover);\n  float coverShade = 1.02 + 0.10 * (1.0 - smoothstep(0.0, coverR, d));\n  vColor *= coverShade;\n  vColor = mix(vColor, vec3(1.0), border * 0.54);\n  pos.z = 0.040 + border * 0.026 * depthGuard + uBeat * 0.018 * beatGuard;\n  maxRippleAmp = max(maxRippleAmp, border * 0.30 + bassDrive * 0.075 * beatGuard + uBeat * 0.075 * beatGuard);\n} else {\n  float groove = 0.5 + 0.5 * sin((d - coverR) * mix(98.0, 58.0, hiResGuard));\n  float fineGroove = 0.5 + 0.5 * sin((d - coverR) * mix(170.0, 92.0, hiResGuard) + aRand * 3.0);\n  float tick = smoothstep(0.82, 0.995, hash11(floor((angle0 + PI) * 38.0) + floor(d * 72.0) * 2.1));\n  vec3 vinyl = vec3(0.052, 0.054, 0.058) + vec3(0.052 * grooveGuard) * groove + vec3(0.026 * grooveGuard) * fineGroove;\n  vinyl = mix(vinyl, coverColor * 0.32, 0.18 * (1.0 - vinylN));\n  float whiteRing = max(border * 0.92, outerRim * 0.26);\n  vColor = mix(vinyl, vec3(0.92, 0.94, 0.94), whiteRing);\n  vColor = mix(vColor, vec3(1.0), tick * highDrive * (0.06 + border * 0.12) * grooveGuard);\n  pos.z = groove * 0.010 * grooveGuard + border * 0.024 * depthGuard + bassDrive * vinylN * 0.016 * K * beatGuard + tick * highDrive * 0.010 * grooveGuard;\n  maxRippleAmp = max(maxRippleAmp, border * 0.32 + outerRim * 0.12 + bassDrive * vinylN * 0.11 * beatGuard + tick * highDrive * 0.10 * grooveGuard + uBeat * vinylN * 0.08 * beatGuard);\n}\n  }\n\n  // ====================================================\n  //  Preset 5: WALLPAPER PULSE\n  //  Layered music-particle wallpaper: aurora ribbons, depth sparks,\n  //  and cover-colored audio flow.\n  // ====================================================\n  else if (uPreset < 8.5) {\nfloat bassGlow = smoothstep(0.07, 0.78, uBass) * 0.34 + uBeat * 0.014;\nfloat midGlow = smoothstep(0.07, 0.62, uMid) * 0.42;\nfloat highGlow = smoothstep(0.04, 0.46, uTreble) * 0.46;\nfloat lane = aUv.y;\nfloat transition = clamp(uBurstAmt, 0.0, 1.0);\n\nif (lane < 0.80) {\n  float laneWarp = snoise(vec3(aUv.x * 0.42, lane * 1.7, t * 0.026)) * 0.11 + (hash11(aRand * 73.1) - 0.5) * 0.045;\n  float warpedLane = clamp(lane + laneWarp, 0.0, 0.80);\n  float bandCoord = warpedLane / 0.80 * 5.65 + snoise(vec3(aUv.x * 0.82, lane * 2.25, t * 0.032)) * 0.62;\n  float band = floor(bandCoord);\n  float local = fract(bandCoord + hash11(band * 9.13 + aRand * 2.4) * 0.18);\n  float bandN = clamp((band + 0.5) / 5.65, 0.0, 1.0);\n  float seed = hash11(band * 19.17 + aRand * 31.0);\n  float flow = fract(aUv.x + t * (0.0034 + bandN * 0.0038 + seed * 0.0022) + seed * 0.53);\n  float arc = (flow - 0.5) * PI * (1.35 + bandN * 0.72 + seed * 0.24);\n  float armCurve = sin(arc + bandN * 2.2 + seed * 5.3);\n  float spiralRadius = 9.2 + bandN * 11.8 + seed * 6.0 + local * 2.9;\n  float x = cos(arc * 0.72 + bandN * 0.92 + seed * 1.3) * spiralRadius + (flow - 0.5) * (13.5 + bandN * 9.5);\n  float ribbonPhase = flow * PI * 2.0 * (0.55 + bandN * 0.24 + seed * 0.10) + t * (0.010 + bandN * 0.007) + seed * 5.7;\n  float broadWave = sin(ribbonPhase) * 0.92;\n  float fineWave = sin(ribbonPhase * (1.36 + seed * 0.62) - t * 0.044 + seed * 5.0) * 0.045;\n  float yBase = (bandN - 0.5) * 13.2 + armCurve * (2.3 + bandN * 1.6) + (seed - 0.5) * 1.85 + snoise(vec3(bandN * 2.0, flow * 0.62, seed)) * 0.92;\n  float ridgeCenter = 0.43 + (seed - 0.5) * 0.18;\n  float ridge = exp(-pow((local - ridgeCenter) / (0.25 + seed * 0.04), 2.0));\n  float softMask = smoothstep(0.010, 0.12, lane) * (1.0 - smoothstep(0.72, 0.81, lane));\n  float ribbonNoise = snoise(vec3(flow * 1.18 + seed, bandN * 2.0, t * 0.018)) * 0.74;\n  float zLayer = mix(-23.5, 15.5, bandN) + (seed - 0.5) * 6.0;\n\n  pos.x = x + ribbonNoise * 1.40 + sin(t * 0.012 + seed * 8.0) * 0.22;\n  pos.y = yBase + broadWave + fineWave + (local - 0.5) * (0.58 + ridge * 0.14);\n  pos.z = zLayer + broadWave * 1.35 + ribbonNoise * 1.85;\n\n  float pulseLine = 0.5 + 0.5 * sin(ribbonPhase * (1.7 + seed * 0.9) - t * 0.32 + seed * 6.0);\n  vec3 aurora = mix(vec3(0.52, 0.86, 1.0), vec3(0.70, 0.58, 1.0), bandN);\n  aurora = mix(aurora, vec3(0.96, 0.98, 0.92), bassGlow * 0.05);\n  vAlpha = (0.18 + ridge * 0.78 + pulseLine * highGlow * 0.035 + bassGlow * 0.025) * softMask * (0.96 + transition * 0.02);\n  vColor = mix(coverColor, aurora, 0.62 + ridge * 0.22) * (0.76 + ridge * 0.86 + pulseLine * highGlow * 0.05 + bassGlow * 0.04);\n  maxRippleAmp = max(maxRippleAmp, ridge * (0.12 + midGlow * 0.05) + pulseLine * highGlow * 0.045 + bassGlow * 0.030);\n} else {\n  float q = (lane - 0.80) / 0.20;\n  float seed = hash11(aRand * 917.0 + floor(q * 130.0));\n  float depth = mix(-32.0, 18.0, seed);\n  float drift = fract(aUv.x + t * (0.0014 + seed * 0.0048) + seed * 0.63);\n  float cluster = snoise(vec3(seed * 2.0, q * 3.2, t * 0.007));\n  float x = (drift - 0.5) * (45.0 + seed * 22.0) + cluster * 3.4;\n  float y = (hash11(aRand * 331.0 + seed * 5.0) - 0.5) * 22.0 + sin(t * (0.018 + seed * 0.028) + seed * 7.0) * 0.86;\n  float z = depth + sin(t * (0.020 + seed * 0.032) + aRand * 8.0) * 1.05;\n  float twinkle = pow(0.5 + 0.5 * sin(t * (0.24 + seed * 0.42) + aRand * 17.0), 5.0);\n  float dust = smoothstep(0.22, 0.98, hash11(aRand * 661.0 + floor(q * 160.0)));\n\n  pos = vec3(x, y, z);\n  vAlpha = dust * (0.16 + twinkle * 0.46 + highGlow * 0.025 + bassGlow * 0.018) * (1.0 - q * 0.06);\n  vColor = mix(coverColor, vec3(0.92, 0.97, 1.0), 0.62 + twinkle * 0.14) * (0.72 + twinkle * 0.62 + bassGlow * 0.025);\n  maxRippleAmp = max(maxRippleAmp, twinkle * highGlow * 0.055 + dust * bassGlow * 0.030);\n}\n\nif (transition > 0.001) {\n  float bloom = smoothstep(0.0, 1.0, transition);\n  vec2 burstVec = pos.xy + vec2(hash11(aRand * 31.0) - 0.5, hash11(aRand * 47.0) - 0.5) * 0.75;\n  vec2 burstDir = burstVec / max(length(burstVec), 0.001);\n  pos.xy += burstDir * bloom * 0.026;\n  pos.xy += vec2(snoise(vec3(aRand, t * 0.014, 1.0)), snoise(vec3(aRand, t * 0.014, 5.0))) * bloom * 0.06;\n  pos.xy *= 1.0 + bloom * 0.014;\n  pos.z += (hash11(aRand * 123.0) - 0.5) * bloom * 0.18;\n  vAlpha *= 0.86 + bloom * 0.22;\n  maxRippleAmp = max(maxRippleAmp, bloom * 0.10);\n}\n  }\n\n  // ====================================================\n  //  Preset 9: ECLIPSE HALO — obsidian orbital reliquary\n  // ====================================================\n  else if (uPreset < 9.5) {\nfloat ringIndex = floor(aUv.y * 8.0);\nfloat ringLocal = fract(aUv.y * 8.0);\nfloat ringN = (ringIndex + 0.5) / 8.0;\nfloat ringSeed = hash11(ringIndex * 19.73 + 2.1);\nfloat theta = aUv.x * 2.0 * PI + ringIndex * 0.47 + t * (0.035 + ringN * 0.026);\nfloat eclipseDrive = smoothstep(0.06, 0.76, uBass) * 0.17 + uBeat * 0.08;\nfloat ridge = exp(-pow((ringLocal - 0.5) / (0.17 + ringSeed * 0.045), 2.0));\nfloat radius = 0.92 + ringN * 3.18 + (ringLocal - 0.5) * 0.24 + eclipseDrive * (0.18 + ringN * 0.34);\nfloat eccentric = 0.49 + ringN * 0.20;\nfloat xh = cos(theta) * radius * (1.18 + ringN * 0.10);\nfloat yh = sin(theta) * radius * eccentric;\nfloat zh = (ringN - 0.5) * 1.34 + sin(theta * 2.0 + ringSeed * 6.0) * (0.10 + ringN * 0.09);\nfloat tilt = -0.34 + ringN * 0.72;\nfloat ct = cos(tilt), st = sin(tilt);\npos = vec3(xh, yh * ct - zh * st, yh * st + zh * ct);\n\nvec3 coldRim = vec3(0.48, 0.82, 1.0);\nvec3 antiqueGold = vec3(0.93, 0.72, 0.38);\nvec3 haloColor = mix(coldRim, antiqueGold, smoothstep(0.18, 0.84, ringN + sin(theta) * 0.08));\nhaloColor = mix(haloColor, vec3(0.98, 0.96, 0.88), ridge * (0.28 + uTreble * 0.18));\nvColor = mix(coverColor * 0.72, haloColor, 0.62 + ridge * 0.20);\nfloat corona = pow(0.5 + 0.5 * sin(theta * (13.0 + ringIndex) - t * 0.52 + ringSeed * 9.0), 8.0);\nvAlpha = (0.18 + ridge * 0.74 + corona * (0.08 + uTreble * 0.18)) * smoothstep(0.02, 0.14, aUv.y) * (1.0 - smoothstep(0.93, 1.0, aUv.y));\nmaxRippleAmp = max(maxRippleAmp, ridge * (0.12 + eclipseDrive * 0.20) + corona * uTreble * 0.13);\n  }\n\n  // ====================================================\n  //  Preset 10: NEON DRIZZLE — refracted city rain\n  // ====================================================\n  else if (uPreset < 10.5) {\nfloat column = floor(aUv.x * 52.0);\nfloat columnN = (column + 0.5) / 52.0;\nfloat columnLocal = fract(aUv.x * 52.0);\nfloat rainSeed = hash11(column * 41.17 + floor(columnLocal * 5.0) * 7.9);\nfloat rainSpeed = 0.026 + rainSeed * 0.052 + smoothstep(0.08, 0.76, uBass) * 0.014;\nfloat fall = fract(1.0 - aUv.y + t * rainSpeed + rainSeed * 0.87);\nfloat xRain = (columnN - 0.5) * 11.8 + (columnLocal - 0.5) * 0.11;\nfloat yRain = (0.5 - fall) * 8.8;\nfloat cityDepth = mix(-3.8, 2.6, hash11(column * 11.3 + 0.7));\nfloat wind = sin(t * 0.17 + column * 0.63 + fall * 3.4) * (0.08 + rainSeed * 0.12);\nfloat perspective = 0.76 + smoothstep(-3.8, 2.6, cityDepth) * 0.34;\npos = vec3((xRain + wind) * perspective, yRain, cityDepth + sin(fall * PI * 2.0 + rainSeed * 7.0) * 0.05);\n\nfloat dash = pow(0.5 + 0.5 * sin(fall * (52.0 + rainSeed * 38.0) - t * 0.32), 10.0);\nfloat dropHead = pow(0.5 + 0.5 * sin(fall * 17.0 + rainSeed * 12.0), 18.0);\nvec3 neonA = vec3(0.20, 0.88, 1.0);\nvec3 neonB = vec3(1.0, 0.26, 0.63);\nvec3 neonC = vec3(1.0, 0.72, 0.30);\nvec3 rainColor = mix(neonA, neonB, smoothstep(0.18, 0.78, rainSeed));\nrainColor = mix(rainColor, neonC, smoothstep(0.84, 0.99, rainSeed));\nvColor = mix(coverColor * 0.82, rainColor, 0.58 + dash * 0.18);\nvAlpha = 0.09 + dash * 0.40 + dropHead * (0.22 + uTreble * 0.30);\nvAlpha *= 0.58 + perspective * 0.42;\npos.x += dropHead * sin(t * 0.8 + rainSeed * 8.0) * uTreble * 0.055;\nmaxRippleAmp = max(maxRippleAmp, dash * uMid * 0.10 + dropHead * (0.10 + uTreble * 0.22));\n  }\n\n  // ====================================================\n  //  Preset 11: PRISM FLOCK — folded spectral migration\n  // ====================================================\n  else if (uPreset < 11.5) {\nfloat flockIndex = floor(aUv.y * 12.0);\nfloat wingY = fract(aUv.y * 12.0) * 2.0 - 1.0;\nfloat wingX = aUv.x * 2.0 - 1.0;\nfloat flockSeed = hash11(flockIndex * 23.73 + 4.0);\nfloat gx = mod(flockIndex, 4.0) - 1.5;\nfloat gy = floor(flockIndex / 4.0) - 1.0;\nfloat migrate = t * (0.018 + flockSeed * 0.018);\nvec2 flockCenter = vec2(gx * 2.42 + sin(migrate + flockSeed * 8.0) * 0.48,\n                        gy * 2.10 + cos(migrate * 0.83 + flockSeed * 9.0) * 0.36);\nfloat ax = abs(wingX);\nfloat wingMask = 1.0 - smoothstep(0.72, 1.18, abs(wingY) + ax * 0.38);\nfloat bodyMask = exp(-pow(wingX / 0.075, 2.0)) * (1.0 - smoothstep(0.62, 1.0, abs(wingY)));\nfloat flap = sin(t * (0.72 + flockSeed * 0.35) + flockIndex * 1.7) * (0.34 + uMid * 0.42 + uBeat * 0.16);\nfloat lx = sign(wingX) * (0.12 + pow(ax, 0.76) * 0.88);\nfloat ly = wingY * (0.48 + (1.0 - ax) * 0.22);\nfloat lz = ax * (0.42 + flap) + (1.0 - abs(wingY)) * 0.08;\nfloat heading = -0.20 + (flockSeed - 0.5) * 0.70;\nfloat ch = cos(heading), sh = sin(heading);\nvec2 folded = mat2(ch, -sh, sh, ch) * vec2(lx, ly);\npos = vec3(flockCenter + folded, (flockSeed - 0.5) * 3.4 + lz);\n\nvec3 prismLeft = vec3(0.42, 0.94, 0.82);\nvec3 prismRight = vec3(0.96, 0.62, 0.92);\nvec3 prism = mix(prismLeft, prismRight, smoothstep(-0.8, 0.8, wingX));\nprism = mix(prism, vec3(1.0, 0.91, 0.64), smoothstep(0.72, 1.0, ax));\nvColor = mix(coverColor * 0.78, prism, 0.60 + wingMask * 0.18);\nvAlpha = wingMask * (0.22 + (1.0 - ax) * 0.42 + uTreble * 0.16) + bodyMask * 0.68;\nmaxRippleAmp = max(maxRippleAmp, wingMask * (0.07 + abs(flap) * 0.12) + bodyMask * uBass * 0.12);\n  }\n\n  // ====================================================\n  //  Preset 12: ABYSSAL BLOOM — bioluminescent tide crown\n  // ====================================================\n  else {\nfloat bloomR = pow(aUv.y, 0.72);\nfloat bloomTheta = aUv.x * 2.0 * PI + bloomR * 0.72 + t * 0.018;\nfloat petalWave = 0.5 + 0.5 * cos(bloomTheta * 9.0 - bloomR * 3.8);\nfloat bloomDrive = smoothstep(0.06, 0.74, uBass) * 0.26 + uBeat * 0.10;\nfloat radiusBloom = bloomR * (3.30 + bloomDrive) * (0.78 + petalWave * 0.34);\nfloat petalFold = sin(bloomTheta * 9.0 - bloomR * 5.4 + t * 0.13);\nfloat bowl = (1.0 - bloomR) * 1.12 - bloomR * bloomR * 0.52;\npos.x = cos(bloomTheta) * radiusBloom;\npos.y = sin(bloomTheta) * radiusBloom * 0.82;\npos.z = bowl + petalFold * (0.13 + bloomR * 0.47) + sin(bloomTheta * 3.0 + t * 0.07) * 0.08;\nfloat bloomTilt = -0.30;\nfloat cb = cos(bloomTilt), sb = sin(bloomTilt);\npos.yz = mat2(cb, -sb, sb, cb) * pos.yz;\n\nvec3 abyss = vec3(0.12, 0.58, 0.56);\nvec3 violet = vec3(0.38, 0.32, 0.95);\nvec3 pearl = vec3(0.82, 1.0, 0.94);\nvec3 bloomColor = mix(abyss, violet, smoothstep(0.18, 0.88, bloomR + petalWave * 0.10));\nfloat luminousEdge = smoothstep(0.64, 0.98, bloomR) * (0.55 + petalWave * 0.45);\nbloomColor = mix(bloomColor, pearl, luminousEdge * (0.32 + uTreble * 0.22));\nvColor = mix(coverColor * 0.72, bloomColor, 0.68);\nfloat filament = pow(0.5 + 0.5 * sin(bloomTheta * 18.0 + bloomR * 19.0 - t * 0.26), 7.0);\nvAlpha = (0.16 + petalWave * 0.31 + filament * 0.26 + luminousEdge * 0.30) * smoothstep(0.01, 0.10, bloomR);\nmaxRippleAmp = max(maxRippleAmp, petalWave * bloomDrive * 0.18 + filament * uTreble * 0.17 + luminousEdge * uMid * 0.09);\n  }\n\n  // ====================================================\n  //  鼠标交互 (仅 SILK)\n  // ====================================================\n  if (uMouseActive > 0.5 && uPreset < 0.5) {\nfloat mdx = pos.x - uMouseXY.x;\nfloat mdy = pos.y - uMouseXY.y;\nfloat md = sqrt(mdx*mdx + mdy*mdy);\nif (md < 1.0) {\n  float push = (1.0 - md) * (1.0 - md);\n  pos.z += push * 0.55;\n}\n  }\n\n  // ====================================================\n  //  v8 手势遮挡 — uHandActive 是 0..1 平滑过渡, 大半径推开\n  // ====================================================\n  if (uHandActive > 0.01) {\nfloat hdx = pos.x - uHandXY.x;\nfloat hdy = pos.y - uHandXY.y;\nfloat hd = sqrt(hdx*hdx + hdy*hdy);\nfloat rad = 1.55;\nif (hd < rad) {\n  float push = (rad - hd) / rad;\n  push = push * push * uHandActive;\n  pos.z += push * 1.10;\n  vec2 outDir = vec2(hdx, hdy) / max(0.001, hd);\n  pos.xy += outDir * push * 0.28;\n}\n  }\n  if (uGestureGrip > 0.001) {\nfloat grip = clamp(uGestureGrip, 0.0, 1.0);\nfloat gripWave = 0.5 + 0.5 * sin(uTime * 2.2 + aRand * 6.2831);\npos.xy *= mix(1.0, 0.66 + gripWave * 0.035, grip);\npos.z += grip * (0.18 + uBass * 0.22 + gripWave * 0.10);\n  }\n\n  // ====================================================\n  //  通用: 离散感 / 扭曲\n  // ====================================================\n  if (uScatter > 0.001) {\nvec2 jdir = vec2(cos(aRand * 6.2831), sin(aRand * 6.2831));\npos.xy += jdir * uScatter * (0.05 + uTreble * 0.10);\n  }\n  if (uTwist > 0.001 && uPreset < 0.5) {\nfloat ta = uTwist * pos.z * 0.6;\nfloat cs = cos(ta), sn = sin(ta);\npos.xy = mat2(cs, -sn, sn, cs) * pos.xy;\n  }\n\n  // 颜色\n  float vinylHiResGuard = smoothstep(1.08, 1.55, uCoverRes) * step(3.5, uPreset) * (1.0 - step(4.5, uPreset));\n  float edgeBoost = uEdgeEnabled * edgeVal * mix(1.0, 0.42, vinylHiResGuard);\n  vSourceLum = dot(max(vColor, vec3(0.0)), vec3(0.299, 0.587, 0.114));\n  float blackParticleGuard = 1.0 - smoothstep(0.025, 0.115, vSourceLum);\n  vEdgeBoost = edgeBoost * (uPreset > 3.5 ? 0.22 : 1.0) * (1.0 - blackParticleGuard);\n  vColor = pow(max(vColor, vec3(0.0)), vec3(1.0 / max(0.35, uColorBoost)));\n  float edgeColorMix = edgeBoost * (uPreset > 3.5 ? 0.20 : 0.50) * (1.0 - blackParticleGuard);\n  vColor = mix(vColor, vColor + vec3(0.20), edgeColorMix);\n  float tintLum = max(max(vColor.r, vColor.g), vColor.b);\n  vec3 tintedColor = uTintColor * max(0.24, tintLum * 1.12);\n  vColor = mix(vColor, tintedColor, clamp(uTintStrength, 0.0, 1.0) * (1.0 - blackParticleGuard));\n\n  vBright = 0.82 + maxRippleAmp * 0.55 + uBass * 0.10 + edgeBoost * 0.30 + uEnergy * 0.05 + uBurstAmt * 0.40;\n  if (uPreset > 4.5) {\nvBright = 0.94 + maxRippleAmp * 0.34 + uBass * 0.020 + uEnergy * 0.026 + uBurstAmt * 0.025;\nif (uPreset > 8.5) vBright = 0.86 + maxRippleAmp * 0.52 + uEnergy * 0.045 + uBeat * 0.055;\n  } else if (uPreset > 3.5) {\nvBright = 0.94 + maxRippleAmp * 0.64 + uBass * 0.08 + edgeBoost * 0.12 + uEnergy * 0.05 + uBeat * 0.16 + uBurstAmt * 0.16;\n  }\n  vRipple = clamp(maxRippleAmp * 1.5, 0.0, 1.0);\n\n  if (uHasDepth > 0.5 && uPreset < 0.5) {\nfloat bgMul = mix(1.0, 0.55, uBgFade * (1.0 - fgMask));\nvBright *= bgMul;\n  }\n  vBright += uGestureGrip * 0.22;\n  float loadingMistSize = 1.0;\n\n  // 加载形态: 雾状微尘流，避免廉价旋转圆环\n  if (uLoading > 0.001) {\nfloat mistSeed = hash11(aRand * 931.7);\nfloat mistLayer = floor(mistSeed * 4.0);\nfloat layerN = (mistLayer + 0.5) / 4.0;\nfloat mistAngle = aRand * 6.2831 + uTime * (0.16 + mistSeed * 0.18) + snoise(vec3(aRand * 2.1, uTime * 0.24, 2.0)) * 1.85;\nfloat mistR = mix(1.35, 3.15, sqrt(hash11(aRand * 127.3))) * (1.0 + sin(uTime * 0.42 + aRand * 7.0) * 0.13);\nvec2 mistCurl = vec2(\n  snoise(vec3(aRand * 4.1, uTime * 0.32, 3.0)),\n  snoise(vec3(aRand * 4.7, uTime * 0.30, 8.0))\n);\nfloat mistBreath = 0.5 + 0.5 * sin(uTime * (0.82 + mistSeed * 0.55) + aRand * 17.0);\nfloat mistRibbon = sin(mistAngle * (1.35 + layerN * 0.55) + uTime * 0.34 + mistSeed * 4.0);\nfloat glowPick = smoothstep(0.88, 0.997, hash11(aRand * 1501.0 + mistLayer * 17.0));\nfloat dustPick = 0.34 + glowPick * 0.66;\nvec3 mistPos = vec3(\n  cos(mistAngle) * mistR * (1.24 + mistCurl.x * 0.16) + mistCurl.x * 0.72,\n  sin(mistAngle * 0.82 + mistRibbon * 0.25) * mistR * (0.56 + layerN * 0.10) + mistCurl.y * 0.62,\n  (layerN - 0.5) * 4.85 + mistCurl.x * 0.56 + mistBreath * 0.36 + mistRibbon * 0.24\n);\nvec3 mistCol = mix(vec3(0.62, 0.86, 0.84), vec3(0.36, 0.46, 0.78), mistSeed);\nmistCol = mix(mistCol, vec3(0.94, 1.0, 0.97), glowPick * (0.45 + mistBreath * 0.35));\nvColor = mix(vColor, mistCol, uLoading * 0.78);\nvBright = mix(vBright, 0.20 + mistBreath * 0.18 + abs(mistCurl.x) * 0.06 + glowPick * (0.72 + abs(mistRibbon) * 0.24), uLoading);\nvAlpha = mix(vAlpha, 0.08 + mistBreath * 0.11 + dustPick * 0.11 + glowPick * 0.30, uLoading);\npos = mix(pos, mistPos, uLoading);\nloadingMistSize = 1.26 + mistBreath * 0.24 + abs(mistRibbon) * 0.14 + glowPick * 0.78;\n  }\n\n  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);\n  float depthSize = 36.0 / max(0.5, -mvPos.z);\n  float audioBoost = 1.0 + maxRippleAmp * 0.7 + edgeBoost * 0.55 + uBeat * 0.30 + uBurstAmt * 0.5;\n  float sz = clamp(depthSize * audioBoost, 1.05, 4.95);\n  if (uPreset > 4.5) {\nfloat flowDrive = uBass * 0.070 + uMid * 0.046 + uTreble * 0.060 + uBurstAmt * 0.090 + uBeat * 0.055;\nsz = clamp(depthSize * (1.05 + flowDrive), 1.00, 5.45);\nif (uPreset > 8.5) {\n  float authoredDrive = uBass * 0.10 + uMid * 0.08 + uTreble * 0.12 + uBeat * 0.10;\n  sz = clamp(depthSize * (0.98 + authoredDrive), 1.00, 4.85);\n}\n  } else if (uPreset > 3.5) {\nfloat ringDrive = uBass * 0.30 + uMid * 0.18 + uTreble * 0.22 + uBeat * 0.30;\nsz = clamp(depthSize * (0.90 + ringDrive * 0.62), 1.05, 3.90);\n  }\n  // 加载态下粒子稍大\n  sz = mix(sz, sz * loadingMistSize, uLoading);\n  gl_PointSize = sz * uPixel * uPointScale;\n  gl_Position = projectionMatrix * mvPos;\n}\n";
export const coverFragmentShader="\nprecision highp float;\nuniform sampler2D uDotTex;\nuniform float uAlpha, uPreset, uParticleDim, uBackdropAdapt;\nvarying vec3 vColor;\nvarying float vBright, vRipple, vEdgeBoost, vAlpha, vSourceLum;\n\nvoid main(){\n  vec4 tex = texture2D(uDotTex, gl_PointCoord);\n  if (tex.a < 0.02) discard;\n  vec3 col = vColor * vBright;\n  col = mix(col, col * 1.3 + vec3(0.05), vEdgeBoost * 0.35);\n  col = mix(col, col * 1.2, vRipple * 0.4);\n  float keepBlack = 1.0 - smoothstep(0.025, 0.115, vSourceLum);\n  float nonBlack = 1.0 - keepBlack;\n  float dotDist = length(gl_PointCoord - vec2(0.5)) * 2.0;\n  float readableRim = smoothstep(0.44, 0.94, dotDist) * (1.0 - smoothstep(0.94, 1.08, dotDist)) * tex.a;\n  float outLum = dot(col, vec3(0.299, 0.587, 0.114));\n  float lightParticle = smoothstep(0.50, 0.82, outLum) * nonBlack;\n  float darkParticle = (1.0 - smoothstep(0.20, 0.50, outLum)) * nonBlack;\n  float backdropAdapt = clamp(uBackdropAdapt, 0.0, 1.0);\n  if (backdropAdapt > 0.001) {\n    col = mix(col, vec3(0.0), readableRim * lightParticle * (0.38 + backdropAdapt * 0.30));\n    col = mix(col, vec3(1.0), readableRim * darkParticle * (0.20 + backdropAdapt * 0.12));\n  }\n  col = clamp(col, vec3(0.0), vec3(1.6));\n  gl_FragColor = vec4(col, tex.a * uAlpha * uParticleDim * vAlpha);\n}\n";
export const coverBloomVertexShader="\nprecision highp float;\nuniform float uTime, uBass, uMid, uTreble, uBeat, uEnergy, uBurstAmt;\nuniform float uPreset, uIntensity, uDepth, uPointScale, uSpeed, uTwist;\nuniform float uVinylSpin;\nuniform float uColorBoost, uScatter, uCoverRes, uBgFade;\nuniform float uHasCover, uHasDepth, uEdgeEnabled, uAiBoost;\nuniform float uMouseActive, uPixel, uColorMixT, uLoading, uBloomSize;\nuniform sampler2D uCoverTex, uPrevCoverTex, uEdgeTex, uRippleTex;\nuniform int uRippleCount;\nuniform vec2 uMouseXY, uHandXY;\nuniform float uHandActive, uGestureGrip;\nuniform vec3 uTintColor;\nuniform float uTintStrength;\nattribute vec2 aUv;\nattribute float aRand;\nvarying vec3 vColor;\nvarying float vBright, vRipple, vEdgeBoost, vAlpha, vSourceLum;\n\n#define PI 3.14159265359\n\nvec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}\nvec4 mod289v(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}\nvec4 perm(vec4 x){return mod289v(((x*34.0)+1.0)*x);}\nfloat snoise(vec3 v){\n  const vec2 C=vec2(1.0/6.0,1.0/3.0);\n  const vec4 D=vec4(0.0,0.5,1.0,2.0);\n  vec3 i=floor(v+dot(v,C.yyy));\n  vec3 x0=v-i+dot(i,C.xxx);\n  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g;\n  vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);\n  vec3 x1=x0-i1+C.xxx;\n  vec3 x2=x0-i2+C.yyy;\n  vec3 x3=x0-D.yyy;\n  i=mod289(i);\n  vec4 p=perm(perm(perm(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));\n  float n_=0.142857142857;\n  vec3 ns=n_*D.wyz-D.xzx;\n  vec4 j=p-49.0*floor(p*ns.z*ns.z);\n  vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);\n  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy;\n  vec4 h=1.0-abs(x)-abs(y);\n  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);\n  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0;\n  vec4 sh=-step(h,vec4(0.0));\n  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;\n  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);\n  vec4 norm=inversesqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));\n  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;\n  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);\n  m=m*m;\n  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));\n}\n\nfloat hash11(float p) {\n  return fract(sin(p * 127.1) * 43758.5453123);\n}\n\nvec2 safeCoverUv(vec2 uv) {\n  return clamp(uv, vec2(0.0012), vec2(0.9988));\n}\n\nvec3 sampleNewCoverColor(vec2 uv) {\n  return texture2D(uCoverTex, safeCoverUv(uv)).rgb;\n}\n\nvec3 samplePrevCoverColor(vec2 uv) {\n  return texture2D(uPrevCoverTex, safeCoverUv(uv)).rgb;\n}\n\nvec4 sampleEdgeColor(vec2 uv) {\n  return texture2D(uEdgeTex, safeCoverUv(uv));\n}\n\nfloat rippleSumAt(vec2 p, out float maxAmp) {\n  float sum = 0.0; maxAmp = 0.0;\n  for (int ri = 0; ri < 12; ri++) {\nif (ri >= uRippleCount) break;\nfloat vCoord = (float(ri) + 0.5) / 12.0;\nvec4 rd = texture2D(uRippleTex, vec2(0.5, vCoord));\nfloat age = rd.z; float str = rd.w;\nif (str < 0.005 || age < 0.0 || age > 2.0) continue;\nfloat dx = p.x - rd.x, dy = p.y - rd.y;\nfloat dist = sqrt(dx*dx + dy*dy);\nfloat lifeN = age / 2.0;\nfloat fadeIn  = smoothstep(0.0, 0.06, age);\nfloat fadeOut = 1.0 - smoothstep(0.7, 1.0, lifeN);\nfloat env = fadeIn * fadeOut;\n// v7.1: 把幅度放大 — 中心凸起更高更宽\nfloat bulgeW = 0.55 + age * 0.80;\nfloat bulge  = exp(-dist*dist / (2.0 * bulgeW * bulgeW)) * (1.0 - smoothstep(0.0, 0.55, lifeN));\nfloat waveR  = age * 2.10;\nfloat ringW  = 0.40 + age * 0.22;\nfloat ring   = exp(-pow((dist - waveR) / ringW, 2.0));\n// v7.1: 提升整体幅度 ×2\nfloat local  = (bulge * 2.4 + ring * 1.30) * env * str;\nsum += local;\nmaxAmp = max(maxAmp, abs(local));\n  }\n  return sum;\n}\n\nvoid main(){\n  float t = uTime * uSpeed;\n  vec3 pos;\n  vec2 sampleUv = safeCoverUv(aUv);\n  // 切歌颜色渐变: 在新旧封面间 mix\n  vec3 newCol = sampleNewCoverColor(sampleUv);\n  vec3 prevCol = samplePrevCoverColor(sampleUv);\n  vec3 coverColor = mix(prevCol, newCol, clamp(uColorMixT, 0.0, 1.0));\n  vec4 edge = sampleEdgeColor(sampleUv);\n  float depthVal = edge.r;\n  float edgeVal  = edge.g;\n  float fgMask   = edge.b;\n  float lumVal   = edge.a;\n  float maxRippleAmp = 0.0;\n  float rippleZ = 0.0;\n\n  vec3 defaultColor = mix(\nvec3(0.36, 0.28, 0.72),\nmix(vec3(0.85, 0.55, 0.95), vec3(0.45, 0.78, 0.95), aUv.x),\naUv.y\n  );\n  vColor = mix(defaultColor, coverColor, uHasCover);\n  vAlpha = 1.0;\n\n  // 律动强度的真实倍数 (放大 intensity 滑块的影响)\n  float K = uIntensity * 1.6;   // 滑块 1.0 → K=1.6, 滑块 1.6 → K=2.56\n\n  // ====================================================\n  //  Preset 0: SILK — 丝绸 (xy 平面, z 涟漪)\n  //  v7.1: 全部位移 ×2.5\n  // ====================================================\n  if (uPreset < 0.5) {\npos = position;\nrippleZ = rippleSumAt(pos.xy, maxRippleAmp);\n\nfloat midN = snoise(vec3(pos.x*1.4, pos.y*1.4, t*0.55)) * 0.6\n           + snoise(vec3(pos.x*2.8+5.0, pos.y*2.8-3.0, t*0.85)) * 0.4;\nfloat midMask = 0.55 + 0.45 * snoise(vec3(pos.x*0.4, pos.y*0.4, t*0.18));\nfloat midDisp = midN * uMid * 0.55 * midMask * K;       // 0.20 → 0.55\n\nfloat trebleJ = snoise(vec3(pos.x*6.5, pos.y*6.5, t*3.5 + aRand*4.0)) * uTreble * 0.18 * K;  // 0.06→0.18\nfloat bassBreath = snoise(vec3(pos.x*0.35, pos.y*0.35, t*0.4)) * uBass * 0.42 * K;          // 0.14→0.42\n\n// AI 深度: 显著强化 (0.85 → 1.4)\nfloat depthZ = (depthVal - 0.5) * uAiBoost * uDepth * 1.40 * uHasDepth;\n\npos.z = rippleZ * 1.30 + midDisp + trebleJ + bassBreath + depthZ;\n  }\n\n  // ====================================================\n  //  Preset 1: TUNNEL — 隧道 + 自旋\n  // ====================================================\n  else if (uPreset < 1.5) {\n// v7.1: 整体自旋 — 整管缓慢绕 Z 轴\nfloat spin = t * 0.12;\nfloat angle = aUv.x * 2.0 * PI + spin;\nfloat flow = aUv.y - t * 0.08 * (1.0 + uBass * 0.55);\nflow = fract(flow);\nfloat zPos = (flow - 0.5) * 9.0;\nfloat baseR = 2.0 - uBass * 0.28 * K;                  // bass 收缩更明显\nfloat ripG  = sin(angle * 5.0 + zPos * 1.4 + t * 2.2) * 0.10 * (uMid + uTreble) * K;   // 0.04→0.10\nfloat r = baseR + ripG;\npos.x = cos(angle) * r;\npos.y = sin(angle) * r;\npos.z = zPos;\n\nsampleUv = vec2(aUv.x, flow);\nsampleUv = safeCoverUv(sampleUv);\nnewCol = sampleNewCoverColor(sampleUv);\nprevCol = samplePrevCoverColor(sampleUv);\ncoverColor = mix(prevCol, newCol, clamp(uColorMixT, 0.0, 1.0));\nvColor = mix(defaultColor, coverColor, uHasCover);\n\nfloat depthFade = smoothstep(-4.5, 4.5, zPos);\nvColor *= 0.4 + depthFade * 0.7;\n  }\n\n  // ====================================================\n  //  Preset 2: ORBIT — 星球 (保留自转)\n  //  v7.1: 律动幅度加大\n  // ====================================================\n  else if (uPreset < 2.5) {\nfloat theta = aUv.x * 2.0 * PI;\nfloat phi   = (aUv.y - 0.5) * PI;\nfloat baseR = 2.2;\nfloat trebFlare = snoise(vec3(theta * 1.5, phi * 1.5, t * 0.7)) * uTreble * 0.85 * K;   // 0.40→0.85\nfloat bassExpand = uBass * 0.35 * K;                                                      // 0.18→0.35\nfloat r = baseR * (1.0 + bassExpand) + trebFlare;\n\npos.x = r * cos(phi) * cos(theta);\npos.y = r * sin(phi);\npos.z = r * cos(phi) * sin(theta);\n\nfloat yaw = t * 0.18;\nfloat cy = cos(yaw), sy = sin(yaw);\npos.xz = mat2(cy, -sy, sy, cy) * pos.xz;\n  }\n\n  // ====================================================\n  //  Preset 3: VOID — 虚空 (无粒子, 适合自定义背景)\n  // ====================================================\n  else if (uPreset < 3.5) {\npos = vec3((aUv.x - 0.5) * 0.01, (aUv.y - 0.5) * 0.01, -90.0);\nvAlpha = 0.0;\nvColor = vec3(0.0);\nmaxRippleAmp = 0.0;\n  }\n\n  // ====================================================\n  //  Preset 4: VINYL RECORD\n  //  A real record layout: circular album cover in the center, black vinyl\n  //  grooves outside, and a complete white particle rim.\n  // ====================================================\n  else if (uPreset < 4.5) {\nfloat bassDrive = smoothstep(0.08, 0.78, uBass + uBeat * 0.82);\nfloat highDrive = smoothstep(0.05, 0.46, uTreble);\nfloat hiResGuard = smoothstep(1.08, 1.55, uCoverRes);\nfloat edgeGuard = mix(1.0, 0.38, hiResGuard);\nfloat depthGuard = mix(1.0, 0.44, hiResGuard);\nfloat grooveGuard = mix(1.0, 0.48, hiResGuard);\nfloat beatGuard = mix(1.0, 0.36, hiResGuard);\n\nvec2 p = (aUv - 0.5) * 5.12;\nfloat spin = uVinylSpin;\nfloat cs = cos(spin), sn = sin(spin);\nvec2 rp = mat2(cs, -sn, sn, cs) * p;\nfloat d = length(p);\nfloat angle0 = atan(p.y, p.x);\nfloat recordR = 2.46;\nfloat coverR = 1.18;\nfloat recordAlpha = 1.0 - smoothstep(recordR - 0.02, recordR + 0.05, d);\nfloat coverMask = 1.0 - smoothstep(coverR - 0.012, coverR + 0.018, d);\nfloat border = exp(-pow((d - coverR) / 0.064, 2.0)) * edgeGuard;\nfloat outerRim = exp(-pow((d - (recordR - 0.050)) / 0.055, 2.0)) * edgeGuard;\nfloat vinylN = clamp((d - coverR) / max(0.001, recordR - coverR), 0.0, 1.0);\n\npos = vec3(rp * (1.0 + bassDrive * 0.012 * beatGuard + uBeat * 0.026 * beatGuard), 0.0);\nvAlpha = recordAlpha;\n\nif (coverMask > 0.02) {\n  vec2 coverUv = p / (coverR * 2.0) + 0.5;\n  newCol = sampleNewCoverColor(coverUv);\n  prevCol = samplePrevCoverColor(coverUv);\n  coverColor = mix(prevCol, newCol, clamp(uColorMixT, 0.0, 1.0));\n  if (hiResGuard > 0.001) {\n    vec2 sx = vec2(0.0026, 0.0);\n    vec2 sy = vec2(0.0, 0.0026);\n    vec3 softNew = (sampleNewCoverColor(coverUv + sx) + sampleNewCoverColor(coverUv - sx) + sampleNewCoverColor(coverUv + sy) + sampleNewCoverColor(coverUv - sy)) * 0.25;\n    vec3 softPrev = (samplePrevCoverColor(coverUv + sx) + samplePrevCoverColor(coverUv - sx) + samplePrevCoverColor(coverUv + sy) + samplePrevCoverColor(coverUv - sy)) * 0.25;\n    coverColor = mix(coverColor, mix(softPrev, softNew, clamp(uColorMixT, 0.0, 1.0)), hiResGuard * 0.42);\n  }\n  vColor = mix(defaultColor, coverColor, uHasCover);\n  float coverShade = 1.02 + 0.10 * (1.0 - smoothstep(0.0, coverR, d));\n  vColor *= coverShade;\n  vColor = mix(vColor, vec3(1.0), border * 0.54);\n  pos.z = 0.040 + border * 0.026 * depthGuard + uBeat * 0.018 * beatGuard;\n  maxRippleAmp = max(maxRippleAmp, border * 0.30 + bassDrive * 0.075 * beatGuard + uBeat * 0.075 * beatGuard);\n} else {\n  float groove = 0.5 + 0.5 * sin((d - coverR) * mix(98.0, 58.0, hiResGuard));\n  float fineGroove = 0.5 + 0.5 * sin((d - coverR) * mix(170.0, 92.0, hiResGuard) + aRand * 3.0);\n  float tick = smoothstep(0.82, 0.995, hash11(floor((angle0 + PI) * 38.0) + floor(d * 72.0) * 2.1));\n  vec3 vinyl = vec3(0.052, 0.054, 0.058) + vec3(0.052 * grooveGuard) * groove + vec3(0.026 * grooveGuard) * fineGroove;\n  vinyl = mix(vinyl, coverColor * 0.32, 0.18 * (1.0 - vinylN));\n  float whiteRing = max(border * 0.92, outerRim * 0.26);\n  vColor = mix(vinyl, vec3(0.92, 0.94, 0.94), whiteRing);\n  vColor = mix(vColor, vec3(1.0), tick * highDrive * (0.06 + border * 0.12) * grooveGuard);\n  pos.z = groove * 0.010 * grooveGuard + border * 0.024 * depthGuard + bassDrive * vinylN * 0.016 * K * beatGuard + tick * highDrive * 0.010 * grooveGuard;\n  maxRippleAmp = max(maxRippleAmp, border * 0.32 + outerRim * 0.12 + bassDrive * vinylN * 0.11 * beatGuard + tick * highDrive * 0.10 * grooveGuard + uBeat * vinylN * 0.08 * beatGuard);\n}\n  }\n\n  // ====================================================\n  //  Preset 5: WALLPAPER PULSE\n  //  Layered music-particle wallpaper: aurora ribbons, depth sparks,\n  //  and cover-colored audio flow.\n  // ====================================================\n  else if (uPreset < 8.5) {\nfloat bassGlow = smoothstep(0.07, 0.78, uBass) * 0.34 + uBeat * 0.014;\nfloat midGlow = smoothstep(0.07, 0.62, uMid) * 0.42;\nfloat highGlow = smoothstep(0.04, 0.46, uTreble) * 0.46;\nfloat lane = aUv.y;\nfloat transition = clamp(uBurstAmt, 0.0, 1.0);\n\nif (lane < 0.80) {\n  float laneWarp = snoise(vec3(aUv.x * 0.42, lane * 1.7, t * 0.026)) * 0.11 + (hash11(aRand * 73.1) - 0.5) * 0.045;\n  float warpedLane = clamp(lane + laneWarp, 0.0, 0.80);\n  float bandCoord = warpedLane / 0.80 * 5.65 + snoise(vec3(aUv.x * 0.82, lane * 2.25, t * 0.032)) * 0.62;\n  float band = floor(bandCoord);\n  float local = fract(bandCoord + hash11(band * 9.13 + aRand * 2.4) * 0.18);\n  float bandN = clamp((band + 0.5) / 5.65, 0.0, 1.0);\n  float seed = hash11(band * 19.17 + aRand * 31.0);\n  float flow = fract(aUv.x + t * (0.0034 + bandN * 0.0038 + seed * 0.0022) + seed * 0.53);\n  float arc = (flow - 0.5) * PI * (1.35 + bandN * 0.72 + seed * 0.24);\n  float armCurve = sin(arc + bandN * 2.2 + seed * 5.3);\n  float spiralRadius = 9.2 + bandN * 11.8 + seed * 6.0 + local * 2.9;\n  float x = cos(arc * 0.72 + bandN * 0.92 + seed * 1.3) * spiralRadius + (flow - 0.5) * (13.5 + bandN * 9.5);\n  float ribbonPhase = flow * PI * 2.0 * (0.55 + bandN * 0.24 + seed * 0.10) + t * (0.010 + bandN * 0.007) + seed * 5.7;\n  float broadWave = sin(ribbonPhase) * 0.92;\n  float fineWave = sin(ribbonPhase * (1.36 + seed * 0.62) - t * 0.044 + seed * 5.0) * 0.045;\n  float yBase = (bandN - 0.5) * 13.2 + armCurve * (2.3 + bandN * 1.6) + (seed - 0.5) * 1.85 + snoise(vec3(bandN * 2.0, flow * 0.62, seed)) * 0.92;\n  float ridgeCenter = 0.43 + (seed - 0.5) * 0.18;\n  float ridge = exp(-pow((local - ridgeCenter) / (0.25 + seed * 0.04), 2.0));\n  float softMask = smoothstep(0.010, 0.12, lane) * (1.0 - smoothstep(0.72, 0.81, lane));\n  float ribbonNoise = snoise(vec3(flow * 1.18 + seed, bandN * 2.0, t * 0.018)) * 0.74;\n  float zLayer = mix(-23.5, 15.5, bandN) + (seed - 0.5) * 6.0;\n\n  pos.x = x + ribbonNoise * 1.40 + sin(t * 0.012 + seed * 8.0) * 0.22;\n  pos.y = yBase + broadWave + fineWave + (local - 0.5) * (0.58 + ridge * 0.14);\n  pos.z = zLayer + broadWave * 1.35 + ribbonNoise * 1.85;\n\n  float pulseLine = 0.5 + 0.5 * sin(ribbonPhase * (1.7 + seed * 0.9) - t * 0.32 + seed * 6.0);\n  vec3 aurora = mix(vec3(0.52, 0.86, 1.0), vec3(0.70, 0.58, 1.0), bandN);\n  aurora = mix(aurora, vec3(0.96, 0.98, 0.92), bassGlow * 0.05);\n  vAlpha = (0.18 + ridge * 0.78 + pulseLine * highGlow * 0.035 + bassGlow * 0.025) * softMask * (0.96 + transition * 0.02);\n  vColor = mix(coverColor, aurora, 0.62 + ridge * 0.22) * (0.76 + ridge * 0.86 + pulseLine * highGlow * 0.05 + bassGlow * 0.04);\n  maxRippleAmp = max(maxRippleAmp, ridge * (0.12 + midGlow * 0.05) + pulseLine * highGlow * 0.045 + bassGlow * 0.030);\n} else {\n  float q = (lane - 0.80) / 0.20;\n  float seed = hash11(aRand * 917.0 + floor(q * 130.0));\n  float depth = mix(-32.0, 18.0, seed);\n  float drift = fract(aUv.x + t * (0.0014 + seed * 0.0048) + seed * 0.63);\n  float cluster = snoise(vec3(seed * 2.0, q * 3.2, t * 0.007));\n  float x = (drift - 0.5) * (45.0 + seed * 22.0) + cluster * 3.4;\n  float y = (hash11(aRand * 331.0 + seed * 5.0) - 0.5) * 22.0 + sin(t * (0.018 + seed * 0.028) + seed * 7.0) * 0.86;\n  float z = depth + sin(t * (0.020 + seed * 0.032) + aRand * 8.0) * 1.05;\n  float twinkle = pow(0.5 + 0.5 * sin(t * (0.24 + seed * 0.42) + aRand * 17.0), 5.0);\n  float dust = smoothstep(0.22, 0.98, hash11(aRand * 661.0 + floor(q * 160.0)));\n\n  pos = vec3(x, y, z);\n  vAlpha = dust * (0.16 + twinkle * 0.46 + highGlow * 0.025 + bassGlow * 0.018) * (1.0 - q * 0.06);\n  vColor = mix(coverColor, vec3(0.92, 0.97, 1.0), 0.62 + twinkle * 0.14) * (0.72 + twinkle * 0.62 + bassGlow * 0.025);\n  maxRippleAmp = max(maxRippleAmp, twinkle * highGlow * 0.055 + dust * bassGlow * 0.030);\n}\n\nif (transition > 0.001) {\n  float bloom = smoothstep(0.0, 1.0, transition);\n  vec2 burstVec = pos.xy + vec2(hash11(aRand * 31.0) - 0.5, hash11(aRand * 47.0) - 0.5) * 0.75;\n  vec2 burstDir = burstVec / max(length(burstVec), 0.001);\n  pos.xy += burstDir * bloom * 0.026;\n  pos.xy += vec2(snoise(vec3(aRand, t * 0.014, 1.0)), snoise(vec3(aRand, t * 0.014, 5.0))) * bloom * 0.06;\n  pos.xy *= 1.0 + bloom * 0.014;\n  pos.z += (hash11(aRand * 123.0) - 0.5) * bloom * 0.18;\n  vAlpha *= 0.86 + bloom * 0.22;\n  maxRippleAmp = max(maxRippleAmp, bloom * 0.10);\n}\n  }\n\n  // ====================================================\n  //  Preset 9: ECLIPSE HALO — obsidian orbital reliquary\n  // ====================================================\n  else if (uPreset < 9.5) {\nfloat ringIndex = floor(aUv.y * 8.0);\nfloat ringLocal = fract(aUv.y * 8.0);\nfloat ringN = (ringIndex + 0.5) / 8.0;\nfloat ringSeed = hash11(ringIndex * 19.73 + 2.1);\nfloat theta = aUv.x * 2.0 * PI + ringIndex * 0.47 + t * (0.035 + ringN * 0.026);\nfloat eclipseDrive = smoothstep(0.06, 0.76, uBass) * 0.17 + uBeat * 0.08;\nfloat ridge = exp(-pow((ringLocal - 0.5) / (0.17 + ringSeed * 0.045), 2.0));\nfloat radius = 0.92 + ringN * 3.18 + (ringLocal - 0.5) * 0.24 + eclipseDrive * (0.18 + ringN * 0.34);\nfloat eccentric = 0.49 + ringN * 0.20;\nfloat xh = cos(theta) * radius * (1.18 + ringN * 0.10);\nfloat yh = sin(theta) * radius * eccentric;\nfloat zh = (ringN - 0.5) * 1.34 + sin(theta * 2.0 + ringSeed * 6.0) * (0.10 + ringN * 0.09);\nfloat tilt = -0.34 + ringN * 0.72;\nfloat ct = cos(tilt), st = sin(tilt);\npos = vec3(xh, yh * ct - zh * st, yh * st + zh * ct);\n\nvec3 coldRim = vec3(0.48, 0.82, 1.0);\nvec3 antiqueGold = vec3(0.93, 0.72, 0.38);\nvec3 haloColor = mix(coldRim, antiqueGold, smoothstep(0.18, 0.84, ringN + sin(theta) * 0.08));\nhaloColor = mix(haloColor, vec3(0.98, 0.96, 0.88), ridge * (0.28 + uTreble * 0.18));\nvColor = mix(coverColor * 0.72, haloColor, 0.62 + ridge * 0.20);\nfloat corona = pow(0.5 + 0.5 * sin(theta * (13.0 + ringIndex) - t * 0.52 + ringSeed * 9.0), 8.0);\nvAlpha = (0.18 + ridge * 0.74 + corona * (0.08 + uTreble * 0.18)) * smoothstep(0.02, 0.14, aUv.y) * (1.0 - smoothstep(0.93, 1.0, aUv.y));\nmaxRippleAmp = max(maxRippleAmp, ridge * (0.12 + eclipseDrive * 0.20) + corona * uTreble * 0.13);\n  }\n\n  // ====================================================\n  //  Preset 10: NEON DRIZZLE — refracted city rain\n  // ====================================================\n  else if (uPreset < 10.5) {\nfloat column = floor(aUv.x * 52.0);\nfloat columnN = (column + 0.5) / 52.0;\nfloat columnLocal = fract(aUv.x * 52.0);\nfloat rainSeed = hash11(column * 41.17 + floor(columnLocal * 5.0) * 7.9);\nfloat rainSpeed = 0.026 + rainSeed * 0.052 + smoothstep(0.08, 0.76, uBass) * 0.014;\nfloat fall = fract(1.0 - aUv.y + t * rainSpeed + rainSeed * 0.87);\nfloat xRain = (columnN - 0.5) * 11.8 + (columnLocal - 0.5) * 0.11;\nfloat yRain = (0.5 - fall) * 8.8;\nfloat cityDepth = mix(-3.8, 2.6, hash11(column * 11.3 + 0.7));\nfloat wind = sin(t * 0.17 + column * 0.63 + fall * 3.4) * (0.08 + rainSeed * 0.12);\nfloat perspective = 0.76 + smoothstep(-3.8, 2.6, cityDepth) * 0.34;\npos = vec3((xRain + wind) * perspective, yRain, cityDepth + sin(fall * PI * 2.0 + rainSeed * 7.0) * 0.05);\n\nfloat dash = pow(0.5 + 0.5 * sin(fall * (52.0 + rainSeed * 38.0) - t * 0.32), 10.0);\nfloat dropHead = pow(0.5 + 0.5 * sin(fall * 17.0 + rainSeed * 12.0), 18.0);\nvec3 neonA = vec3(0.20, 0.88, 1.0);\nvec3 neonB = vec3(1.0, 0.26, 0.63);\nvec3 neonC = vec3(1.0, 0.72, 0.30);\nvec3 rainColor = mix(neonA, neonB, smoothstep(0.18, 0.78, rainSeed));\nrainColor = mix(rainColor, neonC, smoothstep(0.84, 0.99, rainSeed));\nvColor = mix(coverColor * 0.82, rainColor, 0.58 + dash * 0.18);\nvAlpha = 0.09 + dash * 0.40 + dropHead * (0.22 + uTreble * 0.30);\nvAlpha *= 0.58 + perspective * 0.42;\npos.x += dropHead * sin(t * 0.8 + rainSeed * 8.0) * uTreble * 0.055;\nmaxRippleAmp = max(maxRippleAmp, dash * uMid * 0.10 + dropHead * (0.10 + uTreble * 0.22));\n  }\n\n  // ====================================================\n  //  Preset 11: PRISM FLOCK — folded spectral migration\n  // ====================================================\n  else if (uPreset < 11.5) {\nfloat flockIndex = floor(aUv.y * 12.0);\nfloat wingY = fract(aUv.y * 12.0) * 2.0 - 1.0;\nfloat wingX = aUv.x * 2.0 - 1.0;\nfloat flockSeed = hash11(flockIndex * 23.73 + 4.0);\nfloat gx = mod(flockIndex, 4.0) - 1.5;\nfloat gy = floor(flockIndex / 4.0) - 1.0;\nfloat migrate = t * (0.018 + flockSeed * 0.018);\nvec2 flockCenter = vec2(gx * 2.42 + sin(migrate + flockSeed * 8.0) * 0.48,\n                        gy * 2.10 + cos(migrate * 0.83 + flockSeed * 9.0) * 0.36);\nfloat ax = abs(wingX);\nfloat wingMask = 1.0 - smoothstep(0.72, 1.18, abs(wingY) + ax * 0.38);\nfloat bodyMask = exp(-pow(wingX / 0.075, 2.0)) * (1.0 - smoothstep(0.62, 1.0, abs(wingY)));\nfloat flap = sin(t * (0.72 + flockSeed * 0.35) + flockIndex * 1.7) * (0.34 + uMid * 0.42 + uBeat * 0.16);\nfloat lx = sign(wingX) * (0.12 + pow(ax, 0.76) * 0.88);\nfloat ly = wingY * (0.48 + (1.0 - ax) * 0.22);\nfloat lz = ax * (0.42 + flap) + (1.0 - abs(wingY)) * 0.08;\nfloat heading = -0.20 + (flockSeed - 0.5) * 0.70;\nfloat ch = cos(heading), sh = sin(heading);\nvec2 folded = mat2(ch, -sh, sh, ch) * vec2(lx, ly);\npos = vec3(flockCenter + folded, (flockSeed - 0.5) * 3.4 + lz);\n\nvec3 prismLeft = vec3(0.42, 0.94, 0.82);\nvec3 prismRight = vec3(0.96, 0.62, 0.92);\nvec3 prism = mix(prismLeft, prismRight, smoothstep(-0.8, 0.8, wingX));\nprism = mix(prism, vec3(1.0, 0.91, 0.64), smoothstep(0.72, 1.0, ax));\nvColor = mix(coverColor * 0.78, prism, 0.60 + wingMask * 0.18);\nvAlpha = wingMask * (0.22 + (1.0 - ax) * 0.42 + uTreble * 0.16) + bodyMask * 0.68;\nmaxRippleAmp = max(maxRippleAmp, wingMask * (0.07 + abs(flap) * 0.12) + bodyMask * uBass * 0.12);\n  }\n\n  // ====================================================\n  //  Preset 12: ABYSSAL BLOOM — bioluminescent tide crown\n  // ====================================================\n  else {\nfloat bloomR = pow(aUv.y, 0.72);\nfloat bloomTheta = aUv.x * 2.0 * PI + bloomR * 0.72 + t * 0.018;\nfloat petalWave = 0.5 + 0.5 * cos(bloomTheta * 9.0 - bloomR * 3.8);\nfloat bloomDrive = smoothstep(0.06, 0.74, uBass) * 0.26 + uBeat * 0.10;\nfloat radiusBloom = bloomR * (3.30 + bloomDrive) * (0.78 + petalWave * 0.34);\nfloat petalFold = sin(bloomTheta * 9.0 - bloomR * 5.4 + t * 0.13);\nfloat bowl = (1.0 - bloomR) * 1.12 - bloomR * bloomR * 0.52;\npos.x = cos(bloomTheta) * radiusBloom;\npos.y = sin(bloomTheta) * radiusBloom * 0.82;\npos.z = bowl + petalFold * (0.13 + bloomR * 0.47) + sin(bloomTheta * 3.0 + t * 0.07) * 0.08;\nfloat bloomTilt = -0.30;\nfloat cb = cos(bloomTilt), sb = sin(bloomTilt);\npos.yz = mat2(cb, -sb, sb, cb) * pos.yz;\n\nvec3 abyss = vec3(0.12, 0.58, 0.56);\nvec3 violet = vec3(0.38, 0.32, 0.95);\nvec3 pearl = vec3(0.82, 1.0, 0.94);\nvec3 bloomColor = mix(abyss, violet, smoothstep(0.18, 0.88, bloomR + petalWave * 0.10));\nfloat luminousEdge = smoothstep(0.64, 0.98, bloomR) * (0.55 + petalWave * 0.45);\nbloomColor = mix(bloomColor, pearl, luminousEdge * (0.32 + uTreble * 0.22));\nvColor = mix(coverColor * 0.72, bloomColor, 0.68);\nfloat filament = pow(0.5 + 0.5 * sin(bloomTheta * 18.0 + bloomR * 19.0 - t * 0.26), 7.0);\nvAlpha = (0.16 + petalWave * 0.31 + filament * 0.26 + luminousEdge * 0.30) * smoothstep(0.01, 0.10, bloomR);\nmaxRippleAmp = max(maxRippleAmp, petalWave * bloomDrive * 0.18 + filament * uTreble * 0.17 + luminousEdge * uMid * 0.09);\n  }\n\n  // ====================================================\n  //  鼠标交互 (仅 SILK)\n  // ====================================================\n  if (uMouseActive > 0.5 && uPreset < 0.5) {\nfloat mdx = pos.x - uMouseXY.x;\nfloat mdy = pos.y - uMouseXY.y;\nfloat md = sqrt(mdx*mdx + mdy*mdy);\nif (md < 1.0) {\n  float push = (1.0 - md) * (1.0 - md);\n  pos.z += push * 0.55;\n}\n  }\n\n  // ====================================================\n  //  v8 手势遮挡 — uHandActive 是 0..1 平滑过渡, 大半径推开\n  // ====================================================\n  if (uHandActive > 0.01) {\nfloat hdx = pos.x - uHandXY.x;\nfloat hdy = pos.y - uHandXY.y;\nfloat hd = sqrt(hdx*hdx + hdy*hdy);\nfloat rad = 1.55;\nif (hd < rad) {\n  float push = (rad - hd) / rad;\n  push = push * push * uHandActive;\n  pos.z += push * 1.10;\n  vec2 outDir = vec2(hdx, hdy) / max(0.001, hd);\n  pos.xy += outDir * push * 0.28;\n}\n  }\n  if (uGestureGrip > 0.001) {\nfloat grip = clamp(uGestureGrip, 0.0, 1.0);\nfloat gripWave = 0.5 + 0.5 * sin(uTime * 2.2 + aRand * 6.2831);\npos.xy *= mix(1.0, 0.66 + gripWave * 0.035, grip);\npos.z += grip * (0.18 + uBass * 0.22 + gripWave * 0.10);\n  }\n\n  // ====================================================\n  //  通用: 离散感 / 扭曲\n  // ====================================================\n  if (uScatter > 0.001) {\nvec2 jdir = vec2(cos(aRand * 6.2831), sin(aRand * 6.2831));\npos.xy += jdir * uScatter * (0.05 + uTreble * 0.10);\n  }\n  if (uTwist > 0.001 && uPreset < 0.5) {\nfloat ta = uTwist * pos.z * 0.6;\nfloat cs = cos(ta), sn = sin(ta);\npos.xy = mat2(cs, -sn, sn, cs) * pos.xy;\n  }\n\n  // 颜色\n  float vinylHiResGuard = smoothstep(1.08, 1.55, uCoverRes) * step(3.5, uPreset) * (1.0 - step(4.5, uPreset));\n  float edgeBoost = uEdgeEnabled * edgeVal * mix(1.0, 0.42, vinylHiResGuard);\n  vSourceLum = dot(max(vColor, vec3(0.0)), vec3(0.299, 0.587, 0.114));\n  float blackParticleGuard = 1.0 - smoothstep(0.025, 0.115, vSourceLum);\n  vEdgeBoost = edgeBoost * (uPreset > 3.5 ? 0.22 : 1.0) * (1.0 - blackParticleGuard);\n  vColor = pow(max(vColor, vec3(0.0)), vec3(1.0 / max(0.35, uColorBoost)));\n  float edgeColorMix = edgeBoost * (uPreset > 3.5 ? 0.20 : 0.50) * (1.0 - blackParticleGuard);\n  vColor = mix(vColor, vColor + vec3(0.20), edgeColorMix);\n  float tintLum = max(max(vColor.r, vColor.g), vColor.b);\n  vec3 tintedColor = uTintColor * max(0.24, tintLum * 1.12);\n  vColor = mix(vColor, tintedColor, clamp(uTintStrength, 0.0, 1.0) * (1.0 - blackParticleGuard));\n\n  vBright = 0.82 + maxRippleAmp * 0.55 + uBass * 0.10 + edgeBoost * 0.30 + uEnergy * 0.05 + uBurstAmt * 0.40;\n  if (uPreset > 4.5) {\nvBright = 0.94 + maxRippleAmp * 0.34 + uBass * 0.020 + uEnergy * 0.026 + uBurstAmt * 0.025;\nif (uPreset > 8.5) vBright = 0.86 + maxRippleAmp * 0.52 + uEnergy * 0.045 + uBeat * 0.055;\n  } else if (uPreset > 3.5) {\nvBright = 0.94 + maxRippleAmp * 0.64 + uBass * 0.08 + edgeBoost * 0.12 + uEnergy * 0.05 + uBeat * 0.16 + uBurstAmt * 0.16;\n  }\n  vRipple = clamp(maxRippleAmp * 1.5, 0.0, 1.0);\n\n  if (uHasDepth > 0.5 && uPreset < 0.5) {\nfloat bgMul = mix(1.0, 0.55, uBgFade * (1.0 - fgMask));\nvBright *= bgMul;\n  }\n  vBright += uGestureGrip * 0.22;\n  float loadingMistSize = 1.0;\n\n  // 加载形态: 雾状微尘流，避免廉价旋转圆环\n  if (uLoading > 0.001) {\nfloat mistSeed = hash11(aRand * 931.7);\nfloat mistLayer = floor(mistSeed * 4.0);\nfloat layerN = (mistLayer + 0.5) / 4.0;\nfloat mistAngle = aRand * 6.2831 + uTime * (0.16 + mistSeed * 0.18) + snoise(vec3(aRand * 2.1, uTime * 0.24, 2.0)) * 1.85;\nfloat mistR = mix(1.35, 3.15, sqrt(hash11(aRand * 127.3))) * (1.0 + sin(uTime * 0.42 + aRand * 7.0) * 0.13);\nvec2 mistCurl = vec2(\n  snoise(vec3(aRand * 4.1, uTime * 0.32, 3.0)),\n  snoise(vec3(aRand * 4.7, uTime * 0.30, 8.0))\n);\nfloat mistBreath = 0.5 + 0.5 * sin(uTime * (0.82 + mistSeed * 0.55) + aRand * 17.0);\nfloat mistRibbon = sin(mistAngle * (1.35 + layerN * 0.55) + uTime * 0.34 + mistSeed * 4.0);\nfloat glowPick = smoothstep(0.88, 0.997, hash11(aRand * 1501.0 + mistLayer * 17.0));\nfloat dustPick = 0.34 + glowPick * 0.66;\nvec3 mistPos = vec3(\n  cos(mistAngle) * mistR * (1.24 + mistCurl.x * 0.16) + mistCurl.x * 0.72,\n  sin(mistAngle * 0.82 + mistRibbon * 0.25) * mistR * (0.56 + layerN * 0.10) + mistCurl.y * 0.62,\n  (layerN - 0.5) * 4.85 + mistCurl.x * 0.56 + mistBreath * 0.36 + mistRibbon * 0.24\n);\nvec3 mistCol = mix(vec3(0.62, 0.86, 0.84), vec3(0.36, 0.46, 0.78), mistSeed);\nmistCol = mix(mistCol, vec3(0.94, 1.0, 0.97), glowPick * (0.45 + mistBreath * 0.35));\nvColor = mix(vColor, mistCol, uLoading * 0.78);\nvBright = mix(vBright, 0.20 + mistBreath * 0.18 + abs(mistCurl.x) * 0.06 + glowPick * (0.72 + abs(mistRibbon) * 0.24), uLoading);\nvAlpha = mix(vAlpha, 0.08 + mistBreath * 0.11 + dustPick * 0.11 + glowPick * 0.30, uLoading);\npos = mix(pos, mistPos, uLoading);\nloadingMistSize = 1.26 + mistBreath * 0.24 + abs(mistRibbon) * 0.14 + glowPick * 0.78;\n  }\n\n  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);\n  float depthSize = 36.0 / max(0.5, -mvPos.z);\n  float audioBoost = 1.0 + maxRippleAmp * 0.7 + edgeBoost * 0.55 + uBeat * 0.30 + uBurstAmt * 0.5;\n  float sz = clamp(depthSize * audioBoost, 1.05, 4.95);\n  if (uPreset > 4.5) {\nfloat flowDrive = uBass * 0.070 + uMid * 0.046 + uTreble * 0.060 + uBurstAmt * 0.090 + uBeat * 0.055;\nsz = clamp(depthSize * (1.05 + flowDrive), 1.00, 5.45);\nif (uPreset > 8.5) {\n  float authoredDrive = uBass * 0.10 + uMid * 0.08 + uTreble * 0.12 + uBeat * 0.10;\n  sz = clamp(depthSize * (0.98 + authoredDrive), 1.00, 4.85);\n}\n  } else if (uPreset > 3.5) {\nfloat ringDrive = uBass * 0.30 + uMid * 0.18 + uTreble * 0.22 + uBeat * 0.30;\nsz = clamp(depthSize * (0.90 + ringDrive * 0.62), 1.05, 3.90);\n  }\n  // 加载态下粒子稍大\n  sz = mix(sz, sz * loadingMistSize, uLoading);\n  gl_PointSize = sz * uPixel * uPointScale * uBloomSize;\n  gl_Position = projectionMatrix * mvPos;\n}\n";
export const coverBloomFragmentShader="\nprecision highp float;\nuniform sampler2D uDotTex;\nuniform float uAlpha, uBloomStrength, uPreset, uParticleDim, uBackdropAdapt;\nvarying vec3 vColor;\nvarying float vBright, vRipple, vEdgeBoost, vAlpha, vSourceLum;\n\nvoid main(){\n  vec4 tex = texture2D(uDotTex, gl_PointCoord);\n  if (tex.a < 0.01) discard;\n  float soft = tex.a * tex.a;\n  vec3 col = vColor * (0.55 + vBright * 0.62);\n  col = mix(col, col + vec3(0.22, 0.18, 0.10), vEdgeBoost * 0.35);\n  col = clamp(col, vec3(0.0), vec3(1.8));\n  float pulse = 1.0 + vRipple * 0.65;\n  float keepBlack = 1.0 - smoothstep(0.025, 0.115, vSourceLum);\n  float bloomKeep = 1.0 - keepBlack * 0.92;\n  float outLum = dot(col, vec3(0.299, 0.587, 0.114));\n  float backdropAdapt = clamp(uBackdropAdapt, 0.0, 1.0);\n  if (backdropAdapt > 0.001) {\n    float brightAvoid = smoothstep(0.48, 0.84, outLum) * backdropAdapt;\n    bloomKeep *= 1.0 - brightAvoid * 0.34;\n  }\n  gl_FragColor = vec4(col, soft * uAlpha * uBloomStrength * uParticleDim * pulse * 0.55 * vAlpha * bloomKeep);\n}\n";
export function createCoverGeometry(THREE, grid) {
const PLANE_SIZE=4.8;
let positions,uvs,aRand;
function clampRange(v, min, max) { return Math.max(min, Math.min(max, v)); }
function normalizeCoverResolution(v) {
  return clampRange(Number(v) || 1, 0.75, 1.55);
}
function coverParticleGridForResolution(v) {
  var grid = Math.round(118 * normalizeCoverResolution(v));
  grid = Math.max(88, Math.min(183, grid));
  return grid % 2 ? grid : grid + 1;
}
function buildCoverParticleGeometry(grid) {
  grid = coverParticleGridForResolution(grid / 118);
  var count = grid * grid;
  var nextGeo = new THREE.BufferGeometry();
  var nextPositions = new Float32Array(count * 3);
  var nextUvs = new Float32Array(count * 2);
  var nextRand = new Float32Array(count);
  var texelStep = 1 / grid;
  for (var i = 0; i < count; i++) {
    var gx = i % grid, gy = Math.floor(i / grid);
    var u = (gx + 0.5) * texelStep, v = (gy + 0.5) * texelStep;
    var px = gx / (grid - 1), py = gy / (grid - 1);
    nextPositions[i * 3] = (px - 0.5) * PLANE_SIZE;
    nextPositions[i * 3 + 1] = (py - 0.5) * PLANE_SIZE;
    nextPositions[i * 3 + 2] = 0;
    nextUvs[i * 2] = u;
    nextUvs[i * 2 + 1] = v;
    nextRand[i] = Math.random();
  }
  nextGeo.setAttribute('position', new THREE.BufferAttribute(nextPositions, 3));
  nextGeo.setAttribute('aUv', new THREE.BufferAttribute(nextUvs, 2));
  nextGeo.setAttribute('aRand', new THREE.BufferAttribute(nextRand, 1));
  nextGeo.userData.grid = grid;
  nextGeo.userData.count = count;
  positions = nextPositions;
  uvs = nextUvs;
  aRand = nextRand;
  return nextGeo;
}
return buildCoverParticleGeometry(grid);
}
export function createCoverUniforms(THREE,textures,pixelRatio){
const {coverTex,prevCoverTex,coverEdgeTex,rippleTex,dotTexture}=textures;
const renderer={getPixelRatio:()=>pixelRatio};
return {
  uTime: { value: 0 },
  uBass: { value: 0 },
  uMid: { value: 0 },
  uTreble: { value: 0 },
  uBeat: { value: 0 },
  uEnergy: { value: 0 },
  uBurstAmt: { value: 0 },          // 通用预设切换脉冲 0..1
  uVinylSpin: { value: 0 },
  uPreset: { value: 0 },
  uIntensity: { value: 0.85 },
  uDepth: { value: 1.0 },
  uPointScale: { value: 1.0 },
  uSpeed: { value: 1.0 },
  uTwist: { value: 0 },
  uColorBoost: { value: 1.1 },
  uScatter: { value: 0 },
  uCoverRes: { value: 1.0 },
  uBgFade: { value: 0.20 },
  uBloomStrength: { value: 0.62 },
  uBloomSize: { value: 2.65 },
  uTintColor: { value: new THREE.Color('#9db8cf') },
  uTintStrength: { value: 0 },
  uCoverTex: { value: coverTex },
  uPrevCoverTex: { value: prevCoverTex },
  uColorMixT: { value: 1.0 },        // 0=显示旧封面 → 1=显示新封面
  uEdgeTex: { value: coverEdgeTex },
  uRippleTex: { value: rippleTex },
  uRippleCount: { value: 0 },
  uDotTex: { value: dotTexture },
  uHasCover: { value: 0 },
  uHasDepth: { value: 0 },
  uEdgeEnabled: { value: 1 },
  uAiBoost: { value: 0 },          // AI 深度增益, 当 AI 接管时升至 1
  uMouseXY: { value: new THREE.Vector2(-999, -999) },
  uMouseActive: { value: 0 },
  uHandXY: { value: new THREE.Vector2(-999, -999) },
  uHandActive: { value: 0 },
  uGestureGrip: { value: 0 },
  uPixel: { value: renderer.getPixelRatio() },
  uAlpha: { value: 0 },          // 整体粒子透明度 (启动 fade-in)
  uParticleDim: { value: 1 },          // 覆盖层打开时只压低粒子背景, 不影响 3D 卡片
  uBackdropAdapt: { value: 0.72 },     // 与歌词共用亮底避光强度
  uFloatAlpha: { value: 0 },          // 空场/浮空粒子透明度
  uLoading: { value: 0 },          // 加载动画混合度 0..1 (1 = 完全聚成圆环)
};
}
export function createCoverDotTexture(THREE,document){
function makeDotTexture() {
  var cv = document.createElement('canvas'); cv.width = cv.height = 64;
  var ctx = cv.getContext('2d');
  var g = ctx.createRadialGradient(32, 32, 0, 32, 32, 31);
  g.addColorStop(0.00, 'rgba(255,255,255,0.96)');
  g.addColorStop(0.42, 'rgba(255,255,255,0.78)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.22)');
  g.addColorStop(1.00, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  var tex = new THREE.CanvasTexture(cv);
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  return tex;
}
return makeDotTexture();
}
export function createSkullLayer(THREE,scene,points,uniforms,dotTexture,fx,stageLyrics={}){
let skullParticleGroup=null;
const skullParticleAsset={data:points};
const fxDefaults={visualTintColor:'#9db8cf'};
let skullAmpPulse=0,skullBeatFlash=0,skullJawOpen=0,skullParticleOpacity=0,skullWheelZoom=0,skullShelfCameraMix=0,beatPulse=0,bass=0,mid=0,shelfVisibility=0;
const shelfPinnedOpen=false,orbit={centerLocked:false},headParallax={active:false},gestureRotation={x:0,y:0},shelfManager={getMode:()=>fx.shelf,hasOpenContent:()=>shelfVisibility>.18};
function loadSkullParticleAsset(){}
function clampRange(v, min, max) { return Math.max(min, Math.min(max, v)); }
function normalizeHexColor(value, fallback) {
  var hex = String(value || '').trim();
  if (/^#[0-9a-f]{3}$/i.test(hex)) {
    hex = '#' + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2) + hex.charAt(3) + hex.charAt(3);
  }
  fallback = /^#[0-9a-f]{6}$/i.test(String(fallback || '')) ? String(fallback).toLowerCase() : '#a9b8c8';
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : fallback;
}
const SKULL_PRESET_INDEX=6;
const SKULL_MODEL_BASE_ROTATION_X=-0.26;
const SKULL_MODEL_BASE_ROTATION_Y=0.00;
const SKULL_MODEL_SCALE=2.34;
const SKULL_MODEL_BASE_POSITION={ x: 0, y: 0.22, z: 0.10 };
const skullBaseColors={
  boneA: new THREE.Color('#b8ae98'),
  boneB: new THREE.Color('#fff4d8'),
  shadow: new THREE.Color('#100d0d'),
  light: new THREE.Color('#ffe3a0'),
  neutralBoneA: new THREE.Color('#9fb7c8'),
  neutralBoneB: new THREE.Color('#eef9ff'),
  neutralShadow: new THREE.Color('#070b12'),
  neutralLight: new THREE.Color('#d6f3ff')
};
const skullTintScratch={
  tint: new THREE.Color(),
  soft: new THREE.Color(),
  bright: new THREE.Color(),
  dark: new THREE.Color(),
  boneA: new THREE.Color(),
  boneB: new THREE.Color(),
  shadow: new THREE.Color(),
  light: new THREE.Color()
};
function effectiveSkullVisualTint() {
  var pal = stageLyrics && (stageLyrics.coverPalette || stageLyrics.palette) || {};
  var custom = fx && fx.visualTintMode === 'custom';
  var color = custom
    ? fx.visualTintColor
    : (pal.secondary || pal.primary || fx.visualTintColor || fxDefaults.visualTintColor || '#9db8cf');
  color = normalizeHexColor(color || '#9db8cf', '#9db8cf');
  var strength = custom ? 0.98 : (pal && (pal.secondary || pal.primary) ? 0.30 : 0.14);
  return { color: color, strength: strength, custom: custom };
}

function syncSkullParticleColors() {
  if (!skullParticleGroup || !skullParticleGroup.material || !skullParticleGroup.material.uniforms) return;
  var u = skullParticleGroup.material.uniforms;
  var tint = effectiveSkullVisualTint();
  var custom = !!tint.custom;
  var strength = clampRange(Number(tint.strength) || 0, 0, custom ? 0.99 : 0.78);
  skullTintScratch.tint.set(tint.color);
  skullTintScratch.soft.copy(skullTintScratch.tint).lerp(new THREE.Color('#e8f5ff'), custom ? 0.05 : 0.28);
  skullTintScratch.bright.copy(skullTintScratch.tint).lerp(new THREE.Color(custom ? '#f6fbff' : '#fff7d6'), custom ? 0.14 : 0.46);
  skullTintScratch.dark.copy(skullTintScratch.tint).lerp(new THREE.Color('#05070c'), custom ? 0.74 : 0.72);
  skullTintScratch.boneA.copy(custom ? skullBaseColors.neutralBoneA : skullBaseColors.boneA).lerp(skullTintScratch.soft, strength * (custom ? 0.99 : 0.64));
  skullTintScratch.boneB.copy(custom ? skullBaseColors.neutralBoneB : skullBaseColors.boneB).lerp(skullTintScratch.bright, strength * (custom ? 0.94 : 0.46));
  skullTintScratch.shadow.copy(custom ? skullBaseColors.neutralShadow : skullBaseColors.shadow).lerp(skullTintScratch.dark, strength * (custom ? 0.72 : 0.42));
  skullTintScratch.light.copy(custom ? skullBaseColors.neutralLight : skullBaseColors.light).lerp(skullTintScratch.bright, strength * (custom ? 0.98 : 0.76));
  if (u.uColorA) u.uColorA.value.copy(skullTintScratch.boneA);
  if (u.uColorB) u.uColorB.value.copy(skullTintScratch.boneB);
  if (u.uShadow) u.uShadow.value.copy(skullTintScratch.shadow);
  if (u.uLight) u.uLight.value.copy(skullTintScratch.light);
}

function buildSkullParticleGeometryFromAsset(points) {
  var count = Math.floor((points && points.length || 0) / 5);
  var geo = new THREE.BufferGeometry();
  var positions = new Float32Array(count * 3);
  var seeds = new Float32Array(count);
  var kinds = new Float32Array(count);
  for (var i = 0; i < count; i++) {
    positions[i * 3] = points[i * 5];
    positions[i * 3 + 1] = points[i * 5 + 1];
    positions[i * 3 + 2] = points[i * 5 + 2];
    kinds[i] = points[i * 5 + 3];
    seeds[i] = points[i * 5 + 4];
  }
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
  geo.setAttribute('kind', new THREE.BufferAttribute(kinds, 1));
  return geo;
}

function skullPushPoint(pos, seed, kind, x, y, z, k) {
  pos.push(x, y, z);
  seed.push(Math.random() * 1000);
  kind.push(k == null ? 0 : k);
}

function skullPushCurve(pos, seed, kind, count, fn, k, jitter) {
  jitter = jitter == null ? 0.012 : jitter;
  for (var i = 0; i < count; i++) {
    var t = count > 1 ? i / (count - 1) : 0;
    var p = fn(t);
    skullPushPoint(pos, seed, kind, p.x + (Math.random() - 0.5) * jitter, p.y + (Math.random() - 0.5) * jitter, p.z + (Math.random() - 0.5) * jitter, k);
  }
}

function createSkullParticleLayer() {
  if (skullParticleGroup) return skullParticleGroup;
  var asset = skullParticleAsset.data;
  if (!asset) return null;
  var pos = [];
  var seed = [];
  var kind = [];
  if (!asset) {

    function rotate2(x, y, a) {
      var c = Math.cos(a), s = Math.sin(a);
      return { x: x * c - y * s, y: x * s + y * c };
    }
    function eyeCut(x, y, z, side) {
      if (z < 0.16) return false;
      var p = rotate2(x - side * 0.38, y - 0.02, side * 0.10);
      var almond = Math.pow(Math.abs(p.x) / 0.34, 1.70) + Math.pow(Math.abs(p.y) / 0.215, 1.34);
      var slantGate = p.y < 0.22 - Math.abs(p.x) * 0.12 && p.y > -0.24 + Math.abs(p.x) * 0.10;
      return almond < 1.0 && slantGate;
    }
    function noseCut(x, y, z) {
      if (z < 0.20 || y > -0.12 || y < -0.62) return false;
      var t = clampRange((-0.12 - y) / 0.50, 0, 1);
      var half = 0.050 + t * 0.185;
      return Math.abs(x) < half && z > 0.38 + t * 0.18;
    }
    function mouthGap(x, y, z) {
      return z > 0.18 && y < -0.66 && y > -1.03 && Math.abs(x) < 0.30;
    }
    function addEllipsoidSurface(count, cx, cy, cz, rx, ry, rz, yMin, yMax, k, frontBias) {
      var made = 0, guard = 0;
      while (made < count && guard < count * 8) {
        guard++;
        var theta = frontBias
          ? (-Math.PI * 0.07 + Math.random() * Math.PI * 1.14)
          : (Math.random() * Math.PI * 2);
        var phi = Math.acos(1 - Math.random() * 2);
        var sx = Math.sin(phi) * Math.cos(theta);
        var sy = Math.cos(phi);
        var sz = Math.sin(phi) * Math.sin(theta);
        var x = cx + sx * rx * (0.96 + Math.max(0, -sy) * 0.12);
        var y = cy + sy * ry;
        var z = cz + sz * rz;
        if (y < yMin || y > yMax) continue;
        if (eyeCut(x, y, z, -1) || eyeCut(x, y, z, 1) || noseCut(x, y, z) || mouthGap(x, y, z)) continue;
        var cheekCarve = z > 0.18 && y < -0.18 && y > -0.66 && Math.abs(x) > 0.26 && Math.abs(x) < 0.58 && Math.random() < 0.36;
        if (cheekCarve) continue;
        skullPushPoint(pos, seed, kind, x, y, z, k + Math.random() * 0.08);
        made++;
      }
    }

    addEllipsoidSurface(3150, 0, 0.46, 0.00, 0.93, 0.88, 0.58, -0.16, 1.35, 0.055, true);
    addEllipsoidSurface(2100, 0, -0.34, 0.10, 0.70, 0.66, 0.46, -0.95, 0.14, 0.10, true);
    for (var j = 0; j < 1450; j++) {
      var a = Math.random() * Math.PI * 2;
      var v = Math.random();
      var y = -1.16 + v * 0.48;
      var taper = clampRange((y + 1.16) / 0.48, 0, 1);
      var rx = 0.32 + taper * 0.31;
      var rz = 0.22 + taper * 0.18;
      var x = Math.cos(a) * rx;
      var z = 0.22 + Math.sin(a) * rz;
      if (mouthGap(x, y, z)) continue;
      if (y > -0.94 && Math.abs(x) < 0.22 && z > 0.18) continue;
      skullPushPoint(pos, seed, kind, x, y, z, 0.15 + Math.random() * 0.10);
    }

    [-1, 1].forEach(function (side) {
      var cx = side * 0.38;
      skullPushCurve(pos, seed, kind, 520, function (t) {
        var a = t * Math.PI * 2;
        var px = Math.cos(a) * (0.345 + Math.sin(a * 2.0) * 0.012);
        var py = Math.sin(a) * (0.205 + Math.cos(a * 2.0) * 0.010);
        var r = rotate2(px, py, -side * 0.10);
        return {
          x: cx + r.x,
          y: 0.02 + r.y - Math.max(0, Math.cos(a)) * 0.018,
          z: 0.72 + Math.sin(a * 2.0) * 0.030
        };
      }, 0.96, 0.010);
      skullPushCurve(pos, seed, kind, 330, function (t) {
        var x = side * (0.13 + t * 0.58);
        var y = 0.245 - t * 0.085 + Math.sin(t * Math.PI) * 0.055;
        return { x: x, y: y, z: 0.66 + Math.sin(t * Math.PI) * 0.055 };
      }, 0.98, 0.010);
      skullPushCurve(pos, seed, kind, 300, function (t) {
        return {
          x: side * (0.30 + t * 0.47),
          y: -0.18 - t * 0.25 + Math.sin(t * Math.PI) * 0.070,
          z: 0.69 - t * 0.095
        };
      }, 0.84, 0.012);
      skullPushCurve(pos, seed, kind, 330, function (t) {
        return {
          x: side * (0.62 - t * 0.20),
          y: -0.28 - t * 0.55 + Math.sin(t * Math.PI) * 0.065,
          z: 0.50 + Math.sin(t * Math.PI) * 0.070
        };
      }, 0.72, 0.014);
    });

    skullPushCurve(pos, seed, kind, 360, function (t) {
      var x = -0.72 + t * 1.44;
      return { x: x, y: 0.235 - Math.abs(x) * 0.055 + Math.sin(t * Math.PI) * 0.035, z: 0.62 + Math.sin(t * Math.PI) * 0.040 };
    }, 0.86, 0.012);
    [-1, 1].forEach(function (side) {
      skullPushCurve(pos, seed, kind, 260, function (t) {
        return { x: side * (0.035 + t * 0.205), y: -0.15 - t * 0.43, z: 0.79 - t * 0.035 };
      }, 0.98, 0.007);
    });
    skullPushCurve(pos, seed, kind, 240, function (t) {
      var x = -0.25 + t * 0.50;
      return { x: x, y: -0.62 + Math.sin(t * Math.PI) * 0.030, z: 0.70 };
    }, 0.86, 0.008);
    skullPushCurve(pos, seed, kind, 420, function (t) {
      var a = Math.PI + t * Math.PI;
      return { x: Math.cos(a) * 0.50, y: -0.98 + Math.sin(a) * 0.205, z: 0.46 + Math.sin(t * Math.PI) * 0.075 };
    }, 0.82, 0.014);
    skullPushCurve(pos, seed, kind, 360, function (t) {
      var x = -0.39 + t * 0.78;
      return { x: x, y: -0.70 + Math.sin(t * Math.PI) * 0.018, z: 0.73 };
    }, 0.96, 0.006);
    skullPushCurve(pos, seed, kind, 320, function (t) {
      var x = -0.36 + t * 0.72;
      return { x: x, y: -1.005 - Math.sin(t * Math.PI) * 0.018, z: 0.70 };
    }, 0.78, 0.008);
    for (var tooth = -4; tooth <= 4; tooth++) {
      var tx = tooth * 0.082;
      var height = tooth === 0 ? 0.30 : (0.25 + (4 - Math.abs(tooth)) * 0.012);
      skullPushCurve(pos, seed, kind, 58, function (t) {
        return { x: tx + Math.sin(t * Math.PI) * 0.006, y: -0.715 - t * height, z: 0.735 - t * 0.020 };
      }, 0.94, 0.004);
    }
    skullPushCurve(pos, seed, kind, 520, function (t) {
      var a = Math.PI * 0.12 + t * Math.PI * 0.76;
      return { x: Math.cos(a) * 0.98, y: 0.42 + Math.sin(a) * 0.92, z: 0.48 + Math.sin(t * Math.PI) * 0.10 };
    }, 0.70, 0.012);
    skullPushCurve(pos, seed, kind, 360, function (t) {
      var a = t * Math.PI * 2;
      return { x: Math.cos(a) * 0.52, y: -1.19 + Math.sin(a) * 0.082, z: 0.24 + Math.sin(a * 2.0) * 0.028 };
    }, 0.72, 0.010);
  }

  var geo = asset ? buildSkullParticleGeometryFromAsset(asset) : new THREE.BufferGeometry();
  if (!asset) {
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(new Float32Array(seed), 1));
    geo.setAttribute('kind', new THREE.BufferAttribute(new Float32Array(kind), 1));
  }
  var mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: dotTexture },
      uTime: uniforms.uTime,
      uPixel: uniforms.uPixel,
      uBass: uniforms.uBass,
      uMid: uniforms.uMid,
      uTreble: uniforms.uTreble,
      uBeat: uniforms.uBeat,
      uJawOpen: { value: 0 },
      uSkullFlash: { value: 0 },
      uPointScale: uniforms.uPointScale,
      uBloomStrength: uniforms.uBloomStrength,
      uColorBoost: uniforms.uColorBoost,
      uOpacity: { value: 0 },
      uColorA: { value: new THREE.Color('#b8ae98') },
      uColorB: { value: new THREE.Color('#fff4d8') },
      uShadow: { value: new THREE.Color('#100d0d') },
      uLight: { value: new THREE.Color('#ffe3a0') }
    },
    vertexShader: [
      'precision highp float;',
      'attribute float seed,kind;',
      'uniform float uTime,uPixel,uPointScale,uBloomStrength,uColorBoost;',
      'uniform float uBass,uMid,uTreble,uBeat,uJawOpen,uSkullFlash;',
      'varying float vKind,vLight,vRim,vAmp,vDensity,vFlash;',
      'void main(){',
      '  vec3 pos = position;',
      '  float jawGroup = step(1.0, kind);',
      '  float boneKind = fract(kind);',
      '  vKind = boneKind;',
      '  vec3 n = normalize(vec3(position.x * 0.82, position.y * 0.68, position.z * 1.22 + 0.16));',
      '  float toothBand = smoothstep(0.48, 0.70, position.z) * (1.0 - smoothstep(0.27, 0.48, abs(position.x))) * (1.0 - smoothstep(0.18, 0.46, abs(position.y + 0.72)));',
      '  float toothNoise = fract(sin(seed * 21.731 + floor((position.x + 0.52) * 21.0) * 5.137) * 43758.5453);',
      '  pos.y += toothBand * (toothNoise - 0.5) * 0.020;',
      '  pos.z += toothBand * (fract(sin(seed * 17.923 + position.y * 31.0) * 24634.6345) - 0.5) * 0.012;',
      '  float jawSidePull = jawGroup * smoothstep(-0.42, -1.06, position.y) * smoothstep(0.24, 0.62, abs(position.x)) * (1.0 - smoothstep(0.78, 1.04, abs(position.x))) * smoothstep(0.16, 0.70, position.z);',
      '  pos.x *= 1.0 - jawSidePull * 0.10;',
      '  float fallbackJaw = smoothstep(-0.48, -0.90, position.y) * smoothstep(0.08, 0.52, position.z) * (1.0 - smoothstep(0.62, 0.96, abs(position.x)));',
      '  float jawMask = jawGroup;',
      '  float jawSideAnchor = smoothstep(0.36, 0.66, abs(position.x)) * (1.0 - smoothstep(0.78, 0.98, abs(position.x))) * smoothstep(-0.34, -0.74, position.y) * (1.0 - smoothstep(0.62, 0.86, position.z));',
      '  float jawMotion = jawMask * (1.0 - jawSideAnchor * 0.32);',
      '  vec2 jawHinge = vec2(-0.45, 0.18);',
      '  float jawAngle = uJawOpen * 0.52 * jawMotion;',
      '  float jc = cos(jawAngle);',
      '  float js = sin(jawAngle);',
      '  vec2 jr = pos.yz - jawHinge;',
      '  vec2 openedJaw = vec2(jr.x * jc - jr.y * js, jr.x * js + jr.y * jc) + jawHinge;',
      '  pos.yz = mix(pos.yz, openedJaw, jawMotion);',
      '  float jawDrop = jawMotion * smoothstep(-0.32, -0.88, position.y) * (0.58 + smoothstep(0.18, 0.62, abs(position.x)) * 0.04);',
      '  float openDrive = clamp(uJawOpen, 0.0, 1.25);',
      '  pos.y -= jawDrop * (0.038 + openDrive * 0.100);',
      '  pos.z += jawDrop * (0.003 + openDrive * 0.014);',
      '  float ampDrive = smoothstep(0.20, 0.82, uBass * 0.44 + uMid * 0.22 + uBeat * 0.72);',
      '  float ampPhase = 0.50 + 0.50 * sin(uTime * (1.05 + uMid * 0.30) + seed * 6.2831);',
      '  vFlash = clamp(uSkullFlash * (0.68 + ampPhase * 0.32), 0.0, 1.0);',
      '  vAmp = clamp(ampDrive * 0.045 + vFlash * 0.92 + uTreble * 0.012, 0.0, 1.0);',
      '  vec4 mv = modelViewMatrix * vec4(pos, 1.0);',
      '  float dist = max(0.55, -mv.z);',
      '  vec3 vn = normalize(normalMatrix * n);',
      '  vec3 keyDir = normalize(vec3(-0.48, 0.64, 0.60));',
      '  vec3 lowDir = normalize(vec3(-0.10, -0.78, 0.34));',
      '  vec3 fillDir = normalize(vec3(0.36, -0.04, 0.64));',
      '  vec3 rimDir = normalize(vec3(0.88, 0.18, -0.44));',
      '  float key = pow(max(dot(vn, keyDir), 0.0), 1.18);',
      '  float low = pow(max(dot(vn, lowDir), 0.0), 1.34) * 0.10;',
      '  float fill = max(dot(vn, fillDir), 0.0) * 0.055;',
      '  float gothicShadow = smoothstep(-0.10, 0.36, dot(vn, normalize(vec3(0.44, -0.06, -0.58))));',
      '  float dentalLift = smoothstep(0.48, 0.72, position.z) * (1.0 - smoothstep(0.30, 0.54, abs(position.x))) * (1.0 - smoothstep(0.18, 0.48, abs(position.y + 0.70))) * (0.62 + toothNoise * 0.20);',
      '  vRim = pow(max(dot(vn, rimDir), 0.0), 2.50) * (0.24 + uBloomStrength * 0.08 + vFlash * 0.62);',
      '  float dust = fract(sin(seed * 13.871 + position.x * 19.7 + position.y * 7.1) * 43758.5453);',
      '  vDensity = clamp(0.30 + key * 0.70 + vRim * 0.24 - gothicShadow * 0.24 + dust * 0.025 + vFlash * 0.08, 0.16, 1.20);',
      '  vLight = clamp(0.115 + key * 1.02 + low + fill + dentalLift * 0.20 + boneKind * 0.070 + vAmp * 0.56 - gothicShadow * 0.08, 0.035, 1.72);',
      '  float scaleCtl = clamp(uPointScale, 0.48, 2.35);',
      '  float size = (0.035 + boneKind * 0.026) * (0.84 + vDensity * 0.22 + vLight * 0.13 + uBloomStrength * 0.030 + vFlash * 0.18);',
      '  gl_PointSize = clamp(size * uPixel * scaleCtl * 128.0 / dist, 0.95, 7.60);',
      '  gl_Position = projectionMatrix * mv;',
      '}'
    ].join('\n'),
    fragmentShader: [
      'precision highp float;',
      'uniform sampler2D uMap;',
      'uniform vec3 uColorA,uColorB,uShadow,uLight;',
      'uniform float uOpacity,uBloomStrength,uColorBoost;',
      'varying float vKind,vLight,vRim,vAmp,vDensity,vFlash;',
      'void main(){',
      '  vec4 tex = texture2D(uMap, gl_PointCoord);',
      '  if(tex.a < 0.070) discard;',
      '  float contrast = clamp(uColorBoost, 0.50, 2.00);',
      '  float lit = clamp(pow(vLight, mix(1.18, 0.74, (contrast - 0.50) / 1.50)), 0.0, 1.28);',
      '  vec3 bone = mix(uColorA, uColorB, clamp((vKind - 0.34) * 2.0 + lit * 0.18, 0.0, 1.0));',
      '  vec3 col = mix(uShadow, bone, clamp(lit, 0.0, 1.0));',
      '  col = mix(col, uLight, clamp(vRim * (0.14 + uBloomStrength * 0.035 + vFlash * 0.40), 0.0, 0.54));',
      '  col = mix(col, uLight, clamp(vAmp * (0.09 + uBloomStrength * 0.025) + vFlash * 0.56, 0.0, 0.68));',
      '  float alpha = tex.a * uOpacity * clamp(0.20 + lit * 0.44 + vDensity * 0.40 + vRim * 0.10 + vFlash * 0.46, 0.12, 1.56);',
      '  gl_FragColor = vec4(col, alpha);',
      '}'
    ].join('\n'),
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending
  });
  skullParticleGroup = new THREE.Points(geo, mat);
  skullParticleGroup.frustumCulled = false;
  skullParticleGroup.visible = false;
  skullParticleGroup.userData.source = asset ? 'asset' : 'fallback';
  skullParticleGroup.position.set(SKULL_MODEL_BASE_POSITION.x, SKULL_MODEL_BASE_POSITION.y, SKULL_MODEL_BASE_POSITION.z);
  skullParticleGroup.scale.setScalar(SKULL_MODEL_SCALE);
  skullParticleGroup.rotation.x = SKULL_MODEL_BASE_ROTATION_X;
  skullParticleGroup.rotation.y = SKULL_MODEL_BASE_ROTATION_Y;
  skullParticleGroup.renderOrder = 32;
  syncSkullParticleColors();
  scene.add(skullParticleGroup);
  return skullParticleGroup;
}

function isSkullShelfCompositionActive() {
  if (!(fx && fx.preset === SKULL_PRESET_INDEX)) return false;
  if (!shelfManager || !shelfManager.getMode || shelfManager.getMode() !== 'side') return false;
  if (shelfPinnedOpen || shelfVisibility > 0.18) return true;
  return !!(shelfManager.hasOpenContent && shelfManager.hasOpenContent());
}

function skullBreathOffset(t, shelfComposition) {
  var strength = shelfComposition ? 0.70 : 1.0;
  return {
    x: strength * (Math.sin(t * 0.33 + 1.7) * 0.028 + Math.sin(t * 0.61 + 0.4) * 0.010),
    y: strength * (Math.sin(t * 0.38 + 0.2) * 0.036 + Math.sin(t * 0.83 + 2.1) * 0.012),
    z: strength * (Math.sin(t * 0.24 + 2.6) * 0.026)
  };
}

function updateSkullParticleLayer(dt) {
  var active = fx && fx.preset === SKULL_PRESET_INDEX;
  if (active && !skullParticleAsset.data && !skullParticleAsset.failed) {
    loadSkullParticleAsset();
    return;
  }
  if (active && !skullParticleAsset.data) return;
  if (active) createSkullParticleLayer();
  if (!skullParticleGroup) return;
  var target = active ? 1 : 0;
  skullParticleOpacity += (target - skullParticleOpacity) * Math.min(1, dt * (active ? 3.2 : 2.4));
  if (skullParticleOpacity < 0.006 && !active) {
    skullParticleGroup.visible = false;
    return;
  }
  skullParticleGroup.visible = true;
  skullParticleGroup.material.uniforms.uOpacity.value = skullParticleOpacity * clampRange(0.78 + (fx.intensity || 0.85) * 0.18, 0.56, 1.0);
  var beatTransient = clampRange(Math.max(0, beatPulse - 0.16) / 0.84, 0, 1.35);
  var flashTarget = clampRange(Math.pow(beatTransient, 1.34) * 1.08 + Math.max(0, bass - 0.60) * 0.18 * beatTransient, 0, 1);
  skullBeatFlash += (flashTarget - skullBeatFlash) * Math.min(1, dt * (flashTarget > skullBeatFlash ? 24.0 : 6.2));
  if (skullParticleGroup.material.uniforms.uSkullFlash) skullParticleGroup.material.uniforms.uSkullFlash.value = skullBeatFlash;
  var jawTarget = clampRange(0.60 + (0.5 + 0.5 * Math.sin(uniforms.uTime.value * 0.50)) * 0.050 + bass * 0.060 + skullBeatFlash * 0.090, 0.52, 0.88);
  skullJawOpen += (jawTarget - skullJawOpen) * Math.min(1, dt * (jawTarget > skullJawOpen ? 7.8 : 3.4));
  if (skullParticleGroup.material.uniforms.uJawOpen) skullParticleGroup.material.uniforms.uJawOpen.value = skullJawOpen;
  var shelfComposition = isSkullShelfCompositionActive();
  var shelfMix = clampRange(skullShelfCameraMix || (shelfComposition ? 1 : 0), 0, 1);
  var drift = skullBreathOffset(uniforms.uTime.value, shelfComposition);
  var ampTarget = clampRange(bass * 0.006 + mid * 0.004 + skullBeatFlash * 0.070, 0, 0.090);
  skullAmpPulse += (ampTarget - skullAmpPulse) * Math.min(1, dt * (ampTarget > skullAmpPulse ? 11.0 : 4.0));
  var shelfScale = 3.02;
  var targetScale = (SKULL_MODEL_SCALE + (shelfScale - SKULL_MODEL_SCALE) * shelfMix) * (1 + skullAmpPulse) * clampRange(1 - skullWheelZoom * 0.055, 0.92, 1.08);
  var shelfX = -1.18;
  var shelfY = 0.32;
  var targetX = (SKULL_MODEL_BASE_POSITION.x + (shelfX - SKULL_MODEL_BASE_POSITION.x) * shelfMix) + drift.x;
  var targetY = (SKULL_MODEL_BASE_POSITION.y + (shelfY - SKULL_MODEL_BASE_POSITION.y) * shelfMix) + drift.y;
  var targetZ = SKULL_MODEL_BASE_POSITION.z + drift.z;
  skullParticleGroup.position.x += (targetX - skullParticleGroup.position.x) * Math.min(1, dt * 4.2);
  skullParticleGroup.position.y += (targetY - skullParticleGroup.position.y) * Math.min(1, dt * 4.8);
  skullParticleGroup.position.z += (targetZ - skullParticleGroup.position.z) * Math.min(1, dt * 4.2);
  skullParticleGroup.scale.x += (targetScale - skullParticleGroup.scale.x) * Math.min(1, dt * 4.6);
  skullParticleGroup.scale.y = skullParticleGroup.scale.x;
  skullParticleGroup.scale.z = skullParticleGroup.scale.x;
  var targetRotY = SKULL_MODEL_BASE_ROTATION_Y + (orbit.centerLocked ? 0 : (headParallax.active ? headParallax.x * 0.5 : 0) + gestureRotation.y);
  var targetRotX = SKULL_MODEL_BASE_ROTATION_X + (orbit.centerLocked ? 0 : (headParallax.active ? -headParallax.y * 0.35 : 0) + gestureRotation.x);
  var rotEase = Math.min(1, dt * 7.4);
  skullParticleGroup.rotation.y += (targetRotY - skullParticleGroup.rotation.y) * rotEase;
  skullParticleGroup.rotation.x += (targetRotX - skullParticleGroup.rotation.x) * rotEase;
  skullParticleGroup.rotation.z += (0 - skullParticleGroup.rotation.z) * Math.min(1, dt * 6.0);
}
return {points:createSkullParticleLayer(),get beatFlash(){return skullBeatFlash;},update(dt,ctx){fx=ctx.fx;beatPulse=ctx.beat||0;bass=ctx.bass||0;mid=ctx.mid||0;gestureRotation.x=ctx.rotationX||0;gestureRotation.y=ctx.rotationY||0;shelfVisibility=skullShelfCameraMix=ctx.shelfMix||0;syncSkullParticleColors();updateSkullParticleLayer(dt);}};
}
export function defaultOrbitStateForPreset(p){
 const SONIC_PRESET_INDEX=7,SONIC_ORBIT_BASELINE={theta:0,phi:.18,radius:8.4};
 return original(p);
 function original(p) {
  p = Number(p) || 0;
  if (p === 1) return { theta: 0.0, phi: 0.03, radius: 6.2 };
  if (p === 2) return { theta: 0.0, phi: 0.15, radius: 7.0 };
  if (p === 3) return { theta: 0.0, phi: 0.05, radius: 8.0 };
  if (p === 4) return { theta: 0.0, phi: 0.04, radius: 6.5 };
  if (p === 6) return { theta: 0.18, phi: 0.10, radius: 7.4 };
  if (p === 9) return { theta: -0.08, phi: 0.12, radius: 7.4 };
  if (p === 10) return { theta: 0.0, phi: 0.02, radius: 7.15 };
  if (p === 11) return { theta: 0.10, phi: 0.11, radius: 7.0 };
  if (p === 12) return { theta: -0.12, phi: 0.18, radius: 7.35 };
  if (typeof SONIC_PRESET_INDEX !== 'undefined' && p === SONIC_PRESET_INDEX) {
    return {
      theta: SONIC_ORBIT_BASELINE.theta,
      phi: SONIC_ORBIT_BASELINE.phi,
      radius: SONIC_ORBIT_BASELINE.radius
    };
  }
  return { theta: 0.0, phi: 0.08, radius: 6.6 };
}
}
export function createCoverTransition(THREE){
const RIPPLE_MAX=12,PLANE_SIZE=4.8;
const rippleData=new Float32Array(RIPPLE_MAX*4);
const rippleTex=new THREE.DataTexture(rippleData,1,RIPPLE_MAX,THREE.RGBAFormat,THREE.FloatType);
rippleTex.minFilter=rippleTex.magFilter=THREE.NearestFilter;
const ripples=Array.from({length:RIPPLE_MAX},()=>({x:0,y:0,age:-10,str:0}));
let rippleIdx=0,lastRippleAt=0,lastBassRising=false,rippleActiveCount=0,bass=0,camPunch=0;
const BASS_THRESHOLD=.30,RIPPLE_COOLDOWN=.32,regions=[];
for(let ry=0;ry<3;ry++)for(let rx=0;rx<3;rx++)regions.push({x:(rx/2-.5)*PLANE_SIZE*.72,y:(ry/2-.5)*PLANE_SIZE*.72});
let fx={scatter:0,point:1};
const presetTransition={active:false,start:0,duration:.24,from:0,to:0};
const uniforms={uTime:{value:0},uScatter:{value:0},uBurstAmt:{value:0},uPointScale:{value:1},uRippleCount:{value:0}};
function syncFxUniforms(){uniforms.uScatter.value=fx.scatter;uniforms.uPointScale.value=fx.point;}
function triggerRipple(x, y, strength) {
  rippleActiveCount = Math.max(1, rippleActiveCount);
  var r = ripples[rippleIdx];
  r.x = x; r.y = y; r.age = 0; r.str = strength;
  rippleIdx = (rippleIdx + 1) % RIPPLE_MAX;
}
function updateRipples(dt) {
  var isBassHit = bass > BASS_THRESHOLD && !lastBassRising;
  lastBassRising = bass > BASS_THRESHOLD * 0.75;
  var now = uniforms.uTime.value;
  var hadActive = rippleActiveCount > 0;
  if (!hadActive && !isBassHit) {
    if (uniforms.uRippleCount.value !== 0) uniforms.uRippleCount.value = 0;
    return;
  }
  if (isBassHit && (now - lastRippleAt) > RIPPLE_COOLDOWN) {
    lastRippleAt = now;
    var count = 2 + (Math.random() < 0.5 ? 0 : 1);
    var used = {};
    for (var k = 0; k < count; k++) {
      var idx, tries = 0;
      do { idx = Math.floor(Math.random() * 9); tries++; } while (used[idx] && tries < 12);
      used[idx] = true;
      var reg = regions[idx];
      var jx = reg.x + (Math.random() - 0.5) * 0.7;
      var jy = reg.y + (Math.random() - 0.5) * 0.7;
      var str = 0.65 + bass * 1.4 + Math.random() * 0.25;
      triggerRipple(jx, jy, str);
    }
  }

  for (var i = 0; i < RIPPLE_MAX; i++) {
    var r = ripples[i];
    if (r.str > 0.005) {
      r.age += dt;
      if (r.age > 2.0) { r.str = 0; r.age = -10; }
    }
    var off = i * 4;
    rippleData[off] = r.x;
    rippleData[off + 1] = r.y;
    rippleData[off + 2] = r.age;
    rippleData[off + 3] = r.str;
  }
  var active = 0;
  for (var i = 0; i < RIPPLE_MAX; i++) if (ripples[i].str > 0.005) active++;
  rippleActiveCount = active;
  if (active || hadActive || isBassHit) rippleTex.needsUpdate = true;
  uniforms.uRippleCount.value = active;
}
function triggerPresetParticleTransition(fromPreset, toPreset) {
  presetTransition.active = true;
  presetTransition.start = uniforms.uTime.value;
  presetTransition.duration = toPreset === 5 ? 0.30 : 0.24;
  presetTransition.from = fromPreset;
  presetTransition.to = toPreset;
  var newVisual = toPreset >= 4;
  var wallpaperFlow = toPreset === 5;
  uniforms.uScatter.value = Math.max(uniforms.uScatter.value, fx.scatter + (newVisual ? (wallpaperFlow ? 0.008 : 0.024) : 0.12));
  uniforms.uBurstAmt.value = Math.max(uniforms.uBurstAmt.value, wallpaperFlow ? 0.05 : 0.15);
  camPunch = Math.max(camPunch, wallpaperFlow ? 0.04 : 0.12);
  for (var i = 0; i < 3; i++) {
    triggerRipple((Math.random() - 0.5) * 3.4, (Math.random() - 0.5) * 3.4, 0.58 + Math.random() * 0.32);
  }
}
function tickPresetTransition() {
  if (!presetTransition.active) return;
  var raw = (uniforms.uTime.value - presetTransition.start) / presetTransition.duration;
  var t = Math.max(0, Math.min(1, raw));
  var wave = Math.sin(t * Math.PI);
  var newVisual = presetTransition.to >= 4;
  var wallpaperFlow = presetTransition.to === 5;
  uniforms.uScatter.value = Math.max(uniforms.uScatter.value, fx.scatter + wave * (newVisual ? (wallpaperFlow ? 0.008 : 0.026) : 0.16));
  uniforms.uBurstAmt.value = Math.max(uniforms.uBurstAmt.value, wave * (wallpaperFlow ? 0.045 : (newVisual ? 0.12 : 0.15)));
  uniforms.uPointScale.value = fx.point * (1 + wave * (wallpaperFlow ? 0.016 : 0.048));
  if (raw >= 1) {
    presetTransition.active = false;
    syncFxUniforms();
  }
}
return {texture:rippleTex,step(time,dt,config,from,to,bassValue){
 fx=config;uniforms.uTime.value=time;bass=bassValue;
 if(!presetTransition.active)syncFxUniforms();
 if(from!==to)triggerPresetParticleTransition(from,to);
 uniforms.uBurstAmt.value*=.90;tickPresetTransition();updateRipples(dt);
 return {scatter:uniforms.uScatter.value,point:uniforms.uPointScale.value,burst:uniforms.uBurstAmt.value,rippleCount:uniforms.uRippleCount.value};
},addCameraPulse(punch){camPunch=Math.max(camPunch,punch);},updateCameraLens(camera,fx,beatCam,djMode){
 const BASE_FOV=45;
 function clampRange(v, min, max) { return Math.max(min, Math.min(max, v)); }
   var cameraShake = clampRange(Number(fx.cinemaShake) || 0, 0, 1.8);
  camera.rotation.z += beatCam.rollKick * cameraShake;

  var cameraPunch = Math.max(camPunch * 0.55, beatCam.punch * 0.54 + beatCam.radiusKick * 0.16) * cameraShake;
  var targetFOV = BASE_FOV - cameraPunch * (djMode.active ? 2.62 : 2.35);
  var fovEase = targetFOV < camera.fov ? 0.24 : 0.12;
  camera.fov += (targetFOV - camera.fov) * fovEase;
  camera.updateProjectionMatrix();
  camPunch *= 0.86;

},dispose(){rippleTex.dispose();}};
}
export function createShelfFocus(THREE){
 const orbit={
  userTheta: 0.0, userPhi: 0.08, userRadius: 6.6,
  cineTheta: 0.0, cinePhi: 0.0, cineRadius: 0.0,
  theta: 0.0, phi: 0.08, radius: 6.6,
  minPhi: -Math.PI * 0.45, maxPhi: Math.PI * 0.45,
  minRadius: 2.4, maxRadius: 14.0,
  baselineTheta: 0.0, baselinePhi: 0.08, baselineRadius: 6.6,
  rotating: false, last: { x: 0, y: 0 },
  recentering: false,
  recenterStartedAt: 0,
  centerLocked: false,
  // v8: 镜头跟拍 (hover shelf / queue 时)
  lookAt: new THREE.Vector3(0, 0, 0),
  focus: {
    active: false,
    type: null,        // 'shelf-side' | 'shelf-stage' | 'queue'
    theta: 0.0, phi: 0.08, radius: 6.6,
    lookAt: new THREE.Vector3(0, 0, 0),
  },
  glowFollowX: 0,
  glowFollowY: 0,
  glowFollowRoll: 0,
  beatGlow: 0,
},camera=new THREE.PerspectiveCamera(45,1,.1,90),ZERO_VEC=new THREE.Vector3();
 const position=new THREE.Vector3(),lookAt=new THREE.Vector3(),beatCam={punch:0};
 const PEEK_HIDE_DELAY=170;
 let fx={},portrait=false,camPunch=0,wanted=null,pending=0,initialized=false;
 const focusHover={wantType:null};
 function unlockCenteredView(){orbit.centerLocked=false;}
 function shelfLayoutProfile(){return {portrait};}
 function clampRange(v, min, max) { return Math.max(min, Math.min(max, v)); }
 function shortestAngleDelta(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}
 function shouldUseWallpaperSafeShelfCamera() {
  return !!(fx && Number(fx.preset) === 5);
}
 function requestStageLyricCameraSnap(){}
 function shelfSummonSettings(){return {cameraEnterSpeed:clampRange(Number(fx.shelfCameraEnterSpeed)||.24,.2,1.5),cameraExitSpeed:clampRange(Number(fx.shelfCameraExitSpeed)||.24,.2,1.5)};}
 function activateFocusZone(type) {
  unlockCenteredView();
  orbit.focus.active = true;
  orbit.focus.type = type;
  var shelfProfile = shelfLayoutProfile();
  if (type === 'shelf-side') {
    if (shouldUseWallpaperSafeShelfCamera()) {
      orbit.focus.theta = shelfProfile.portrait ? 0.18 : 0.24;
      orbit.focus.phi = shelfProfile.portrait ? 0.00 : 0.02;
      orbit.focus.radius = shelfProfile.portrait ? 5.74 : 5.32;
      orbit.focus.lookAt.set(shelfProfile.portrait ? 1.04 : 2.24, -0.08, 0.78);
      camPunch = Math.max(camPunch, 0.28);
      requestStageLyricCameraSnap(10);
    } else {
      // 侧栏 (右): 近一点、侧一点，让歌单架打开时有明确的镜头推近。
      orbit.focus.theta = shelfProfile.portrait ? 0.24 : 0.42;
      orbit.focus.phi = shelfProfile.portrait ? -0.06 : -0.12;
      orbit.focus.radius = shelfProfile.portrait ? 5.28 : 4.20;
      orbit.focus.lookAt.set(shelfProfile.portrait ? 1.08 : 2.32, shelfProfile.portrait ? -0.18 : -0.10, 0.72);
      camPunch = Math.max(camPunch, 0.82);
    }
  } else if (type === 'shelf-detail') {
    if (shouldUseWallpaperSafeShelfCamera()) {
      orbit.focus.theta = shelfProfile.portrait ? 0.16 : 0.26;
      orbit.focus.phi = shelfProfile.portrait ? -0.02 : 0.02;
      orbit.focus.radius = shelfProfile.portrait ? 5.88 : 5.18;
      orbit.focus.lookAt.set(shelfProfile.portrait ? 0.72 : 2.28, shelfProfile.portrait ? -0.36 : -0.32, 0.84);
      camPunch = Math.max(camPunch, 0.30);
      requestStageLyricCameraSnap(10);
    } else {
      orbit.focus.theta = shelfProfile.portrait ? 0.16 : 0.34;
      orbit.focus.phi = shelfProfile.portrait ? -0.03 : -0.06;
      orbit.focus.radius = shelfProfile.portrait ? 5.90 : 4.86;
      orbit.focus.lookAt.set(shelfProfile.portrait ? 0.62 : 1.74, shelfProfile.portrait ? -0.08 : 0.02, 0.82);
      camPunch = Math.max(camPunch, 0.38);
    }
  } else if (type === 'shelf-stage') {
    // 舞台: 居中仰拍
    orbit.focus.theta = 0.0;
    orbit.focus.phi = shelfProfile.portrait ? -0.24 : -0.32;
    orbit.focus.radius = shelfProfile.portrait ? 4.8 : 3.8;
    orbit.focus.lookAt.set(0, shelfProfile.portrait ? -1.86 : -1.7, 0.8);
  } else if (type === 'queue') {
    // 队列在左侧 HTML 面板, 相机微微左移 + 抬升
    orbit.focus.theta = 0.40;
    orbit.focus.phi = 0.05;
    orbit.focus.radius = 5.8;
    orbit.focus.lookAt.set(-1.2, 0, 0);
  }
}
 function updateFocusCamera(){  var fa = orbit.focus.active;
  var fa = orbit.focus.active;
  var targetTheta, targetPhi, targetRadius, tLookAt;
  if (fa) {
    targetTheta = orbit.focus.theta;
    targetPhi = orbit.focus.phi;
    targetRadius = orbit.focus.radius;
    tLookAt = orbit.focus.lookAt;
  } else if (orbit.centerLocked) {
    targetTheta = orbit.baselineTheta + orbit.cineTheta;
    targetPhi = Math.max(orbit.minPhi, Math.min(orbit.maxPhi, orbit.baselinePhi + orbit.cinePhi));
    targetRadius = Math.max(orbit.minRadius, Math.min(orbit.maxRadius, orbit.baselineRadius + orbit.cineRadius));
    tLookAt = ZERO_VEC;
  } else {
    targetTheta = orbit.userTheta + orbit.cineTheta;
    targetPhi = Math.max(orbit.minPhi, Math.min(orbit.maxPhi, orbit.userPhi + orbit.cinePhi));
    targetRadius = Math.max(orbit.minRadius, Math.min(orbit.maxRadius, orbit.userRadius + orbit.cineRadius));
    tLookAt = ZERO_VEC;
  }
  // 丝滑变速: 线性 lerp 自然给出 "快→慢" 缓出曲线
  var focusEase = fa ? 0.16 : 0.10;
  var radiusEase = fa ? 0.12 : 0.07;
  var shelfFocusType = /^shelf-/.test(String(orbit.focus.type || ''));
  if (beatCam.punch > 0.01) {
    focusEase = Math.max(focusEase, 0.12 + beatCam.punch * 0.12);
    radiusEase = Math.max(radiusEase, 0.09 + beatCam.punch * 0.12);
  }
  if (!fa && !shelfFocusType && typeof readSonicLyricLookAtTarget === 'function' && typeof SONIC_CAMERA_LYRIC_LOOK_AT !== 'undefined' && readSonicLyricLookAtTarget(SONIC_CAMERA_LYRIC_LOOK_AT)) {
    tLookAt = SONIC_CAMERA_LYRIC_LOOK_AT;
    focusEase = Math.max(focusEase, 0.115);
    radiusEase = Math.max(radiusEase, 0.082);
  }
  if (shelfFocusType) {
    var shelfFocusWanted = typeof focusHover !== 'undefined' && focusHover ? focusHover.wantType : null;
    var shelfFocusMovingIn = fa;
    var shelfFocusMovingOut = !fa && !shelfFocusWanted;
    if (shelfFocusMovingIn || shelfFocusMovingOut) {
      var shelfMotion = shelfSummonSettings();
      var shelfCameraSpeed = shelfFocusMovingIn ? shelfMotion.cameraEnterSpeed : shelfMotion.cameraExitSpeed;
      focusEase = clampRange(focusEase * shelfCameraSpeed, 0.018, 0.42);
      radiusEase = clampRange(radiusEase * shelfCameraSpeed, 0.014, 0.36);
    }
  }
  orbit.theta += (targetTheta - orbit.theta) * focusEase;
  orbit.phi += (targetPhi - orbit.phi) * focusEase;
  orbit.radius += (targetRadius - orbit.radius) * radiusEase;
  orbit.lookAt.x += (tLookAt.x - orbit.lookAt.x) * focusEase;
  orbit.lookAt.y += (tLookAt.y - orbit.lookAt.y) * focusEase;
  orbit.lookAt.z += (tLookAt.z - orbit.lookAt.z) * focusEase;
  if (shelfFocusType && !fa) {
    var shelfFocusLookDx = tLookAt.x - orbit.lookAt.x;
    var shelfFocusLookDy = tLookAt.y - orbit.lookAt.y;
    var shelfFocusLookDz = tLookAt.z - orbit.lookAt.z;
    if (Math.abs(shortestAngleDelta(orbit.theta, targetTheta)) < 0.003 &&
      Math.abs(orbit.phi - targetPhi) < 0.003 &&
      Math.abs(orbit.radius - targetRadius) < 0.030 &&
      shelfFocusLookDx * shelfFocusLookDx + shelfFocusLookDy * shelfFocusLookDy + shelfFocusLookDz * shelfFocusLookDz < 0.0009) {
      orbit.focus.type = null;
    }
  }

  var cy = Math.cos(orbit.phi), sy = Math.sin(orbit.phi);
  var ct = Math.cos(orbit.theta), st = Math.sin(orbit.theta);
  camera.position.set(
    orbit.lookAt.x + orbit.radius * cy * st,
    orbit.lookAt.y + orbit.radius * sy,
    orbit.lookAt.z + orbit.radius * cy * ct
  );
  camera.lookAt(orbit.lookAt);
}
 return {get active(){return orbit.focus.active;},reset(){initialized=false;wanted=null;pending=0;orbit.focus.active=false;orbit.focus.type=null;},
 step(dt,baseline,target,worldScale,config,type,isPortrait,motion=null){
 fx=config;portrait=isPortrait;orbit.cineTheta=motion?.theta||0;orbit.cinePhi=motion?.phi||0;orbit.cineRadius=motion?.radius||0;beatCam.punch=motion?.punch||0;
 const x=baseline.x/worldScale,y=baseline.y/worldScale,z=baseline.z/worldScale;
 orbit.userTheta=Math.atan2(x,z);orbit.userPhi=Math.atan2(y,Math.hypot(x,z));orbit.userRadius=Math.hypot(x,y,z);
 ZERO_VEC.copy(target).multiplyScalar(1/worldScale);
 if(!initialized){orbit.theta=orbit.userTheta;orbit.phi=orbit.userPhi;orbit.radius=orbit.userRadius;orbit.lookAt.copy(ZERO_VEC);initialized=true;}
 if(fx.shelfCameraMode!=='dynamic'&&type!=='queue'){type=null;if(/^shelf-/.test(String(orbit.focus.type||'')))orbit.focus.active=false;}
 focusHover.wantType=type;
 if(type!==wanted){wanted=type;pending=0;}
 pending+=Math.max(0,dt);
 if(type&&(type==='queue'||pending>=.26)&&(!orbit.focus.active||orbit.focus.type!==type))activateFocusZone(type);
 if(!type&&pending>=(orbit.focus.type==='queue'?PEEK_HIDE_DELAY/1000:.12))orbit.focus.active=false;
 updateFocusCamera();
 position.copy(camera.position).multiplyScalar(worldScale);lookAt.copy(orbit.lookAt).multiplyScalar(worldScale);
 const punch=camPunch;camPunch=0;
 return {position,lookAt,punch};
 }};
}
export function createBeatCamera(){
 const beatCam={
  nextIdx: 0,
  events: [],
  punch: 0,
  lookahead: 0.075,
  lastTriggerAt: -10,
  lastRealtimeAt: -10,
  minInterval: 0.500,
  fallbackMinInterval: 0.320,
  realtimeMinInterval: 0.460,
  realtimeMergeWindow: 0.135,
  attack: 0.028,
  hold: 0.030,
  release: 0.185,
  thetaKick: 0,
  phiKick: 0,
  radiusKick: 0,
  rollKick: 0,
  prevAudioTime: -1,
  stats: { map: 0, live: 0, merged: 0, liveBlocked: 0 }
},cinemaDynamics={ avg: 0, lowAvg: 0, peak: 0.30, scale: 0.82 },cinemaTrackProfile={
  scale: 1.0,
  target: 1.0,
  nameHint: 1.0,
  frames: 0,
  energyAvg: 0,
  lowAvg: 0,
  vocalAvg: 0,
  melodyAvg: 0,
  punchPeak: 0.10,
  density: 0
},rtBeat={
  subFast: 0, subSlow: 0, lowFast: 0, lowSlow: 0,
  bodyFast: 0, bodySlow: 0, vocalFast: 0, vocalSlow: 0, snapFast: 0, snapSlow: 0,
  prevSub: 0, prevLow: 0, prevBody: 0, prevVocal: 0, prevSnap: 0, prevRms: 0,
  onsetAvg: 0.012, onsetPeak: 0.060,
  subPeak: 0.14, lowPeak: 0.18, bodyPeak: 0.16, vocalPeak: 0.16, snapPeak: 0.14,
  lastHitAt: -10,
  tempoGap: 0,
  tempoConfidence: 0,
  beatCount: 0,
  primedFrames: 0,
  warmupUntil: 0,
  pulse: 0,
  score: 0,
  stats: { hits: 0, blocked: 0, assisted: 0, strong: 0, rejected: 0 }
},djMode={
  active: false,
  songKey: '',
  startedAt: 0,
  lastNoticeAt: -100000,
  tempoGap: 0,
  tempoConfidence: 0,
  sectionEnergy: 0,
  sectionLow: 0,
  sectionChange: 0,
  visualPulse: 0,
  lastBeatAt: -10
};
 const orbit={rotating:false,focus:{active:false},cineTheta:0,cinePhi:0,cineRadius:0},uniforms={uTime:{value:0}};
 let fx={cinema:true,cinemaShake:.5},audio={currentTime:0,paused:true},currentBeatMap=null,currentDjBeatMap=null,djBeatMapNextIdx=0,djBeatPulseNextIdx=0,cinemaT=0,camPunch=0,liveCamAvg=0,liveCamPeak=.28,liveCamLastRaw=0,lastSession='',lastMap=null,lastMode=false,lastPlaying=false,lastAudioSample=null,lastPreparedTime=NaN,lastLiveEvent=null,beatMapNextIdx=0,scheduledBeatPulse=0,scheduledBeatFlag=false;
 const clamp01=value=>Math.max(0,Math.min(1,value)),isPodcastSong=()=>djMode.active;
 function clampRange(v, min, max) { return Math.max(min, Math.min(max, v)); }
 function beatEventTime(ev) {
  return typeof ev === 'number' ? ev : (ev && isFinite(ev.time) ? ev.time : Infinity);
}
function easeBeatCamera(x) {
  x = Math.max(0, Math.min(1, x));
  return x * x * (3 - 2 * x);
}
function updateCinemaDynamics(rawEnergy, rawLow) {
  var e = clamp01(rawEnergy || 0);
  var l = clamp01(rawLow || 0);
  var isDj = djMode.active;
  var composite = clamp01(e * (isDj ? 0.52 : 0.62) + l * (isDj ? 0.48 : 0.38));
  if (isDj) {
    var prevEnergy = djMode.sectionEnergy || 0;
    var prevLow = djMode.sectionLow || 0;
    djMode.sectionEnergy += (e - djMode.sectionEnergy) * (e > djMode.sectionEnergy ? 0.030 : 0.010);
    djMode.sectionLow += (l - djMode.sectionLow) * (l > djMode.sectionLow ? 0.036 : 0.012);
    var change = Math.abs(e - prevEnergy) * 0.46 + Math.abs(l - prevLow) * 0.62;
    djMode.sectionChange += (change - djMode.sectionChange) * (change > djMode.sectionChange ? 0.055 : 0.018);
    djMode.visualPulse *= Math.pow(0.30, 1 / 60);
  }
  cinemaDynamics.avg += (composite - cinemaDynamics.avg) * (composite > cinemaDynamics.avg ? (isDj ? 0.018 : 0.010) : (isDj ? 0.006 : 0.004));
  cinemaDynamics.lowAvg += (l - cinemaDynamics.lowAvg) * (l > cinemaDynamics.lowAvg ? (isDj ? 0.022 : 0.012) : (isDj ? 0.007 : 0.005));
  cinemaDynamics.peak = Math.max(isDj ? 0.36 : 0.30, cinemaDynamics.peak * (isDj ? 0.9980 : 0.9988), composite);
  var floor = Math.max(0.10, cinemaDynamics.avg * 0.82);
  var span = Math.max(0.18, cinemaDynamics.peak - floor);
  var lift = clamp01((composite - floor) / span);
  lift = lift * lift * (3 - 2 * lift);
  var target = isDj
    ? 0.50 + lift * 0.66 + clamp01((l - cinemaDynamics.lowAvg) / 0.30) * 0.18 + clamp01(djMode.sectionChange * 2.4) * 0.08
    : 0.42 + lift * 0.56 + clamp01((l - cinemaDynamics.lowAvg) / 0.36) * 0.12;
  if (cinemaDynamics.avg < 0.18 && l < 0.32) target *= isDj ? 0.88 : 0.78;
  if (e > 0.48 && l > 0.46) target = Math.max(target, isDj ? 1.02 : 0.92);
  target = clampRange(target, isDj ? 0.42 : 0.34, isDj ? 1.24 : 1.08);
  cinemaDynamics.scale += (target - cinemaDynamics.scale) * (target > cinemaDynamics.scale ? (isDj ? 0.070 : 0.045) : (isDj ? 0.030 : 0.022));
}
function cameraDynamicsScale(extra) {
  var isDj = djMode.active;
  var djBoost = isDj ? (1.06 + clamp01(djMode.sectionLow) * 0.16 + clamp01(rtBeat.tempoConfidence) * 0.08) : 1;
  return clampRange((cinemaDynamics.scale || 0.82) * (cinemaTrackProfile.scale || 1) * (extra == null ? 1 : extra) * djBoost, isDj ? 0.24 : 0.18, isDj ? 1.42 : 1.18);
}
function mergeRealtimeBeatCamera(time, amp, tone) {
  var best = null;
  var bestDist = beatCam.realtimeMergeWindow;
  for (var i = 0; i < beatCam.events.length; i++) {
    var dist = Math.abs((beatCam.events[i].hit || 0) - time);
    if (dist < bestDist) {
      best = beatCam.events[i];
      bestDist = dist;
    }
  }
  if (!best) return false;
  var nowT = audio ? audio.currentTime : uniforms.uTime.value;
  best.hit = time;
  best.start = nowT - (best.attack || beatCam.attack) * 0.42;
  var mergeMaxAmp = ((tone && tone.dj) || djMode.active) ? 0.62 : 0.62;
  best.amp = Math.min(mergeMaxAmp, Math.max(best.amp || 0, amp));
  if (tone) {
    best.zoomAmp = Math.max(best.zoomAmp || 0, tone.zoomAmp);
    best.thetaAmp = Math.max(best.thetaAmp || 0, tone.thetaAmp);
    best.phiAmp = Math.max(best.phiAmp || 0, tone.phiAmp);
    best.rollAmp = Math.max(best.rollAmp || 0, tone.rollAmp || 0);
    best.low = Math.max(best.low || 0, tone.low);
    best.body = Math.max(best.body || 0, tone.body);
    best.snap = Math.max(best.snap || 0, tone.snap);
    best.mode = tone.mode || best.mode;
    best.dj = !!tone.dj || !!best.dj;
  }
  best.source = 'hybrid';
  beatCam.stats.merged++;
  return true;
}
function scheduleBeatCamera(beat, source) {
  if (!fx.cinema) return;
  var time = typeof beat === 'number' ? beat : beat.time;
  if (!isFinite(time)) return;
  var strength = typeof beat === 'number' ? 0.72 : Math.max(0, Math.min(1, beat.strength || 0.72));
  var confidence = typeof beat === 'number' ? 0.72 : Math.max(0, Math.min(1, beat.confidence || 0.72));
  var isPrimary = typeof beat === 'number' ? true : beat.primary !== false;
  var visualImpact = typeof beat === 'number' ? strength : Math.max(0, Math.min(1, beat.impact == null ? strength : beat.impact));
  var isDjMapSource = source === 'djmap';
  var isMapSource = source === 'map' || !source;
  var isLiveSource = source === 'live' || source === 'fallback';
  var livePreview = !!(isLiveSource && beat && beat.preview);
  var dj = djMode.active && (isLiveSource || isDjMapSource || (beat && beat.dj));
  if (isMapSource && !isPrimary) return;
  if (isMapSource && visualImpact < 0.18 && strength < 0.56) return;
  if (isMapSource && confidence < 0.30 && strength < 0.68) return;
  var trackScale = cinemaTrackProfile.scale || 1;
  if (trackScale < 0.58 && isMapSource && strength < 0.72 && visualImpact < 0.46) return;
  if (trackScale < 0.50 && isLiveSource && strength < (dj ? 0.58 : 0.84) && visualImpact < (dj ? 0.42 : 0.56)) return;
  var lowTone = typeof beat === 'number' ? 0.62 : Math.max(0, beat.low == null ? 0.62 : beat.low);
  var bodyTone = typeof beat === 'number' ? 0.22 : Math.max(0, beat.body == null ? 0.22 : beat.body);
  var snapTone = typeof beat === 'number' ? 0.16 : Math.max(0, beat.snap == null ? 0.16 : beat.snap);
  var rawLowTone = lowTone;
  var rawBodyTone = bodyTone;
  var rawSnapTone = snapTone;
  var toneSum = Math.max(0.001, lowTone + bodyTone + snapTone);
  lowTone /= toneSum;
  bodyTone /= toneSum;
  snapTone /= toneSum;
  var sharpness = typeof beat === 'number' ? snapTone : Math.max(0, Math.min(1, beat.sharpness == null ? snapTone : beat.sharpness));
  var mass = typeof beat === 'number' ? lowTone : Math.max(0, Math.min(1, beat.mass == null ? (lowTone * 0.72 + bodyTone * 0.36 + strength * 0.20) : beat.mass));
  var nowT = audio ? audio.currentTime : uniforms.uTime.value;
  var mode = 'deep';
  if (dj) {
    if (rawSnapTone > 0.58 && rawSnapTone > rawLowTone * 0.86 && rawSnapTone > rawBodyTone * 1.08) mode = 'snap';
    else if (rawBodyTone > 0.36 && rawBodyTone > rawLowTone * 0.56) mode = 'body';
  } else {
    if (snapTone > 0.42 && snapTone > lowTone * 1.18 && snapTone > bodyTone * 1.08) mode = 'snap';
    else if (bodyTone > 0.46 && bodyTone > lowTone * 1.12) mode = 'body';
  }
  var amp;
  if (dj) {
    var lowDrive = clamp01((rawLowTone - 0.42) / 0.54);
    var bodyDrive = clamp01((rawBodyTone - 0.24) / 0.58);
    var snapDrive = clamp01((rawSnapTone - 0.30) / 0.60);
    if (mode === 'deep') amp = 0.16 + strength * 0.20 + lowDrive * 0.25 + confidence * 0.05;
    else if (mode === 'body') amp = 0.12 + strength * 0.15 + bodyDrive * 0.18 + lowDrive * 0.06;
    else amp = 0.08 + strength * 0.11 + snapDrive * 0.13;
  } else {
    amp = Math.max(0.18, Math.min(0.72, 0.15 + strength * 0.34 + confidence * 0.06 + mass * 0.13 + snapTone * 0.04));
  }
  if (isMapSource) amp *= 0.68 + visualImpact * 0.46;
  if (!isPrimary) amp *= 0.62;
  if (source === 'fallback') amp *= 0.74;
  if (source === 'live') amp *= dj ? 0.62 : (livePreview ? 0.78 : 0.92);
  if (mode === 'deep' && !dj) amp = Math.min(0.62, amp * 1.12);
  var dynScale = cameraDynamicsScale(0.92 + visualImpact * 0.12 + mass * 0.08);
  amp *= dj ? clampRange(dynScale, 0.72, 1.16) : dynScale;
  var attack = dj
    ? (mode === 'snap' ? 0.010 : (mode === 'body' ? 0.015 : 0.017))
    : Math.max(0.014, Math.min(0.038, beatCam.attack * (1.18 - sharpness * 0.55)));
  var hold = dj
    ? (mode === 'deep' ? 0.038 + lowTone * 0.014 : (mode === 'body' ? 0.026 : 0.014))
    : Math.max(0.014, Math.min(0.052, beatCam.hold * (0.62 + lowTone * 0.55 + bodyTone * 0.25)));
  var release = dj
    ? (mode === 'deep' ? 0.178 + mass * 0.040 : (mode === 'body' ? 0.140 : 0.104))
    : Math.max(0.110, Math.min(0.255, beatCam.release * (0.76 + mass * 0.56 + bodyTone * 0.18 - sharpness * 0.18)));
  var idx = typeof beat === 'number' ? Math.floor(time * 2.7) : (beat.index || Math.floor(time * 2.7));
  var combo = typeof beat === 'number' ? null : beat.combo;
  if (!combo) {
    var comboSlot = Math.abs(idx) % 4;
    combo = comboSlot === 0 ? 'downbeat' : (comboSlot === 1 ? 'push' : (comboSlot === 2 ? 'drop' : 'rebound'));
  }
  var zoomAmp = 0.070 + mass * 0.190 + (mode === 'deep' ? 0.095 : 0.018) + strength * 0.045;
  var thetaAmp = 0.00035;
  var phiAmp = 0.002 + (mode === 'body' ? 0.012 : (mode === 'snap' ? 0.005 : 0.002));
  var rollAmp = mode === 'snap' ? (0.003 + snapTone * 0.004) : 0.0008;
  zoomAmp *= 0.76 + dynScale * 0.28;
  phiAmp *= 0.82 + dynScale * 0.20;
  rollAmp *= 0.78 + dynScale * 0.24;
  if (dj) {
    var lowDrive2 = clamp01((rawLowTone - 0.42) / 0.54);
    var bodyDrive2 = clamp01((rawBodyTone - 0.24) / 0.58);
    var snapDrive2 = clamp01((rawSnapTone - 0.30) / 0.60);
    if (mode === 'deep') {
      zoomAmp = 0.115 + lowDrive2 * 0.170 + strength * 0.036;
      phiAmp = 0.0016 + bodyDrive2 * 0.0022;
      thetaAmp = 0.0006 + bodyDrive2 * 0.0012;
      rollAmp = 0.0006 + snapDrive2 * 0.0016;
    } else if (mode === 'body') {
      zoomAmp = 0.052 + lowDrive2 * 0.052;
      phiAmp = 0.0075 + bodyDrive2 * 0.018;
      thetaAmp = 0.0018 + bodyDrive2 * 0.0046;
      rollAmp = 0.0014 + snapDrive2 * 0.0022;
    } else {
      zoomAmp = 0.026 + lowDrive2 * 0.024;
      phiAmp = 0.0024 + bodyDrive2 * 0.0040;
      thetaAmp = 0.0009 + snapDrive2 * 0.0018;
      rollAmp = 0.0048 + snapDrive2 * 0.0095;
    }
    if (combo === 'downbeat') {
      amp *= 1.12;
      zoomAmp *= mode === 'deep' ? 1.28 : 1.06;
      phiAmp *= 0.76;
    } else if (combo === 'push') {
      amp *= mode === 'deep' ? 0.76 : 0.68;
      zoomAmp *= 0.62;
      thetaAmp *= 1.15;
    } else if (combo === 'drop') {
      amp *= 0.82;
      zoomAmp *= 0.50;
      phiAmp *= 1.38;
    } else if (combo === 'rebound') {
      amp *= 0.62;
      zoomAmp *= 0.40;
      phiAmp *= 0.70;
    } else if (combo === 'accent') {
      amp *= mode === 'snap' ? 0.78 : 0.94;
      zoomAmp *= mode === 'snap' ? 0.42 : 0.78;
      rollAmp *= 1.58;
    }
    if (isDjMapSource) {
      var offlineContrast = Math.pow(clamp01((visualImpact - 0.16) / 0.72), 1.06);
      var offlineDrive = 0.72 + offlineContrast * 0.94 + Math.pow(strength, 1.22) * 0.14;
      var sectionLowGate = clamp01(((djMode.sectionLow || 0) - 0.030) / 0.32);
      var sectionEnergyGate = clamp01(((djMode.sectionEnergy || 0) - 0.045) / 0.40);
      var liveSectionGate = Math.max(sectionLowGate * 0.58 + sectionEnergyGate * 0.34, visualImpact * 0.82);
      var weakSectionScale = 0.54 + Math.pow(clamp01(liveSectionGate), 0.78) * 0.46;
      var comboDrive = combo === 'downbeat'
        ? 0.96 + offlineContrast * 0.38
        : (combo === 'drop'
          ? 0.80 + offlineContrast * 0.26
          : (combo === 'accent'
            ? 0.74 + offlineContrast * 0.30
            : (combo === 'push' ? 0.68 + offlineContrast * 0.16 : 0.52 + offlineContrast * 0.12)));
      if (mode === 'deep') {
        amp *= offlineDrive * comboDrive * 1.38;
        zoomAmp *= 1.14 + offlineContrast * 0.68 + lowDrive2 * 0.20;
        phiAmp *= 0.72 + offlineContrast * 0.22;
        thetaAmp *= 0.72 + offlineContrast * 0.20;
        release *= 0.98 + offlineContrast * 0.20;
      } else if (mode === 'body') {
        amp *= offlineDrive * comboDrive * 1.24;
        zoomAmp *= 0.90 + offlineContrast * 0.32;
        phiAmp *= 1.00 + offlineContrast * 0.42 + bodyDrive2 * 0.18;
        thetaAmp *= 0.98 + offlineContrast * 0.36 + bodyDrive2 * 0.14;
        release *= 0.96 + offlineContrast * 0.12;
      } else {
        amp *= offlineDrive * comboDrive * 0.94;
        zoomAmp *= 0.52 + offlineContrast * 0.24;
        phiAmp *= 0.84 + offlineContrast * 0.28;
        thetaAmp *= 0.86 + offlineContrast * 0.30;
        rollAmp *= 1.02 + offlineContrast * 0.76 + snapDrive2 * 0.22;
        attack *= 0.92;
        release *= 0.78 + offlineContrast * 0.14;
      }
      if (combo === 'downbeat') {
        zoomAmp *= mode === 'deep' ? (1.04 + offlineContrast * 0.18) : (0.96 + offlineContrast * 0.12);
      } else if (combo === 'drop') {
        phiAmp *= 0.96 + offlineContrast * 0.28;
      } else if (combo === 'accent') {
        rollAmp *= 1.02 + offlineContrast * 0.34;
        zoomAmp *= 0.72 + offlineContrast * 0.20;
      }
      var peakTame = Math.pow(clamp01((visualImpact - 0.76) / 0.24), 1.35);
      if (peakTame > 0) {
        var downbeatTame = combo === 'downbeat' ? 1.0 : 0.58;
        amp *= 1 - peakTame * (0.070 + downbeatTame * 0.050);
        zoomAmp *= 1 - peakTame * (0.060 + downbeatTame * 0.050);
        phiAmp *= 1 - peakTame * 0.035;
        release *= 1 - peakTame * 0.045;
      }
      if (visualImpact < 0.12 && liveSectionGate < 0.18) {
        var softScale = Math.min(1, weakSectionScale * (0.72 + visualImpact * 1.10));
        amp *= softScale;
        zoomAmp *= 0.58 + softScale * 0.34;
        phiAmp *= 0.62 + softScale * 0.30;
        thetaAmp *= 0.62 + softScale * 0.28;
        rollAmp *= 0.66 + softScale * 0.24;
        release *= 0.86 + softScale * 0.16;
      }
    }
  } else if (combo === 'downbeat') {
    amp *= 1.10;
    zoomAmp *= 1.18;
    phiAmp *= 0.72;
  } else if (combo === 'push') {
    amp *= 0.84;
    zoomAmp *= 0.88;
    phiAmp *= 0.62;
  } else if (combo === 'drop') {
    amp *= 0.96;
    zoomAmp *= 0.72;
    phiAmp *= 1.22;
  } else if (combo === 'rebound') {
    amp *= 0.74;
    zoomAmp *= 0.62;
    phiAmp *= 0.78;
  } else if (combo === 'accent') {
    amp *= 1.14;
    zoomAmp *= 1.08;
    rollAmp *= 1.35;
  }
  if (livePreview && !dj) {
    var previewTone = clamp01(visualImpact * 0.54 + rawLowTone * 0.22 + confidence * 0.18 + strength * 0.06);
    amp *= 0.72 + previewTone * 0.16;
    zoomAmp *= 0.62 + previewTone * 0.18;
    phiAmp *= 0.70 + previewTone * 0.12;
    thetaAmp *= 0.70 + previewTone * 0.12;
    rollAmp *= 0.54 + previewTone * 0.16;
    release *= 1.08 + previewTone * 0.08;
  }
  if (dj && isDjMapSource && amp > 0.74) amp = 0.74 + (amp - 0.74) * 0.56;
  if (dj && isDjMapSource && zoomAmp > 0.30) zoomAmp = 0.30 + (zoomAmp - 0.30) * 0.52;
  amp = Math.max(dj ? (isDjMapSource ? 0.018 : 0.040) : 0.08, Math.min(dj ? (isDjMapSource ? 0.92 : 0.34) : 0.68, amp));
  if (isLiveSource) {
    var fastLiveGroove = rtBeat && rtBeat.tempoGap > 0 && rtBeat.tempoGap < (dj ? 0.48 : 0.52);
    var liveMinInterval = dj
      ? Math.max(0.255, Math.min(0.430, rtBeat.tempoGap ? rtBeat.tempoGap * 0.54 : 0.300))
      : Math.max(0.255, beatCam.realtimeMinInterval * (fastLiveGroove ? 0.62 : 0.72));
    if (time - beatCam.lastRealtimeAt < liveMinInterval && strength < (dj ? 0.66 : 0.68)) {
      beatCam.stats.liveBlocked++;
      return;
    }
    beatCam.lastRealtimeAt = time;
    if (mergeRealtimeBeatCamera(time, amp, {
      zoomAmp: zoomAmp, thetaAmp: thetaAmp, phiAmp: phiAmp, rollAmp: rollAmp, mode: mode,
      low: lowTone, body: bodyTone, snap: snapTone, dj: dj
    })) {
      beatCam.lastTriggerAt = Math.max(beatCam.lastTriggerAt, time);
      return;
    }
    for (var ei = beatCam.events.length - 1; ei >= 0; ei--) {
      var pending = beatCam.events[ei];
      if (pending.source === 'map' && pending.hit > time && pending.hit - time < beatCam.realtimeMergeWindow) {
        beatCam.events.splice(ei, 1);
      }
    }
  }
  if (isDjMapSource) {
    var djGap = time - beatCam.lastTriggerAt;
    var djMinGap = Math.max(0.255, Math.min(0.470, (beat && beat.step ? beat.step * 0.52 : 0.320)));
    if (djGap < djMinGap && strength < 0.86) return;
    beatCam.lastTriggerAt = time;
    beatCam.stats.map++;
  } else if (!isLiveSource) {
    var gap = time - beatCam.lastTriggerAt;
    var minGap = beatCam.minInterval;
    if (isMapSource && isPrimary) minGap *= 0.82;
    if (gap < minGap && strength < 0.88) return;
    beatCam.lastTriggerAt = time;
    beatCam.stats.map++;
  } else {
    beatCam.lastTriggerAt = Math.max(beatCam.lastTriggerAt, time);
    beatCam.stats.live++;
  }
  beatCam.events.push({
    start: isLiveSource ? nowT - attack * 0.42 : nowT + (time - nowT) - attack,
    hit: time,
    amp: amp,
    attack: attack,
    hold: hold,
    release: release,
    zoomAmp: zoomAmp,
    thetaAmp: thetaAmp,
    phiAmp: phiAmp,
    rollAmp: rollAmp,
    mode: mode,
    combo: combo,
    phase: idx * 2.399963 + (snapTone - lowTone) * 1.4,
    low: lowTone,
    body: bodyTone,
    snap: snapTone,
    mass: mass,
    source: source || 'map',
    dj: dj
  });
  var maxEvents = djMode.active ? 12 : 8;
  if (beatCam.events.length > maxEvents) beatCam.events.splice(0, beatCam.events.length - maxEvents);
}
function updateBeatCamera(dt) {
  var t = audio ? audio.currentTime : uniforms.uTime.value;
  if (!audio || audio.paused) {
    beatCam.punch *= Math.pow(0.08, dt);
    beatCam.thetaKick *= Math.pow(0.05, dt);
    beatCam.phiKick *= Math.pow(0.05, dt);
    beatCam.radiusKick *= Math.pow(0.05, dt);
    beatCam.rollKick *= Math.pow(0.05, dt);
    beatCam.events.length = 0;
    beatCam.prevAudioTime = t;
    return;
  }
  if (beatCam.prevAudioTime >= 0 && Math.abs(t - beatCam.prevAudioTime) > 0.55) {
    if (djMode.active) syncPodcastDjMapCursor(t, false);
    else syncBeatCameraToTime(t);
  }
  beatCam.prevAudioTime = t;

  var punch = 0;
  var thetaKick = 0;
  var phiKick = 0;
  var radiusKick = 0;
  var rollKick = 0;
  var leadEvent = null;
  var leadPunch = 0;
  var leadVal = 0;
  for (var i = beatCam.events.length - 1; i >= 0; i--) {
    var ev = beatCam.events[i];
    var attack = ev.attack || beatCam.attack;
    var hold = ev.hold || beatCam.hold;
    var release = ev.release || beatCam.release;
    var local = t - ev.start;
    var val = 0;
    if (local < 0) {
      val = 0;
    } else if (local < attack) {
      val = easeBeatCamera(local / attack);
    } else if (local < attack + hold) {
      val = 1;
    } else if (local < attack + hold + release) {
      var r = (local - attack - hold) / release;
      val = 1 - easeBeatCamera(r);
    } else {
      beatCam.events.splice(i, 1);
      continue;
    }
    var evPunch = val * ev.amp;
    punch = Math.max(punch, evPunch);
    if (evPunch > leadPunch) {
      leadEvent = ev;
      leadPunch = evPunch;
      leadVal = val;
    }
  }
  if (leadEvent) {
    var sign = Math.sin(leadEvent.phase) >= 0 ? 1 : -1;
    var snapFlick = 1.0 - Math.min(1, Math.max(0, leadVal - 0.25) / 0.75);
    var combo = leadEvent.combo || 'downbeat';
    if (combo === 'downbeat') {
      radiusKick = leadPunch * leadEvent.zoomAmp;
      phiKick = -leadPunch * 0.0032;
    } else if (combo === 'push') {
      radiusKick = leadPunch * leadEvent.zoomAmp * 0.72;
      phiKick = -leadPunch * 0.0014;
    } else if (combo === 'drop') {
      radiusKick = leadPunch * leadEvent.zoomAmp * 0.46;
      phiKick = leadPunch * leadEvent.phiAmp * 0.92;
    } else if (combo === 'rebound') {
      radiusKick = leadPunch * leadEvent.zoomAmp * 0.30;
      phiKick = -leadPunch * leadEvent.phiAmp * 0.22;
    } else if (combo === 'accent') {
      radiusKick = leadPunch * leadEvent.zoomAmp * 0.90;
      phiKick = -leadPunch * 0.0022;
      rollKick = sign * leadPunch * (leadEvent.rollAmp || 0) * (0.45 + snapFlick * 0.30);
    } else if (leadEvent.mode === 'deep') {
      radiusKick = leadPunch * leadEvent.zoomAmp;
      phiKick = -leadPunch * 0.003;
    }
    if (leadEvent.dj) {
      var djSide = sign * leadPunch * (leadEvent.thetaAmp || 0.0012) * (0.70 + (leadEvent.body || 0) * 0.65 + (leadEvent.snap || 0) * 0.35);
      thetaKick += djSide;
      if (leadEvent.mode === 'snap' || combo === 'accent') {
        rollKick += sign * leadPunch * (leadEvent.rollAmp || 0.003) * (0.52 + snapFlick * 0.34);
      }
      if (combo === 'downbeat') radiusKick *= 1.06;
      else if (combo === 'drop') phiKick *= 1.18;
      punch = Math.min(0.90, punch * (1.04 + (leadEvent.mass || 0) * 0.10));
    }
  }
  var djEase = djMode.active;
  beatCam.punch += (punch - beatCam.punch) * (punch > beatCam.punch ? (djEase ? 0.82 : 0.72) : (djEase ? 0.44 : 0.38));
  beatCam.thetaKick += (thetaKick - beatCam.thetaKick) * (Math.abs(thetaKick) > Math.abs(beatCam.thetaKick) ? (djEase ? 0.80 : 0.70) : (djEase ? 0.42 : 0.36));
  beatCam.phiKick += (phiKick - beatCam.phiKick) * (Math.abs(phiKick) > Math.abs(beatCam.phiKick) ? (djEase ? 0.80 : 0.70) : (djEase ? 0.42 : 0.36));
  beatCam.radiusKick += (radiusKick - beatCam.radiusKick) * (radiusKick > beatCam.radiusKick ? (djEase ? 0.82 : 0.72) : (djEase ? 0.40 : 0.34));
  beatCam.rollKick += (rollKick - beatCam.rollKick) * (Math.abs(rollKick) > Math.abs(beatCam.rollKick) ? (djEase ? 0.82 : 0.72) : (djEase ? 0.44 : 0.38));
}
function alignBeatCameraCursorToTime(t) {
  if (!currentBeatMap) return;
  var beats = currentBeatMap.cameraBeats || currentBeatMap.beats || currentBeatMap.kicks || [];
  beatCam.nextIdx = 0;
  while (beatCam.nextIdx < beats.length) {
    var bt = typeof beats[beatCam.nextIdx] === 'number' ? beats[beatCam.nextIdx] : beats[beatCam.nextIdx].time;
    if (bt >= t + beatCam.lookahead) break;
    beatCam.nextIdx++;
  }
}
function resetBeatCameraSync(t, options) {
  options = options || {};
  var preserveMomentum = !!options.preserveMomentum;
  beatCam.nextIdx = 0;
  beatCam.events.length = 0;
  if (!preserveMomentum) beatCam.punch = 0;
  beatCam.lastTriggerAt = -10;
  beatCam.lastRealtimeAt = -10;
  if (!preserveMomentum) {
    beatCam.thetaKick = 0;
    beatCam.phiKick = 0;
    beatCam.radiusKick = 0;
    beatCam.rollKick = 0;
  }
  beatCam.prevAudioTime = isFinite(t) ? t : -1;
  if (!preserveMomentum) camPunch = 0;
  beatCam.stats.map = 0;
  beatCam.stats.live = 0;
  beatCam.stats.merged = 0;
  beatCam.stats.liveBlocked = 0;
  if (!preserveMomentum) {
    liveCamAvg = 0;
    liveCamPeak = 0.28;
    liveCamLastRaw = 0;
  }
  resetRealtimeBeatEngine();
}
function resetRealtimeBeatEngine() {
  rtBeat.subFast = rtBeat.subSlow = rtBeat.lowFast = rtBeat.lowSlow = 0;
  rtBeat.bodyFast = rtBeat.bodySlow = rtBeat.vocalFast = rtBeat.vocalSlow = rtBeat.snapFast = rtBeat.snapSlow = 0;
  rtBeat.prevSub = rtBeat.prevLow = rtBeat.prevBody = rtBeat.prevVocal = rtBeat.prevSnap = rtBeat.prevRms = 0;
  rtBeat.onsetAvg = 0.012;
  rtBeat.onsetPeak = 0.060;
  rtBeat.subPeak = 0.14;
  rtBeat.lowPeak = 0.18;
  rtBeat.bodyPeak = 0.16;
  rtBeat.vocalPeak = 0.16;
  rtBeat.snapPeak = 0.14;
  rtBeat.lastHitAt = -10;
  rtBeat.tempoGap = 0;
  rtBeat.tempoConfidence = 0;
  rtBeat.beatCount = 0;
  rtBeat.primedFrames = 0;
  rtBeat.warmupUntil = (audio && isFinite(audio.currentTime) ? audio.currentTime : 0) + (djMode.active ? 0.24 : 0.48);
  rtBeat.pulse = 0;
  rtBeat.score = 0;
  rtBeat.stats.hits = 0;
  rtBeat.stats.blocked = 0;
  rtBeat.stats.assisted = 0;
  rtBeat.stats.strong = 0;
  rtBeat.stats.rejected = 0;
}
function applyCinemaProfileFromBeatMap(map) {
  if (!map || !map.duration) return;
  var events = (map.cameraBeats || map.beats || []).filter(function (b) { return b && typeof b !== 'number' && b.camera !== false; });
  if (!events.length) return;
  var sumImpact = 0, sumLow = 0, primary = 0;
  events.forEach(function (b) {
    sumImpact += Math.max(b.impact || 0, b.strength || 0);
    sumLow += b.low || 0;
    if (b.primary !== false) primary++;
  });
  var avgImpact = sumImpact / events.length;
  var avgLow = sumLow / events.length;
  var density = events.length / Math.max(20, map.duration);
  cinemaTrackProfile.density = density;
  var target = 0.44 + clamp01((avgImpact - 0.20) / 0.55) * 0.38 + clamp01((avgLow - 0.24) / 0.48) * 0.18 + clamp01((density - 0.45) / 1.65) * 0.20 + clamp01(primary / Math.max(1, events.length)) * 0.08;
  target *= cinemaTrackProfile.nameHint || 1;
  target = clampRange(target, 0.28, 1.12);
  cinemaTrackProfile.target = target;
  cinemaTrackProfile.scale += (target - cinemaTrackProfile.scale) * (target < cinemaTrackProfile.scale ? 0.55 : 0.22);
}
function cinemaTrackNameHint(song) {
  var label = ((song && song.name) || '') + ' ' + ((song && song.artist) || '');
  label = label.toLowerCase().replace(/\s+/g, '');
  if (/after17/.test(label)) return 0.46;
  if (/joey/.test(label)) return 1.08;
  return 1.0;
}
function resetCinemaTrackProfile(song) {
  var isDj = isPodcastSong(song);
  cinemaTrackProfile.scale = isDj ? 1.08 : 1.0;
  cinemaTrackProfile.target = isDj ? 1.10 : 1.0;
  cinemaTrackProfile.nameHint = isDj ? 1.12 : cinemaTrackNameHint(song);
  cinemaTrackProfile.frames = 0;
  cinemaTrackProfile.energyAvg = 0;
  cinemaTrackProfile.lowAvg = 0;
  cinemaTrackProfile.vocalAvg = 0;
  cinemaTrackProfile.melodyAvg = 0;
  cinemaTrackProfile.punchPeak = 0.10;
  cinemaTrackProfile.density = 0;
}
function updateCinemaTrackProfile(sample) {
  if (!sample) return;
  var p = cinemaTrackProfile;
  p.frames++;
  function follow(cur, next, k) { return cur + (next - cur) * k; }
  var early = p.frames < 360;
  var k = early ? 0.020 : 0.006;
  p.energyAvg = follow(p.energyAvg, clamp01(sample.energy), k);
  p.lowAvg = follow(p.lowAvg, clamp01(sample.low), k);
  p.vocalAvg = follow(p.vocalAvg, clamp01(sample.vocal), k * 0.8);
  p.melodyAvg = follow(p.melodyAvg, clamp01(sample.melody), k * 0.8);
  var punchRaw = clamp01((sample.lowOnset || 0) * 2.4 + (sample.energyOnset || 0) * 1.5 + sample.low * 0.16);
  p.punchPeak = Math.max(0.10, p.punchPeak * 0.9975, punchRaw);
  var lowDrive = clamp01((p.lowAvg - 0.20) / 0.42);
  var loudDrive = clamp01((p.energyAvg - 0.18) / 0.40);
  var punchDrive = clamp01((p.punchPeak - 0.13) / 0.36);
  var vocalSoft = clamp01((p.vocalAvg * 0.72 + p.melodyAvg * 0.42 - p.lowAvg * 0.34 - 0.08) / 0.42);
  var quietSoft = clamp01((0.24 - p.energyAvg) / 0.18);
  var target = djMode.active
    ? 0.72 + lowDrive * 0.34 + loudDrive * 0.18 + punchDrive * 0.42 - vocalSoft * 0.12 - quietSoft * 0.06
    : 0.54 + lowDrive * 0.28 + loudDrive * 0.22 + punchDrive * 0.34 - vocalSoft * 0.34 - quietSoft * 0.18;
  if (p.density) target += clamp01((p.density - 0.55) / 1.6) * 0.14;
  target *= p.nameHint || 1;
  target = clampRange(target, djMode.active ? 0.68 : 0.28, djMode.active ? 1.26 : 1.12);
  p.target = target;
  p.scale += (target - p.scale) * (target > p.scale ? (djMode.active ? 0.045 : 0.030) : (djMode.active ? 0.030 : 0.045));
}
 function syncPodcastDjMapCursor(t, preserveVisualState) {
  t = isFinite(t) ? t : 0;
  djBeatMapNextIdx = 0;
  djBeatPulseNextIdx = 0;
  if (currentDjBeatMap) {
    var beatEvents = currentDjBeatMap.cameraBeats || currentDjBeatMap.beats || currentDjBeatMap.kicks || [];
    var camSyncTime = Math.max(0, t - 0.025);
    while (djBeatMapNextIdx < beatEvents.length && beatEventTime(beatEvents[djBeatMapNextIdx]) < camSyncTime) djBeatMapNextIdx++;
    var pulseEvents = currentDjBeatMap.pulseBeats || currentDjBeatMap.kicks || [];
    var pulseSyncTime = Math.max(0, t - 0.035);
    while (djBeatPulseNextIdx < pulseEvents.length && beatEventTime(pulseEvents[djBeatPulseNextIdx]) < pulseSyncTime) djBeatPulseNextIdx++;
  }
  if (!preserveVisualState) resetBeatCameraSync(t);
}
 function syncBeatMapPlaybackCursor(t, preserveVisualState) {
  if (djMode.active) {
    syncPodcastDjMapCursor(t, preserveVisualState);
    return;
  }
  t = isFinite(t) ? t : 0;
  beatMapNextIdx = 0;
  var pulseEvents = currentBeatMap && (currentBeatMap.pulseBeats || currentBeatMap.kicks);
  if (pulseEvents) {
    while (beatMapNextIdx < pulseEvents.length && beatEventTime(pulseEvents[beatMapNextIdx]) < t) beatMapNextIdx++;
  }
  if (preserveVisualState) alignBeatCameraCursorToTime(t);
  else syncBeatCameraToTime(t);
}
 function triggerScheduledBeat(beat) {
  var strength = typeof beat === 'number' ? 0.42 : Math.max(0, Math.min(1, beat && beat.strength != null ? beat.strength : 0.42));
  var impact = typeof beat === 'number' ? strength : Math.max(0, Math.min(1, beat && beat.impact != null ? beat.impact : strength));
  if (impact < 0.18 && strength < 0.52) return;
  if ((cinemaTrackProfile.scale || 1) < 0.52 && impact < 0.46 && strength < 0.74) return;
  var body = typeof beat === 'number' ? 0 : Math.max(0, Math.min(1, beat && beat.body != null ? beat.body : 0));
  var combo = typeof beat === 'number' ? null : beat && beat.combo;
  var comboLift = combo === 'downbeat' ? 0.08 : (combo === 'drop' ? 0.04 : 0);
  var dynScale = cameraDynamicsScale(0.88 + impact * 0.16);
  var djPulse = beat && beat.dj;
  var pulse = (0.14 + strength * 0.46 + impact * 0.18 + body * 0.08 + comboLift) * dynScale;
  if (djPulse) pulse = (0.12 + strength * 0.50 + impact * 0.28 + comboLift * 0.70) * clampRange(dynScale, 0.78, 1.18);
  pulse = Math.min(djPulse ? 0.92 : 0.78, pulse);
  scheduledBeatPulse = Math.max(scheduledBeatPulse, pulse);
  scheduledBeatFlag = true;
}
 function tickFullBeatMap() {
  if (djMode.active) return;
  if (!currentBeatMap || !audio || audio.paused) return;
  var t = audio.currentTime;
  var beatEvents = currentBeatMap.cameraBeats || currentBeatMap.beats || currentBeatMap.kicks || [];
  var pulseEvents = currentBeatMap.pulseBeats || currentBeatMap.kicks || [];
  var gridTimingLocked = currentBeatMap.tempoSource === 'music-tempo' && beatEvents.length >= 4;
  var liveFreshWindow = Math.max(0.50, rtBeat.tempoGap ? rtBeat.tempoGap * 1.18 : 0.50);
  var realtimeHasLock = rtBeat.lastHitAt > 0 && (t - rtBeat.lastHitAt) < liveFreshWindow;
  while (beatCam.nextIdx < beatEvents.length) {
    var beat = beatEvents[beatCam.nextIdx];
    var beatTime = typeof beat === 'number' ? beat : beat.time;
    if (beatTime > t + beatCam.lookahead) break;
    if (gridTimingLocked || !realtimeHasLock) scheduleBeatCamera(beat, 'map');
    beatCam.nextIdx++;
  }
  while (beatMapNextIdx < pulseEvents.length && beatEventTime(pulseEvents[beatMapNextIdx]) <= t) {
    // 触发预演冲击
    if (gridTimingLocked || !realtimeHasLock) triggerScheduledBeat(pulseEvents[beatMapNextIdx]);
    beatMapNextIdx++;
  }
}
 function tickFullDjBeatMap() {
  if (!djMode.active || !currentDjBeatMap || !audio || audio.paused) return;
  var t = audio.currentTime || 0;
  if (currentDjBeatMap.partialUntilSec && t > currentDjBeatMap.partialUntilSec + beatCam.lookahead) return;
  var beatEvents = currentDjBeatMap.cameraBeats || currentDjBeatMap.beats || currentDjBeatMap.kicks || [];
  var pulseEvents = currentDjBeatMap.pulseBeats || currentDjBeatMap.kicks || [];
  while (djBeatMapNextIdx < beatEvents.length) {
    var beat = beatEvents[djBeatMapNextIdx];
    var beatTime = beatEventTime(beat);
    if (beatTime > t + beatCam.lookahead) break;
    scheduleBeatCamera(beat, 'djmap');
    djBeatMapNextIdx++;
  }
  while (djBeatPulseNextIdx < pulseEvents.length && beatEventTime(pulseEvents[djBeatPulseNextIdx]) <= t) {
    triggerScheduledBeat(pulseEvents[djBeatPulseNextIdx]);
    djBeatPulseNextIdx++;
  }
}
 function syncBeatCameraToTime(t){resetBeatCameraSync(t);alignBeatCameraCursorToTime(t);}
 function tickBeatMap() {
  if (djMode.active) return;
  if (!currentBeatMap || !audio || audio.paused) return;
  var t = audio.currentTime;
  var beatEvents = currentBeatMap.cameraBeats || currentBeatMap.beats || currentBeatMap.kicks || [];
  var pulseEvents = currentBeatMap.pulseBeats || currentBeatMap.kicks || [];
  var gridTimingLocked = currentBeatMap.tempoSource === 'music-tempo' && beatEvents.length >= 4;
  var liveFreshWindow = Math.max(0.50, rtBeat.tempoGap ? rtBeat.tempoGap * 1.18 : 0.50);
  var realtimeHasLock = rtBeat.lastHitAt > 0 && (t - rtBeat.lastHitAt) < liveFreshWindow;
  while (beatCam.nextIdx < beatEvents.length) {
    var beat = beatEvents[beatCam.nextIdx];
    var beatTime = typeof beat === 'number' ? beat : beat.time;
    if (beatTime > t + beatCam.lookahead) break;
    if (gridTimingLocked || !realtimeHasLock) scheduleBeatCamera(beat, 'map');
    beatCam.nextIdx++;
  }
}
 function tickPodcastDjBeatMap() {
  if (!djMode.active || !currentDjBeatMap || !audio || audio.paused) return;
  var t = audio.currentTime || 0;
  if (currentDjBeatMap.partialUntilSec && t > currentDjBeatMap.partialUntilSec + beatCam.lookahead) return;
  var beatEvents = currentDjBeatMap.cameraBeats || currentDjBeatMap.beats || currentDjBeatMap.kicks || [];
  var pulseEvents = currentDjBeatMap.pulseBeats || currentDjBeatMap.kicks || [];
  while (djBeatMapNextIdx < beatEvents.length) {
    var beat = beatEvents[djBeatMapNextIdx];
    var beatTime = beatEventTime(beat);
    if (beatTime > t + beatCam.lookahead) break;
    scheduleBeatCamera(beat, 'djmap');
    djBeatMapNextIdx++;
  }
}
 function updateCinema(dt) {
  cinemaT += dt;
  updateBeatCamera(dt);
  if (!fx.cinema) {
    orbit.cineTheta *= 0.95;
    orbit.cinePhi *= 0.95;
    orbit.cineRadius *= 0.95;
    return;
  }
  var damp = orbit.rotating ? 0.25 : 1.0;
  // v8: 振幅减半, 周期更长 (更优雅)
  var dj = djMode.active;
  var shake = clampRange(Number(fx.cinemaShake) || 0, 0, 1.8);
  var beatDamp = (orbit.focus.active ? (dj ? 0.66 : 0.55) : (dj ? 1.12 : 1.0)) * shake;
  var idleDamp = damp * (dj ? 0.72 : 1.0) * shake;
  orbit.cineTheta = Math.sin(cinemaT * 0.08) * 0.012 * idleDamp + beatCam.thetaKick * beatDamp;
  orbit.cinePhi = Math.sin(cinemaT * 0.06 + 1.0) * 0.010 * idleDamp + beatCam.phiKick * beatDamp;
  orbit.cineRadius = Math.sin(cinemaT * 0.04 + 2.0) * 0.080 * idleDamp - beatCam.radiusKick * beatDamp * (dj ? 1.22 : 1.18);
}
 function reset(t){syncBeatMapPlaybackCursor(t,false);scheduledBeatPulse=0;scheduledBeatFlag=false;lastLiveEvent=null;}
 function prepare(ctx){
 audio.currentTime=Math.max(0,Number(ctx.time)||0);audio.paused=!ctx.playing;
 fx={cinema:ctx.enabled,cinemaShake:ctx.shake};djMode.active=ctx.mode==='dj';orbit.rotating=!!ctx.dragging;orbit.focus.active=!!ctx.focused;
 currentBeatMap=djMode.active?null:ctx.map;currentDjBeatMap=djMode.active?ctx.map:null;
 const changed=lastSession!==ctx.session||lastMap!==ctx.map||lastMode!==djMode.active;
 if(changed){cinemaDynamics.avg=0;cinemaDynamics.lowAvg=0;cinemaDynamics.peak=.30;cinemaDynamics.scale=.82;resetCinemaTrackProfile(ctx.song||{});lastAudioSample=null;orbit.cineTheta=orbit.cinePhi=orbit.cineRadius=0;reset(audio.currentTime);applyCinemaProfileFromBeatMap(ctx.map);}
 else if((ctx.playing&&!lastPlaying)||Math.abs(audio.currentTime-lastPreparedTime)>.55||audio.currentTime<lastPreparedTime-.05)reset(audio.currentTime);
 lastSession=ctx.session;lastMap=ctx.map;lastMode=djMode.active;lastPlaying=ctx.playing;lastPreparedTime=audio.currentTime;
 }
 function acceptLive(beat){if(!audio.paused&&beat?.hit&&beat!==lastLiveEvent){scheduleBeatCamera(beat,'live');lastLiveEvent=beat;}}
 return {sample(ctx){
 prepare(ctx);
 if(audio.paused)return {pulse:0,onset:false};
 rtBeat.lastHitAt=ctx.realtime.lastHitAt;rtBeat.tempoGap=ctx.realtime.tempoGap;rtBeat.tempoConfidence=ctx.realtime.tempoConfidence;
 acceptLive(ctx.liveBeat);
 tickFullDjBeatMap();tickFullBeatMap();
 const value={pulse:scheduledBeatPulse,onset:scheduledBeatFlag};scheduledBeatFlag=false;
 scheduledBeatPulse*=Math.pow(0.32,ctx.dt);
 return value;
 },step(ctx){
 prepare(ctx);
 if(ctx.audioSample)rtBeat.tempoConfidence=ctx.audioSample.tempoConfidence||0;
 acceptLive(ctx.liveBeat);
 if(djMode.active)tickPodcastDjBeatMap();else tickBeatMap();
 if(ctx.audioSample){if(ctx.playing&&ctx.audioSample.id!==lastAudioSample){updateCinemaDynamics(ctx.audioSample.energy,ctx.audioSample.low);updateCinemaTrackProfile(ctx.audioSample.profile);lastAudioSample=ctx.audioSample.id;}}else updateCinemaDynamics(ctx.energy||0,ctx.low||0);
 updateCinema(Math.max(0,Math.min(.1,ctx.dt)));
 return {punch:beatCam.punch,thetaKick:beatCam.thetaKick,phiKick:beatCam.phiKick,radiusKick:beatCam.radiusKick,rollKick:beatCam.rollKick,theta:orbit.cineTheta,phi:orbit.cinePhi,radius:orbit.cineRadius,eventCount:beatCam.events.length,sectionEnergy:djMode.sectionEnergy,sectionChange:djMode.sectionChange,profileScale:cinemaTrackProfile.scale,profileFrames:cinemaTrackProfile.frames};
 }};
}
export function createRealtimeBeatDetector(){
 const rtBeat={
  subFast: 0, subSlow: 0, lowFast: 0, lowSlow: 0,
  bodyFast: 0, bodySlow: 0, vocalFast: 0, vocalSlow: 0, snapFast: 0, snapSlow: 0,
  prevSub: 0, prevLow: 0, prevBody: 0, prevVocal: 0, prevSnap: 0, prevRms: 0,
  onsetAvg: 0.012, onsetPeak: 0.060,
  subPeak: 0.14, lowPeak: 0.18, bodyPeak: 0.16, vocalPeak: 0.16, snapPeak: 0.14,
  lastHitAt: -10,
  tempoGap: 0,
  tempoConfidence: 0,
  beatCount: 0,
  primedFrames: 0,
  warmupUntil: 0,
  pulse: 0,
  score: 0,
  stats: { hits: 0, blocked: 0, assisted: 0, strong: 0, rejected: 0 }
},djMode={
  active: false,
  songKey: '',
  startedAt: 0,
  lastNoticeAt: -100000,
  tempoGap: 0,
  tempoConfidence: 0,
  sectionEnergy: 0,
  sectionLow: 0,
  sectionChange: 0,
  visualPulse: 0,
  lastBeatAt: -10
},beatCam={
  nextIdx: 0,
  events: [],
  punch: 0,
  lookahead: 0.075,
  lastTriggerAt: -10,
  lastRealtimeAt: -10,
  minInterval: 0.500,
  fallbackMinInterval: 0.320,
  realtimeMinInterval: 0.460,
  realtimeMergeWindow: 0.135,
  attack: 0.028,
  hold: 0.030,
  release: 0.185,
  thetaKick: 0,
  phiKick: 0,
  radiusKick: 0,
  rollKick: 0,
  prevAudioTime: -1,
  stats: { map: 0, live: 0, merged: 0, liveBlocked: 0 }
};
 const audio={currentTime:0,paused:true},audioCtx={sampleRate:44100},beatAnalyser={fftSize:2048};
 let beatFrequencyData=new Uint8Array(0),liveRms=0,sonicCamera=null,lastTime=null,lastMode=false;
 const clamp01=value=>Math.max(0,Math.min(1,value));
 function readSonicRealtimeCameraSample(){return sonicCamera;}
 const beatBandRangeCache=Object.create(null);
 function beatBandRms(data, sampleRate, fftSize, hz0, hz1) {
  var binHz = sampleRate / fftSize;
  var cacheKey = data.length + '|' + sampleRate + '|' + fftSize + '|' + hz0 + '|' + hz1;
  var range = beatBandRangeCache[cacheKey];
  if (!range) {
    range = {
      a: Math.max(1, Math.floor(hz0 / binHz)),
      b: Math.min(data.length - 1, Math.ceil(hz1 / binHz))
    };
    beatBandRangeCache[cacheKey] = range;
  }
  var a = range.a;
  var b = range.b;
  var span = Math.max(1, b - a + 1);
  var stride = span > 72 && typeof runtimeAnalysisStride === 'function'
    ? runtimeAnalysisStride('wide-band', span)
    : 1;
  var sum = 0, count = 0;
  for (var i = a; i <= b; i += stride) {
    var v = data[i] / 255;
    sum += v * v;
    count++;
  }
  return count ? Math.sqrt(sum / count) : 0;
}
 function resetRealtimeBeatEngine() {
  rtBeat.subFast = rtBeat.subSlow = rtBeat.lowFast = rtBeat.lowSlow = 0;
  rtBeat.bodyFast = rtBeat.bodySlow = rtBeat.vocalFast = rtBeat.vocalSlow = rtBeat.snapFast = rtBeat.snapSlow = 0;
  rtBeat.prevSub = rtBeat.prevLow = rtBeat.prevBody = rtBeat.prevVocal = rtBeat.prevSnap = rtBeat.prevRms = 0;
  rtBeat.onsetAvg = 0.012;
  rtBeat.onsetPeak = 0.060;
  rtBeat.subPeak = 0.14;
  rtBeat.lowPeak = 0.18;
  rtBeat.bodyPeak = 0.16;
  rtBeat.vocalPeak = 0.16;
  rtBeat.snapPeak = 0.14;
  rtBeat.lastHitAt = -10;
  rtBeat.tempoGap = 0;
  rtBeat.tempoConfidence = 0;
  rtBeat.beatCount = 0;
  rtBeat.primedFrames = 0;
  rtBeat.warmupUntil = (audio && isFinite(audio.currentTime) ? audio.currentTime : 0) + (djMode.active ? 0.24 : 0.48);
  rtBeat.pulse = 0;
  rtBeat.score = 0;
  rtBeat.stats.hits = 0;
  rtBeat.stats.blocked = 0;
  rtBeat.stats.assisted = 0;
  rtBeat.stats.strong = 0;
  rtBeat.stats.rejected = 0;
}
 function processRealtimeBeatEngine(dt) {
  if (!beatAnalyser || !audioCtx || !audio || audio.paused) return null;
  dt = Math.max(0.001, Math.min(0.080, dt || 0.016));
  var dj = djMode.active;
  var sr = audioCtx.sampleRate || 44100;
  var sub = beatBandRms(beatFrequencyData, sr, beatAnalyser.fftSize, 38, 74);
  var kick = beatBandRms(beatFrequencyData, sr, beatAnalyser.fftSize, 52, 165);
  var body = beatBandRms(beatFrequencyData, sr, beatAnalyser.fftSize, 165, 420);
  var vocal = beatBandRms(beatFrequencyData, sr, beatAnalyser.fftSize, 420, 2600);
  var snap = beatBandRms(beatFrequencyData, sr, beatAnalyser.fftSize, 1800, 9200);
  var low = Math.min(1, kick * 0.86 + sub * 0.42);
  var rms = liveRms;

  function follow(cur, next, upTau, downTau) {
    var tau = next > cur ? upTau : downTau;
    return cur + (next - cur) * (1 - Math.exp(-dt / Math.max(0.001, tau)));
  }
  var fastMul = dj ? 0.86 : 1;
  var downMul = dj ? 0.94 : 1;
  var slowMul = dj ? 1.06 : 1;
  rtBeat.subFast = follow(rtBeat.subFast, sub, 0.018 * fastMul, 0.064 * downMul);
  rtBeat.subSlow = follow(rtBeat.subSlow, sub, 0.320 * slowMul, 0.520 * slowMul);
  rtBeat.lowFast = follow(rtBeat.lowFast, low, 0.016 * fastMul, 0.070 * downMul);
  rtBeat.lowSlow = follow(rtBeat.lowSlow, low, 0.300 * slowMul, 0.540 * slowMul);
  rtBeat.bodyFast = follow(rtBeat.bodyFast, body, 0.020 * fastMul, 0.082 * downMul);
  rtBeat.bodySlow = follow(rtBeat.bodySlow, body, 0.360 * slowMul, 0.600 * slowMul);
  rtBeat.vocalFast = follow(rtBeat.vocalFast, vocal, 0.026 * fastMul, 0.090 * downMul);
  rtBeat.vocalSlow = follow(rtBeat.vocalSlow, vocal, 0.340 * slowMul, 0.580 * slowMul);
  rtBeat.snapFast = follow(rtBeat.snapFast, snap, 0.012 * fastMul, 0.060 * downMul);
  rtBeat.snapSlow = follow(rtBeat.snapSlow, snap, 0.300 * slowMul, 0.520 * slowMul);

  var peakDecay = dj ? 0.988 : 0.990;
  rtBeat.subPeak = Math.max(rtBeat.subPeak * Math.pow(peakDecay, dt * 60), sub, 0.045);
  rtBeat.lowPeak = Math.max(rtBeat.lowPeak * Math.pow(dj ? 0.987 : 0.989, dt * 60), low, 0.060);
  rtBeat.bodyPeak = Math.max(rtBeat.bodyPeak * Math.pow(peakDecay, dt * 60), body, 0.040);
  rtBeat.vocalPeak = Math.max(rtBeat.vocalPeak * Math.pow(peakDecay, dt * 60), vocal, 0.040);
  rtBeat.snapPeak = Math.max(rtBeat.snapPeak * Math.pow(peakDecay, dt * 60), snap, 0.035);

  var subFlux = Math.max(0, sub - rtBeat.prevSub);
  var lowFlux = Math.max(0, low - rtBeat.prevLow);
  var bodyFlux = Math.max(0, body - rtBeat.prevBody);
  var vocalFlux = Math.max(0, vocal - rtBeat.prevVocal);
  var snapFlux = Math.max(0, snap - rtBeat.prevSnap);
  var rmsFlux = Math.max(0, rms - rtBeat.prevRms);
  var subRise = Math.max(0, rtBeat.subFast - rtBeat.subSlow);
  var lowRise = Math.max(0, rtBeat.lowFast - rtBeat.lowSlow);
  var bodyRise = Math.max(0, rtBeat.bodyFast - rtBeat.bodySlow);
  var vocalRise = Math.max(0, rtBeat.vocalFast - rtBeat.vocalSlow);
  var snapRise = Math.max(0, rtBeat.snapFast - rtBeat.snapSlow);
  var drumOnset = subRise * 0.88 + subFlux * 0.66 + lowRise * 1.62 + lowFlux * 1.34;
  var musicalOnset = bodyRise * 0.34 + bodyFlux * 0.24 + vocalRise * 0.52 + vocalFlux * 0.36 + snapRise * 0.08 + snapFlux * 0.06 + rmsFlux * 0.20;
  var onset = dj ? drumOnset * 1.05 + musicalOnset * 0.07 : drumOnset + musicalOnset * 0.16;

  var avgTau = onset > rtBeat.onsetAvg ? (dj ? 0.88 : 1.10) : (dj ? 0.30 : 0.34);
  rtBeat.onsetAvg = follow(rtBeat.onsetAvg, onset, avgTau, avgTau);
  rtBeat.onsetPeak = Math.max(rtBeat.onsetPeak * Math.pow(dj ? 0.986 : 0.988, dt * 60), onset, 0.032);
  var floor = rtBeat.onsetAvg * (dj ? 0.88 : 0.84);
  var score = clamp01((onset - floor) / Math.max(dj ? 0.013 : 0.014, rtBeat.onsetPeak - floor));
  var subNorm = clamp01(sub / Math.max(0.045, rtBeat.subPeak * (dj ? 0.72 : 0.70)));
  var lowNorm = clamp01(low / Math.max(0.060, rtBeat.lowPeak * (dj ? 0.74 : 0.72)));
  var bodyNorm = clamp01(body / Math.max(0.045, rtBeat.bodyPeak * (dj ? 0.74 : 0.72)));
  var vocalNorm = clamp01(vocal / Math.max(0.045, rtBeat.vocalPeak * 0.72));
  var snapNorm = clamp01(snap / Math.max(0.040, rtBeat.snapPeak * (dj ? 0.78 : 0.72)));
  var nowT = audio.currentTime || 0;
  rtBeat.primedFrames++;
  var warmingUp = nowT < rtBeat.warmupUntil || rtBeat.primedFrames < (dj ? 5 : 10);
  var gapFromLast = nowT - rtBeat.lastHitAt;
  var expectedGap = rtBeat.tempoGap > 0 ? rtBeat.tempoGap : 0;
  var phaseErr = expectedGap > 0 ? Math.abs(gapFromLast - expectedGap) : 99;
  var phaseWindow = expectedGap > 0 ? Math.max(dj ? 0.055 : 0.055, Math.min(dj ? 0.105 : 0.105, expectedGap * (dj ? 0.16 : 0.16))) : 0;
  var tempoDue = expectedGap > 0 && gapFromLast > expectedGap - phaseWindow && gapFromLast < expectedGap + phaseWindow;
  var lowPresence = Math.max(lowNorm, subNorm * 0.74);
  var lowAttack = lowRise + lowFlux * 0.72 + subRise * 0.58 + subFlux * 0.40;
  var lowDominance = low / Math.max(0.001, vocal * 0.84 + body * 0.36 + snap * 0.10);
  var lowFluxDominance = (lowFlux + subFlux * 0.58) / Math.max(0.001, vocalFlux * 0.72 + bodyFlux * 0.42 + snapFlux * 0.16);
  var sonicCamera = readSonicRealtimeCameraSample();
  var sonicKickAssist = false;
  if (sonicCamera) {
    lowPresence = Math.max(lowPresence, sonicCamera.lowPresence);
    lowAttack = Math.max(lowAttack, sonicCamera.lowAttack, lowAttack + sonicCamera.lowAttack * 0.35);
    score = Math.max(score, sonicCamera.score);
    lowDominance = Math.max(lowDominance, sonicCamera.lowDominance);
    lowFluxDominance = Math.max(lowFluxDominance, sonicCamera.lowFluxDominance);
    sonicKickAssist = sonicCamera.score > 0.44 && sonicCamera.lowPresence > 0.42 && sonicCamera.lowDominance > 0.96;
  }
  var voiceMask = dj
    ? (vocalNorm > 0.64 && lowDominance < 0.88 && lowFluxDominance < 1.02 && subNorm < 0.50 && !sonicKickAssist)
    : (vocalNorm > 0.60 && lowDominance < 0.80 && lowFluxDominance < 1.04 && !sonicKickAssist);
  var fastGroove = rtBeat.tempoGap > 0 && rtBeat.tempoGap < (dj ? 0.48 : 0.52);
  var drumGate = lowPresence > (dj ? 0.38 : 0.34) && lowAttack > Math.max(dj ? 0.012 : 0.011, rtBeat.onsetAvg * (dj ? 0.30 : 0.26)) && !voiceMask;
  drumGate = drumGate && (lowDominance > (dj ? 0.78 : 0.64) || lowFluxDominance > (dj ? 1.04 : 0.92) || subNorm > (dj ? 0.54 : 0.48) || sonicKickAssist);
  var strongTransient = drumGate && score > (dj ? 0.48 : 0.46) && (drumOnset > rtBeat.onsetAvg * (dj ? 0.72 : 0.66) || sonicKickAssist);
  var kickTransient = drumGate && score > (dj ? 0.36 : 0.34) && lowAttack > Math.max(dj ? 0.015 : 0.014, rtBeat.onsetAvg * (dj ? 0.40 : 0.34));
  var fastTransient = drumGate && (fastGroove || sonicKickAssist) && score > (dj ? 0.34 : 0.32) && lowPresence > (dj ? 0.42 : 0.38);
  var tempoAssist = tempoDue && rtBeat.tempoConfidence > (dj ? 0.34 : 0.34) && drumGate && lowPresence > (dj ? 0.42 : 0.36) && score > (dj ? 0.24 : 0.18) && lowAttack > Math.max(0.012, rtBeat.onsetAvg * (dj ? 0.34 : 0.26));
  var candidateHit = strongTransient || kickTransient || fastTransient || tempoAssist;
  if (warmingUp && !sonicKickAssist) candidateHit = false;
  var hasTempoLock = expectedGap >= (dj ? 0.32 : 0.42) && expectedGap <= (dj ? 0.92 : 0.88) && rtBeat.tempoConfidence > (dj ? 0.36 : 0.38);
  var lockedWindow = hasTempoLock ? Math.max(dj ? 0.062 : 0.070, Math.min(dj ? 0.118 : 0.110, expectedGap * (dj ? 0.17 : 0.16))) : 0;
  var gapRaw = nowT - rtBeat.lastHitAt;
  var rhythmAccept = false;
  if (candidateHit) {
    if (rtBeat.lastHitAt < 0) {
      rhythmAccept = (strongTransient || sonicKickAssist) && score > (dj ? 0.50 : 0.50) && lowPresence > (dj ? 0.44 : 0.40);
    } else if (hasTempoLock) {
      var oneBeatErr = Math.abs(gapRaw - expectedGap);
      var twoBeatErr = Math.abs(gapRaw - expectedGap * 2);
      rhythmAccept = oneBeatErr <= lockedWindow && (kickTransient || strongTransient || fastTransient);
      rhythmAccept = rhythmAccept || (twoBeatErr <= lockedWindow * 1.35 && strongTransient && score > (dj ? 0.54 : 0.58));
      rhythmAccept = rhythmAccept || (gapRaw > expectedGap * 1.20 && (strongTransient || fastTransient) && lowPresence > (dj ? 0.44 : 0.38));
      if (dj) {
        rhythmAccept = rhythmAccept || (gapRaw > expectedGap * 1.24 && strongTransient && score > 0.56 && lowDominance > 0.92);
      }
    } else {
      var looseRealtimeMin = dj ? 0.285 : Math.max(0.255, beatCam.realtimeMinInterval * 0.72);
      rhythmAccept = gapRaw >= looseRealtimeMin && (strongTransient || (kickTransient && score > (dj ? 0.42 : 0.40)) || fastTransient) && score > (dj ? 0.46 : 0.42) && lowPresence > (dj ? 0.44 : 0.38);
    }
  }
  var hit = candidateHit && rhythmAccept;
  if (!hit && (candidateHit || score > 0.42 || vocalNorm > 0.62 || bodyNorm > 0.54)) rtBeat.stats.rejected++;
  var minGap = hasTempoLock
    ? Math.max(dj ? 0.255 : 0.255, Math.min(dj ? 0.430 : 0.460, expectedGap * (dj ? 0.54 : 0.56)))
    : (dj ? 0.285 : Math.max(0.255, beatCam.realtimeMinInterval * 0.72));
  if (hit && gapRaw < minGap) {
    if ((fastTransient || sonicKickAssist) && gapRaw > minGap * 0.78 && score > (dj ? 0.42 : 0.40) && lowPresence > (dj ? 0.44 : 0.38)) {
      hit = true;
    } else {
      rtBeat.stats.blocked++;
      hit = false;
    }
  }

  rtBeat.prevSub = sub;
  rtBeat.prevLow = low;
  rtBeat.prevBody = body;
  rtBeat.prevVocal = vocal;
  rtBeat.prevSnap = snap;
  rtBeat.prevRms = rms;
  rtBeat.score = score;
  rtBeat.pulse *= Math.pow(dj ? 0.24 : 0.18, dt);
  rtBeat.tempoConfidence *= Math.pow(dj ? 0.992 : 0.996, dt * 60);

  if (!hit) {
    if (dj) {
      djMode.tempoGap = rtBeat.tempoGap;
      djMode.tempoConfidence = rtBeat.tempoConfidence;
    }
    return { hit: false, score: score, low: lowNorm, body: bodyNorm, vocal: vocalNorm, snap: snapNorm, tempoConfidence: rtBeat.tempoConfidence };
  }

  var gapShift = 0;
  if (rtBeat.lastHitAt > 0) {
    var gap = nowT - rtBeat.lastHitAt;
    while (gap > (dj ? 0.96 : 0.88)) gap *= 0.5;
    while (gap < (dj ? 0.32 : 0.42)) gap *= 2.0;
    if (gap >= (dj ? 0.32 : 0.42) && gap <= (dj ? 0.96 : 0.88)) {
      gapShift = rtBeat.tempoGap ? Math.abs(gap - rtBeat.tempoGap) / Math.max(0.001, rtBeat.tempoGap) : 0;
      var tempoEase = hasTempoLock ? (dj ? 0.12 : 0.10) : (dj ? 0.24 : 0.22);
      if (dj && gapShift > 0.16 && strongTransient && lowDominance > 0.95) tempoEase = Math.min(0.36, tempoEase + gapShift * 0.45);
      rtBeat.tempoGap = rtBeat.tempoGap ? rtBeat.tempoGap * (1 - tempoEase) + gap * tempoEase : gap;
      rtBeat.tempoConfidence = Math.min(1, rtBeat.tempoConfidence + (tempoAssist ? (dj ? 0.04 : 0.04) : (dj ? 0.16 : 0.18)));
    }
  }
  rtBeat.lastHitAt = nowT;
  rtBeat.beatCount++;
  rtBeat.stats.hits++;
  if (tempoAssist) rtBeat.stats.assisted++;
  if (strongTransient || kickTransient) rtBeat.stats.strong++;
  var strength = dj
    ? clamp01(0.18 + score * 0.38 + lowPresence * 0.34 + Math.min(1.35, lowDominance) * 0.08 + rmsFlux * 0.72)
    : clamp01(0.24 + score * 0.36 + lowPresence * 0.34 + Math.min(1.25, lowDominance) * 0.07 + rmsFlux * 0.95);
  if (sonicCamera) strength = Math.max(strength, sonicCamera.strength);
  if (tempoAssist) strength = Math.max(strength, (dj ? 0.46 : 0.48) + rtBeat.tempoConfidence * (dj ? 0.10 : 0.10) + lowPresence * (dj ? 0.14 : 0.14));
  var comboSlot = (rtBeat.beatCount - 1) % 4;
  var combo = comboSlot === 0 ? 'downbeat' : (comboSlot === 1 ? 'push' : (comboSlot === 2 ? 'drop' : 'rebound'));
  if (strength > 0.84 && comboSlot !== 0) combo = 'accent';
  if (dj && strength > 0.78 && snapNorm > 0.56 && comboSlot !== 0) combo = 'accent';
  if (dj && gapShift > 0.14 && strongTransient && lowPresence > 0.52) combo = 'downbeat';
  rtBeat.pulse = Math.max(rtBeat.pulse, strength);
  if (dj) {
    djMode.tempoGap = rtBeat.tempoGap;
    djMode.tempoConfidence = rtBeat.tempoConfidence;
    djMode.sectionChange = Math.max(djMode.sectionChange, Math.min(1, gapShift * 1.4));
    djMode.visualPulse = Math.max(djMode.visualPulse, strength);
    djMode.lastBeatAt = nowT;
  }
  return {
    hit: true,
    time: dj ? Math.max(0, nowT - 0.026) : nowT,
    strength: strength,
    confidence: dj ? clamp01(score * 0.58 + lowPresence * 0.30 + rtBeat.tempoConfidence * 0.12) : clamp01(score * 0.62 + lowPresence * 0.26 + rtBeat.tempoConfidence * 0.12),
    low: Math.max(0.05, lowPresence),
    body: Math.max(0.02, bodyNorm * (dj ? 0.50 : 0.62)),
    snap: Math.max(0.02, snapNorm * (dj ? 0.86 : 1)),
    mass: dj ? clamp01(lowPresence * 0.84 + bodyNorm * 0.10) : clamp01(lowPresence * 0.76 + bodyNorm * 0.20),
    sharpness: dj ? clamp01(snapNorm * 0.58 + bodyNorm * 0.10) : clamp01(snapNorm * 0.70 + bodyNorm * 0.12),
    tempoAssist: tempoAssist,
    tempoGap: rtBeat.tempoGap,
    combo: combo,
    score: score,
    lowDominance: lowDominance,
    dj: dj
  };
}
 return {reset(){lastTime=null;resetRealtimeBeatEngine();},step(ctx){
 audio.currentTime=ctx.time;audio.paused=!ctx.playing;audioCtx.sampleRate=ctx.sampleRate;beatAnalyser.fftSize=ctx.fftSize;
 djMode.active=ctx.mode==='dj';beatFrequencyData=ctx.bins;liveRms=ctx.rms;sonicCamera=ctx.sonicCamera||null;
 if(lastTime===null||Math.abs(ctx.time-lastTime)>.55||ctx.time<lastTime-.05||lastMode!==djMode.active||!ctx.playing)resetRealtimeBeatEngine();
 lastTime=ctx.time;lastMode=djMode.active;
 const event=processRealtimeBeatEngine(ctx.dt);
 return {event,pulse:rtBeat.pulse,score:rtBeat.score,count:rtBeat.beatCount,lastHitAt:rtBeat.lastHitAt,tempoGap:rtBeat.tempoGap,tempoConfidence:rtBeat.tempoConfidence};
 }};
}
