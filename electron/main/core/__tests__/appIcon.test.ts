import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { BrowserWindow } from 'electron'
import { allowsProAppIcons, proAppIcons } from '@shared/appIcons'

const fixtures = vi.hoisted(() => {
  const image = { isEmpty: () => false }
  return {
    image,
    app: { isPackaged: false, dock: undefined as undefined | { setIcon: (image: unknown) => void } },
    fromPath: vi.fn(() => image),
    fromBuffer: vi.fn(() => image),
    get: vi.fn(),
    set: vi.fn(),
    setIcon: vi.fn(),
  }
})

vi.mock('electron', () => ({
  app: fixtures.app,
  nativeImage: { createFromPath: fixtures.fromPath, createFromBuffer: fixtures.fromBuffer },
}))
vi.mock('electron-store', () => ({
  default: class { get = fixtures.get; set = fixtures.set },
}))
vi.mock('../../utils/mainfile', () => ({
  getAsarPath: (file: string) => resolve(file),
  getStaticPath: (file: string) => file,
}))

const window = { setIcon: fixtures.setIcon } as unknown as BrowserWindow

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  fixtures.app.dock = undefined
  fixtures.get.mockReturnValue('default')
})

describe('desktop app icons', () => {
  it('ships five PNG previews and only unlocks them for desktop and all-platform Pro', () => {
    expect(proAppIcons).toHaveLength(5)
    for (const icon of proAppIcons) {
      expect(readFileSync(resolve('public/app-icons', `${icon.id}.png`)).subarray(1, 4).toString()).toBe('PNG')
    }
    expect(allowsProAppIcons(true, 'all')).toBe(true)
    expect(allowsProAppIcons(true, 'desktop')).toBe(true)
    for (const scope of ['android', 'apple', '']) expect(allowsProAppIcons(true, scope)).toBe(false)
    expect(allowsProAppIcons(false, 'all')).toBe(false)
  })

  it('restores the window icon and applies the default using the native default asset', async () => {
    const { restoreAppIcon, setAppIcon } = await import('../appIcon')
    fixtures.get.mockReturnValue('vinyl')
    restoreAppIcon(window)
    expect(fixtures.setIcon).toHaveBeenCalledOnce()
    expect(setAppIcon(window, 'default')).toBe('default')
    expect(fixtures.fromPath).toHaveBeenCalledWith('icon_256x256.ico')
    expect(fixtures.set).toHaveBeenCalledWith('icon', 'default')
  })

  it('restores the packaged default Dock artwork when leaving a saved variant', async () => {
    const setIcon = vi.fn()
    fixtures.app.dock = { setIcon }
    fixtures.get.mockReturnValue('amber-cinema')
    const { restoreAppIcon, setAppIcon } = await import('../appIcon')
    restoreAppIcon(window)
    expect(setIcon).toHaveBeenCalledWith(fixtures.image)
    setAppIcon(window, 'default')
    expect(fixtures.fromBuffer).toHaveBeenLastCalledWith(readFileSync(resolve('public/app-icons/default.png')))
    expect(setIcon).toHaveBeenCalledTimes(2)
  })

  it('rejects unknown paths and rolls back the native icon when saving fails', async () => {
    const { selectedAppIcon, setAppIcon } = await import('../appIcon')
    fixtures.get.mockReturnValue('../outside.png')
    expect(selectedAppIcon()).toBe('default')
    expect(() => setAppIcon(window, '../outside.png')).toThrow('Unknown BoxPlayer app icon')
    expect(fixtures.setIcon).not.toHaveBeenCalled()
    fixtures.set.mockImplementationOnce(() => { throw new Error('disk full') })
    expect(() => setAppIcon(window, 'vinyl')).toThrow('disk full')
    expect(fixtures.setIcon).toHaveBeenCalledTimes(2)
    expect(fixtures.fromPath).toHaveBeenCalledWith('icon_256x256.ico')
  })
})
