import { expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import Timing from '@/features/music/mineradio/MineradioLyricTiming.vue'
import { readLyricOffset, writeLyricOffset } from '@/features/music/mineradio/lyricTiming'

it('opens only the lyric menu on right click without toggling lyrics or exposing the WebKit menu', async () => {
  const w = mount(Timing, { props: { offset: 0, title: 'Local', enabled: true, active: true } })
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })
  w.get('.lyrics-toggle-btn').element.dispatchEvent(event)
  await w.vm.$nextTick()
  expect(event.defaultPrevented).toBe(true)
  expect(w.find('[role="radiogroup"]').exists()).toBe(true)
  expect(w.emitted('toggle')).toBeUndefined()
  await w.get('.lyric-timing-control').trigger('keydown', { key: 'Escape' })
  expect(w.find('[role="group"]').exists()).toBe(false)
  w.unmount()
})

it('opens calibration from the lyric button, keeps toggle separate, and supports keyboard dismissal', async () => {
  const w = mount(Timing, { props: { offset: .2, title: 'Local sample', enabled: true, active: true } })
  expect(w.find('[role="group"]').exists()).toBe(false)
  await w.get('.lyric-timing-control').trigger('focusin')
  expect(w.get('[role="group"]').isVisible()).toBe(true)
  expect(w.get('strong').text()).toBe('+0.2s')
  await w.get('[role="radio"]:first-child').trigger('click')
  await w.get('[role="radio"]:last-child').trigger('click')
  expect(w.emitted('presentation')).toEqual([['standard'],['flowing']])
  await w.setProps({presentation:'flowing'})
  expect(w.get('[role="radio"]:last-child').attributes('aria-checked')).toBe('true')
  await w.get('.lyric-timing-actions button:first-child').trigger('click')
  await w.get('.lyric-timing-actions button:last-child').trigger('click')
  await w.get('.lyric-timing-actions button:nth-child(2)').trigger('click')
  expect(w.emitted('adjust')).toEqual([[-.1], [.1]])
  expect(w.emitted('reset')).toEqual([[]])
  expect(w.emitted('toggle')).toBeUndefined()
  await w.get('.lyrics-toggle-btn').trigger('click')
  expect(w.emitted('toggle')).toEqual([[]])
  await w.get('.lyric-timing-control').trigger('keydown', { key: 'Escape' })
  expect(w.find('[role="group"]').exists()).toBe(false)
  await w.setProps({ enabled: false, title: '', offset: 0 })
  expect(w.findAll('.lyric-timing-actions button').every(b => b.attributes('disabled') !== undefined)).toBe(true)
  w.unmount()
})

it('applies calibration to the latest saved track value and preserves other tracks and legacy ranges', () => {
  const values = new Map([['a', '0.2'], ['b', '-7']])
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
  expect(writeLyricOffset(storage, 'a', .1)).toBe(.3)
  values.set('a', '0.6') // another window changed it
  expect(writeLyricOffset(storage, 'a', .1)).toBe(.7)
  expect(readLyricOffset(storage, 'b')).toBe(-7)
  expect(writeLyricOffset(storage, 'a', 'reset')).toBe(0)
  expect(readLyricOffset(storage, 'b')).toBe(-7)
  values.set('a', '7.95')
  expect(writeLyricOffset(storage, 'a', .1)).toBe(8)
})

it('keeps the popover open while either keyboard focus or the pointer remains inside', async () => {
  const w = mount(Timing, { attachTo: document.body, props: { offset: 0, title: 'Local', enabled: true, active: false } })
  const root = w.get('.lyric-timing-control')
  await root.trigger('mouseenter')
  await root.trigger('focusout', { relatedTarget: document.body })
  expect(w.find('[role="group"]').exists()).toBe(true)
  ;(w.get('button').element as HTMLButtonElement).focus()
  await root.trigger('mouseleave')
  expect(w.find('[role="group"]').exists()).toBe(true)
  ;(w.get('button').element as HTMLButtonElement).blur()
  await root.trigger('focusout', { relatedTarget: document.body })
  expect(w.find('[role="group"]').exists()).toBe(false)
  w.unmount()
})

it('does not overwrite corrupt or unreadable calibration and does not pretend failed writes succeeded', () => {
  const setItem = vi.fn(), storage = { getItem: () => '{broken', setItem }
  expect(() => writeLyricOffset(storage, 'a', .1)).toThrow()
  expect(setItem).not.toHaveBeenCalled()
  for (const raw of ['null', '".2"', '[]', '9']) expect(() => readLyricOffset({ getItem: () => raw }, 'a')).toThrow()
  expect(() => writeLyricOffset({ getItem: () => '0.2', setItem: () => { throw Error('quota') } }, 'a', .1)).toThrow('quota')
})
