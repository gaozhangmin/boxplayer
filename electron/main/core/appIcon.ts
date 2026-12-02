import { app, nativeImage, type BrowserWindow, type NativeImage } from 'electron'
import { readFileSync } from 'node:fs'
import Store from 'electron-store'
import { isDesktopAppIcon, type DesktopAppIcon } from '@shared/appIcons'
import { getAsarPath, getStaticPath } from '../utils/mainfile'

let store: Store | undefined

function preferences() {
  return store ??= new Store({ name: 'app-appearance', clearInvalidConfig: true })
}

export function selectedAppIcon(): DesktopAppIcon {
  const icon = preferences().get('icon')
  return isDesktopAppIcon(icon) ? icon : 'default'
}

function appIconImage(icon: DesktopAppIcon): NativeImage {
  const image = icon === 'default' && !app.dock
    ? nativeImage.createFromPath(getStaticPath('icon_256x256.ico'))
    : nativeImage.createFromBuffer(readFileSync(getAsarPath(`${app.isPackaged ? 'dist' : 'public'}/app-icons/${icon}.png`)))
  if (image.isEmpty()) throw new Error('Unable to load the app icon')
  return image
}

function applyIcon(window: BrowserWindow, icon: DesktopAppIcon) {
  const image = appIconImage(icon)
  if (app.dock) app.dock.setIcon(image)
  else window.setIcon(image)
}

export function restoreAppIcon(window: BrowserWindow) {
  const icon = selectedAppIcon()
  if (icon !== 'default') applyIcon(window, icon)
}

export function setAppIcon(window: BrowserWindow, value: unknown): DesktopAppIcon {
  if (!isDesktopAppIcon(value)) throw new Error('Unknown BoxPlayer app icon')
  const previous = selectedAppIcon()
  if (previous === value) return value
  applyIcon(window, value)
  try {
    preferences().set('icon', value)
  } catch (error) {
    applyIcon(window, previous)
    throw error
  }
  return value
}
