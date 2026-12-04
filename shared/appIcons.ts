export const proAppIcons = [
  { id: 'amber-cinema', zh: '琥珀影院', en: 'Amber Cinema' },
  { id: 'aurora-prism', zh: '口袋放映机', en: 'Pocket Projector' },
  { id: 'vinyl', zh: '复古唱片', en: 'Retro Vinyl' },
  { id: 'celadon', zh: '街机', en: 'Arcade' },
  { id: 'porcelain', zh: '录像带', en: 'VHS Deck' },
] as const

export type DesktopAppIcon = 'default' | typeof proAppIcons[number]['id']

export function isDesktopAppIcon(value: unknown): value is DesktopAppIcon {
  return value === 'default' || proAppIcons.some(icon => icon.id === value)
}

/** isPro must come from the subscription response authorized for this device. */
export function allowsProAppIcons(isPro: boolean): boolean {
  return isPro
}
