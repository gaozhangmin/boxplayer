import defaultIcon from '../../../src-tauri/icons/icon-macos.png'
import type { AppIcon, StandardIconColor, StandardIconFamily } from '@/platform/contracts'

interface AppIconChoice {
  id: AppIcon
  zh: string
  en: string
  src: string
  pro: boolean
}

const families = [
  { id: 'dark', file: 'dark', zh: '暗色', en: 'Dark' },
  { id: 'light', file: 'light', zh: '亮色', en: 'Light' },
  { id: 'invertedDark', file: 'inverted-dark', zh: '反向暗色', en: 'Inverted Dark' },
  { id: 'invertedLight', file: 'inverted-light', zh: '反向亮色', en: 'Inverted Light' },
] as const satisfies readonly { id: StandardIconFamily; file: string; zh: string; en: string }[]

const colors = [
  { en: 'Blue', zh: '蓝色' },
  { en: 'Green', zh: '绿色' },
  { en: 'Orange', zh: '橙色' },
  { en: 'Red', zh: '红色' },
  { en: 'Yellow', zh: '黄色' },
] as const satisfies readonly { en: StandardIconColor; zh: string }[]

const proIcons: AppIconChoice[] = [
  { id: 'amberCinema', zh: '琥珀影院', en: 'Amber Cinema', src: '/app-icons/amber-cinema.png', pro: true },
  { id: 'auroraPrism', zh: '口袋放映机', en: 'Pocket Projector', src: '/app-icons/aurora-prism.png', pro: true },
  { id: 'vinyl', zh: '复古唱片', en: 'Retro Vinyl', src: '/app-icons/vinyl.png', pro: true },
  { id: 'celadon', zh: '街机', en: 'Arcade', src: '/app-icons/celadon.png', pro: true },
  { id: 'porcelain', zh: '录像带', en: 'VHS Deck', src: '/app-icons/porcelain.png', pro: true },
]

export const appIconGroups = [
  { id: 'default', zh: '', en: '', icons: [
    { id: 'default', zh: '默认', en: 'Default', src: defaultIcon, pro: false },
  ] satisfies AppIconChoice[] },
  ...families.map(family => ({
    ...family,
    icons: colors.map((color): AppIconChoice => ({
      id: color.en === 'Green' ? family.id : `${family.id}${color.en}`,
      zh: color.zh,
      en: color.en,
      src: `/app-icons/${family.file}${color.en === 'Green' ? '' : '-' + color.en.toLowerCase()}.png`,
      pro: false,
    })),
  })),
  { id: 'pro', zh: 'BoxPlayer Pro 专用图标', en: 'BoxPlayer Pro icons', icons: proIcons },
]

export const appIcons = appIconGroups.flatMap(group => group.icons)
