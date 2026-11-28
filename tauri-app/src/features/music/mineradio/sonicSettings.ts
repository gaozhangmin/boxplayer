// Original Mineradio literal visual defaults; GPL-3.0-only.
export const sonicGroundDefaults={
  "sonicGroundAmplitude": 50,
  "sonicGroundMotionSpeed": 50,
  "sonicGroundDensity": 46,
  "sonicGroundRange": 82,
  "sonicGroundLower": 68,
  "sonicGroundDepth": 62,
  "sonicGroundAutoRotate": 50,
  "sonicGroundColorMode": "cover",
  "sonicGroundBaseColor": "#05070c",
  "sonicGroundCoolColor": "#0066ff",
  "sonicGroundWarmColor": "#ff3c19",
  "sonicGroundAccentColor": "#33e6ff",
  "sonicGroundGlow": 20,
  "sonicGroundSubBass": 90,
  "sonicGroundBass": 92,
  "sonicGroundLowMid": 50,
  "sonicGroundMid": 50,
  "sonicGroundHighMid": 50,
  "sonicGroundPresence": 25,
  "sonicGroundBrilliance": 50,
  "sonicGroundAir": 48,
  "sonicGroundFloatingEnabled": true,
  "sonicGroundFloatingIntensity": 36,
  "sonicGroundFloatingMinSize": 9,
  "sonicGroundFloatingMaxSize": 12,
  "sonicGroundFloatingSpeed": 59,
  "sonicGroundFloatingCount": 80
}
export type SonicGroundSettings=typeof sonicGroundDefaults
export function normalizeSonicGround(value:Partial<SonicGroundSettings>):SonicGroundSettings {
return Object.fromEntries(Object.entries(sonicGroundDefaults).map(([key,fallback])=>{
const raw=value[key as keyof SonicGroundSettings];let next:unknown=fallback;
if(typeof fallback==='number' && raw != null && Number.isFinite(Number(raw))) next=Math.max(0,Math.min(100,Number(raw)));
if(typeof fallback==='boolean' && typeof raw==='boolean')next=raw;
if(typeof fallback==='string' && typeof raw==='string' && (key==='sonicGroundColorMode'?['cover','custom'].includes(raw):/^#[0-9a-f]{6}$/i.test(raw)))next=raw;
return [key,next]})) as SonicGroundSettings
}
