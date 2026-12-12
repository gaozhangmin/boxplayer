import { compileStyle, parse } from 'vue/compiler-sfc'
import { expect, it } from 'vitest'
import settingsSource from '../src/entries/settings/App.vue?raw'

it('keeps the Pro accent on its icon without recoloring the dark document', () => {
  const { descriptor } = parse(settingsSource)
  const scope = 'data-v-membership-style'
  const documentFixture = document.implementation.createHTMLDocument('Settings')
  documentFixture.documentElement.classList.add('dark')
  documentFixture.body.innerHTML = `<main ${scope}><h1 ${scope}>Settings</h1>
    <span class="settings-membership-icon is-pro" ${scope}></span>
    <button class="settings-tab" ${scope}>General</button></main>`
  const icon = documentFixture.querySelector('.settings-membership-icon')!
  const ordinaryElements = documentFixture.querySelectorAll('html, body, main, h1, button')
  const styleElement = document.createElement('style')
  const compiled = descriptor.styles.map(style => compileStyle({
    source: style.content, filename: 'App.vue', id: scope, scoped: style.scoped,
  }))
  compiled.forEach(result => expect(result.errors).toEqual([]))
  styleElement.textContent = compiled.map(result => result.code).join('\n')
  document.head.append(styleElement)
  try {
    const accentRules = Array.from(styleElement.sheet!.cssRules)
      .filter((rule): rule is CSSStyleRule =>
        'selectorText' in rule
        && typeof rule.selectorText === 'string'
        && rule.selectorText.includes('.dark')
        && rule.selectorText.includes('.settings-membership-icon.is-pro')
        && rule.cssText.includes('var(--bp-brand-primary)'),
      )
    expect(accentRules).toHaveLength(1)
    expect(icon.matches(accentRules[0].selectorText)).toBe(true)
    for (const element of ordinaryElements) {
      expect(element.matches(accentRules[0].selectorText)).toBe(false)
    }
    const lightFixture = document.implementation.createHTMLDocument('Light settings')
    lightFixture.body.innerHTML = `<span class="settings-membership-icon is-pro" ${scope}></span>`
    expect(lightFixture.querySelector('span')!.matches(accentRules[0].selectorText)).toBe(false)
  } finally {
    styleElement.remove()
  }
})
