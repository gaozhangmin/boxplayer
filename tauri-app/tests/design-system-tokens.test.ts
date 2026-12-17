import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) collectSourceFiles(full, out)
    else if (/\.(vue|ts|tsx|css|less)$/.test(entry)) out.push(full)
  }
  return out
}

function isExcludedFromColorAudit(rel: string): boolean {
  const norm = rel.replaceAll('\\', '/')
  if (
    norm.endsWith('src/styles/tokens.css') ||
    norm.endsWith('src/styles/theme.css') ||
    norm.endsWith('categoryBannerTheme.ts')
  ) {
    return true
  }
  if (norm.includes('/vendor/') || norm.includes('/source-audit/') || norm.includes('/mineradio/')) {
    return true
  }
  if (
    norm.includes('MacPlaybackPreferences.vue') ||
    norm.includes('DanmakuPreferences.vue') ||
    norm.includes('BookReaderModal.vue') ||
    norm.includes('PageMusicLibrary.vue')
  ) {
    return true
  }
  return false
}

describe('Design System single-source tokens & light/dark guard', () => {
  it('defines single-source control, icon, poster, and modal tokens without --muted border-strong leak', () => {
    const tokens = readFileSync(resolve('src/styles/tokens.css'), 'utf8')
    const required = [
      '--bp-ui-scale:',
      '--bp-btn-toolbar:',
      '--bp-btn-close:',
      '--bp-select-height:',
      '--bp-menu-item-height:',
      '--bp-dialog-xs:',
      '--bp-dialog-xl:',
      '--bp-dialog-max:',
      '--bp-icon-badge:',
      '--bp-icon-sm:',
      '--bp-icon-nav:',
      '--bp-icon-lg:',
      '--bp-poster-ratio-portrait:',
      '--bp-poster-ratio-landscape:',
      '--bp-poster-ratio-square:',
      '--bp-grid-poster-min:',
      '--bp-grid-source-min:',
      '--bp-thumb-list-portrait-w:',
      '--bp-thumb-list-square:',
      '--bp-unwatched-corner:',
      '--bp-radius-xs:',
      '--bp-radius-sm:',
      '--bp-radius-md:',
      '--bp-radius-lg:',
      '--bp-radius-sheet:',
      '--bp-grid-gap-x:',
      '--bp-grid-gap-y:',
      '--bp-section-gap:',
    ]
    for (const token of required) {
      expect(tokens).toContain(token)
    }
    expect(tokens).toContain('--muted: var(--bp-surface-hover);')
    expect(tokens).not.toContain('--muted: var(--bp-border-strong);')
  })

  it('prevents dark-only hex/fallback leaks in shared cards and modals', () => {
    const placeholder = readFileSync(resolve('src/features/library/electron/MediaPosterPlaceholder.vue'), 'utf8')
    const overrides = readFileSync(resolve('src/features/servers/electron/workspace-overrides.css'), 'utf8')
    const plex = readFileSync(resolve('src/features/files/electron/PlexResourcesModal.vue'), 'utf8')
    const serverPoster = readFileSync(resolve('src/features/servers/electron/ServerPosterRow.vue'), 'utf8')
    const serverResume = readFileSync(resolve('src/features/servers/electron/ServerResumeRow.vue'), 'utf8')
    const trakt = readFileSync(resolve('src/features/library/electron/TraktAccountModal.vue'), 'utf8')

    expect(placeholder).not.toContain('#232625')
    expect(overrides).not.toContain('#232625')
    expect(plex).not.toContain('--app-mineradio-ink, #e8ecef')
    expect(serverPoster).not.toContain('--app-mineradio-ink, #e8ecef')
    expect(serverResume).not.toContain('--app-mineradio-ink, #e8ecef')
    expect(trakt).not.toContain('#1684ff')
    expect(trakt).not.toContain('#ffffff12')
  })

  it('keeps FOUC pre-paint theme script in desktop HTML entrypoints', () => {
    for (const file of ['index.html', 'media.html', 'settings.html', 'sources.html']) {
      const html = readFileSync(resolve(file), 'utf8')
      expect(html).toContain('prefers-color-scheme: dark')
      expect(html).toContain('bp:theme')
      expect(html).toContain('bp:accent')
    }
  })

  it('defines all 8 cross-platform semantic accent presets in tokens.css', () => {
    const tokens = readFileSync(resolve('src/styles/tokens.css'), 'utf8')
    for (const preset of ['blue', 'emerald', 'crimson', 'violet', 'rose', 'teal', 'gold']) {
      expect(tokens).toContain(`:root[data-bp-accent='${preset}']`)
      expect(tokens).toContain(`:root.dark[data-bp-accent='${preset}']`)
      expect(tokens).toContain(`:root[data-bp-accent='${preset}'] .bp-player-surface`)
    }
    expect(tokens).toContain('--bp-brand-tint: rgba(var(--bp-brand-primary-rgb), 0.11);')
    expect(tokens).toContain('--bp-border-focus: var(--bp-brand-primary);')
  })

  it('enforces Color Audit Guard across src/ while excluding fixed color settings and stages', () => {
    const srcRoot = resolve('src')
    const forbidden = /#(?:232625|1684ff|1677ff|548aff|27ce50|187143|30d158|c976ef)\b|--app-mineradio-ink,\s*#e8ecef|var\(--bp-text-primary,\s*#e8ecef\)/i
    const leaks: string[] = []
    for (const file of collectSourceFiles(srcRoot)) {
      const rel = relative(resolve('.'), file).replaceAll('\\', '/')
      if (isExcludedFromColorAudit(rel)) continue
      const content = readFileSync(file, 'utf8')
      if (forbidden.test(content)) leaks.push(rel)
    }
    expect(leaks).toEqual([])
  })

  it('enforces Corner Radius and Typography Font-Family tokens in core UI components and layouts', () => {
    const offScaleRadius = /border-radius:\s*(?:5|7|9|11|13|14|15|18|19|22|28|30)px/
    const legacyFontStack = /font-family:\s*(?:Inter,ui-sans-serif|'SF Mono'|ui-monospace)/
    const coreFiles = [
      'src/components/bp/BpButton.vue',
      'src/components/bp/BpCheckbox.vue',
      'src/components/bp/BpContextMenu.vue',
      'src/components/bp/BpDialog.vue',
      'src/components/bp/BpPosterCard.vue',
      'src/components/bp/BpSearchField.vue',
      'src/components/bp/BpSelect.vue',
      'src/components/bp/BpTextField.vue',
      'src/components/bp/BpTooltip.vue',
      'src/features/files/CloudDriveSidebar.vue',
      'src/features/files/electron/FilesSidebar.vue',
      'src/features/files/electron/FilesFolderToolbar.vue',
      'src/features/files/electron/LocalMediaFileCard.vue',
      'src/features/files/electron/AddFileSourceModal.vue',
      'src/features/library/LibraryWorkspace.vue',
      'src/features/sources/BoxPlayerAccount.vue',
      'src/features/media/electron/rss/pdf/PdfViewPanel.vue',
      'src/features/media/electron/components/DocumentAIModal.vue',
      'src/features/servers/electron/ServerPosterRow.vue',
      'src/features/servers/electron/ServerResumeRow.vue',
      'src/features/servers/electron/ServerStatsRow.vue',
      'src/features/servers/ServerEndpoints.vue',
      'src/features/servers/ServerWorkspace.vue',
      'src/features/servers/electron/MediaCollectionPicker.vue',
      'src/features/sources/SourceManager.vue',
      'src/features/servers/electron/workspace.css',
      'src/components/media-detail/media-detail.less',
      'src/features/player/electronPlayback.css',
      'src/style.css',
      'src/features/media/electron/layout/PageBookLibrary.vue',
      'src/features/media/electron/layout/BookReaderModal.vue',
      'src/features/media/electron/layout/PanHubTrending.vue',
      'src/features/media/electron/layout/PageMusic.vue',
      'src/features/media/electron/layout/PageMusicLibrary.vue',
      'src/features/media/electron/layout/PageDocx.vue',
      'src/features/media/electron/layout/PageGlobalSearch.vue',
      'src/features/media/electron/layout/music/MusicBottomConsole.vue',
      'src/features/media/electron/layout/music/MusicLibraryBrowser.vue',
      'src/features/media/electron/layout/music/MusicQueuePanel.vue',
      'src/features/media/electron/layout/music/MusicMiniQueue.vue',
      'src/features/netdisk-agent/components/AgentWorkspace.vue',
      'src/features/netdisk-agent/components/EvidenceAuditPanel.vue',
      'src/features/netdisk-agent/components/LocalMcpSettingsCard.vue',
      'src/features/netdisk-agent/components/RecipeManagerModal.vue',
      'src/features/netdisk-agent/components/StagingDiffTree.vue',
    ]
    for (const rel of coreFiles) {
      const content = readFileSync(resolve(rel), 'utf8')
      expect(content, `${rel} off-scale border-radius`).not.toMatch(offScaleRadius)
      expect(content, `${rel} raw font-family stack`).not.toMatch(legacyFontStack)
    }
  })

  it('binds drive and file browser folder icons to the dynamic accent token', () => {
    const fileItemCss = readFileSync(resolve('src/features/files/drive/fileitem.css'), 'utf8')
    const driveGlobalCss = readFileSync(resolve('src/features/files/drive/global.css'), 'utf8')
    const fileSourceBrowserVue = readFileSync(resolve('src/features/files/electron/FileSourceBrowser.vue'), 'utf8')
    const selectPanDirVue = readFileSync(resolve('src/features/files/drive/electron/pan/topbtns/SelectPanDirModal.vue'), 'utf8')

    expect(fileItemCss).not.toContain('#ffb74d')
    expect(fileItemCss).toContain('.source-drive-manager .fileicon .iconfile-folder')
    expect(fileItemCss).toContain('.source-drive-manager .gridicon .iconfile-folder')
    expect(fileItemCss).toContain('color: var(--bp-brand-primary) !important;')
    expect(fileItemCss).toContain('fill: color-mix(in srgb, var(--bp-brand-primary) 24%, transparent) !important;')
    expect(driveGlobalCss).toContain('.source-drive-manager .select .iconfont.iconpic2')
    expect(driveGlobalCss).toContain('color: var(--bp-text-tertiary) !important;')
    expect(fileSourceBrowserVue).toContain('.source-file-row>svg,.source-file-row .iconfile-folder{color:var(--bp-brand-primary)')
    expect(selectPanDirVue).toContain('.source-drive-dialog .pandirtree .ant-tree-icon__customize .iconfile-folder {\n  color: var(--bp-brand-primary);')
  })
})
