import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import Details from '@/features/music/mineradio/MineradioDetails.vue'
import { ownedDetailCollection, musicSourceLabel, collectionSourceLabels } from '@/features/music/mineradio/detailPresentation'
import type { IPageMusicTrack } from '@/features/media/electron/store/appstore'

const track = (id: string, extra = {}) => ({ user_id: 'local', drive_id: 'local', file_id: id, parent_file_id: '', file_name: `${id}.wav`, local_url: `mediafile://localhost/${id}.wav`, title: id, artist: 'Artist', album: 'Album', ...extra }) as IPageMusicTrack
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

it('uses the original compact hero/grid and sends only owned identities to play, collect and next', async () => {
  const a = track('a'), b = track('b'), metadata = track('metadata', { user_id: 'qq', drive_id: 'qq', local_url: undefined })
  const w = mount(Details, { props: { heading: 'Album Details', title: '<script>title</script>', rows: [{ label: 'Source', value: 'Local music' }], tracks: [a, metadata, b], sectionTitle: 'Library tracks' }, global: { stubs: { Teleport: true } } })
  expect(w.find('.detail-hero').exists()).toBe(true)
  expect(w.get('.detail-title').text()).toBe('<script>title</script>')
  expect(w.find('script').exists()).toBe(false)
  expect(w.get('.detail-grid').text()).toContain('Local music')
  expect(w.findAll('.artist-song-item')).toHaveLength(2)
  await w.findAll('.artist-song-main')[1].trigger('click')
  expect(w.emitted('play')).toEqual([[[a, b], b]])
  await w.get('.artist-song-action.collect').trigger('click')
  await w.get('.artist-song-action.next').trigger('click')
  expect(w.emitted('collect')).toEqual([[a]])
  expect(w.emitted('next')).toEqual([[a]])
  expect(w.emitted('play')).toHaveLength(1)
  w.unmount()
})

it('bounds long artist lists and preserves the clicked identity after scrolling', async () => {
  const tracks = Array.from({ length: 5000 }, (_, i) => track(String(i)))
  const w = mount(Details, { props: { heading: 'Artist Details', title: 'Artist', tracks, sectionTitle: 'Library tracks' }, global: { stubs: { Teleport: true } } })
  const viewport = w.get('.detail-scroll')
  ;(viewport.element as HTMLElement).scrollTop = 71000
  await viewport.trigger('scroll')
  expect(w.findAll('.artist-song-item').length).toBeLessThanOrEqual(14)
  const row = w.findAll('.artist-song-item')[3]
  expect(row.attributes('aria-posinset')).toBe('1001')
  await row.get('.artist-song-main').trigger('click')
  expect(w.emitted('play')?.[0][1]).toEqual(tracks[1000])
  w.unmount()
})

it('traps modal focus, closes on Escape and restores the previous trigger', async () => {
  const trigger = document.createElement('button'); document.body.append(trigger); trigger.focus()
  const w = mount(Details, { attachTo: document.body, props: { heading: 'Track Details', title: 'Local' } })
  await flushPromises()
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement
  expect(document.activeElement).toBe(dialog)
  dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
  expect(document.activeElement).toBe(dialog.querySelector('.modal-btn'))
  const globalShortcut=vi.fn();document.addEventListener('keydown',globalShortcut)
  try { dialog.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true}));expect(globalShortcut).not.toHaveBeenCalled() }
  finally { document.removeEventListener('keydown',globalShortcut) }
  dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  expect(w.emitted('close')).toHaveLength(1)
  w.unmount()
  expect(document.activeElement).toBe(trigger)
})

it('builds an owned album in disc/track order, avoids unknown-album joins, and includes an unscanned current track', () => {
  const a = track('a', { track_number: 2 }), b = track('b', { track_number: 1 }), different = track('other', { artist: 'Someone else' })
  const excluded = track('qq', { user_id: 'qq', drive_id: 'qq', track_number: 0 })
  expect(ownedDetailCollection([a, b, different, excluded], a, 'album').map(t => t.file_id)).toEqual(['b', 'a'])
  expect(ownedDetailCollection([a, b], track('current', { album: '' }), 'album').map(t => t.file_id)).toEqual(['current'])
  expect(ownedDetailCollection([a, b, different, excluded], track('unscanned'), 'artist').map(t => t.file_id)).toEqual(['a', 'b', 'unscanned'])
})

it('labels existing registered-folder songs as local and keeps mixed collection source labels',()=>{
 const local=track('folder-song',{user_id:'registered-folder',drive_id:'registered-folder',local_url:undefined})
 const remote=track('remote',{user_id:'account',drive_id:'drive',local_url:undefined})
 expect(musicSourceLabel(local,['registered-folder'])).toBe(musicSourceLabel(track('picked-local')))
 expect(collectionSourceLabels([local,track('picked-local'),remote],['registered-folder'])).toHaveLength(2)
})
