import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

it('limits the shared glass material to opt-in .bp-glass-control and media detail actions', () => {
  const css = readFileSync(resolve('src/styles/glass-controls.css'), 'utf8')
  const match = css.match(/\/\* Whitelisted glass controls only \*\/\s*([^{]+)\{/)
  const materialRule = match?.[1]?.trim()
  expect(materialRule).toBeDefined()
  expect(materialRule).not.toMatch(/(^|[\s,(])button(?=[\s,):]|$)/)
  const fixture = document.createElement('div')
  fixture.innerHTML = `
    <section class="media-host">
      <button id="music-back">Return to music library</button>
      <button id="music-play" class="ctrl-btn">Play</button>
    </section>
    <section class="settings-card">
      <button id="help" class="bp-glass-control" data-button-variant="outline">Open help</button>
    </section>
    <section class="na-workspace"><button id="recipe">Recipe</button></section>
    <section class="source-window-content"><button id="source">New folder</button></section>
    <section class="media-detail">
      <button id="play" class="play-button">Play</button>
      <button id="detail-back" class="detail-back">Back</button>
      <button id="episode" class="episode-card">Episode</button>
    </section>`
  document.body.append(fixture)
  try {
    const scope = materialRule!
      .split(',')
      .map(part => part.trim().replace(/^:root:not\(\.player-window\)\s+/, ''))
      .join(', ')
    const controls = Array.from(fixture.querySelectorAll('button'))
    expect(controls.filter(button => button.matches(scope)).map(button => button.id))
      .toEqual(['help', 'play', 'detail-back'])
  } finally {
    fixture.remove()
  }
})
