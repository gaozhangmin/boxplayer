import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import LocalCard from '@/features/files/electron/LocalMediaFileCard.vue'
import RemoteCard from '@/features/files/electron/FileBrowserCard.vue'
import {nativeCall} from '@/platform/native'
vi.mock('@/platform/native',()=>({nativeCall:vi.fn()}))
const image='data:image/png;base64,cHJldmlldw=='
beforeEach(() => {
 vi.clearAllMocks()
 vi.stubGlobal('IntersectionObserver', class {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
   this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
  unobserve() {}
 })
})
afterEach(()=>vi.unstubAllGlobals())
it('shows real duration, 4K and DV in portrait list without replacing a scraped poster',async()=>{
 vi.mocked(nativeCall).mockResolvedValue({thumbnail:image,duration:29,width:3840,height:2160,hdr:true,dolbyVision:true})
 const card=mount(LocalCard,{props:{name:'neutral-name.mp4',path:JSON.stringify(['local','neutral-name.mp4']),mode:'list',portraitList:true,thumbnail:'data:image/png;base64,cG9zdGVy'},global:{stubs:{WatchedIndicator:true,MediaPosterPlaceholder:true}}});await flushPromises()
 expect(nativeCall).toHaveBeenCalledWith('local_video_preview',{sourceId:'local',relativePath:'neutral-name.mp4'})
 expect(card.text()).toContain('4K');expect(card.text()).toContain('DV');expect(card.text()).not.toContain('HDR')
 expect(card.text()).toMatch(/1/);expect(card.get('img').attributes('src')).toContain('cG9zdGVy');card.unmount()
})
it('does not infer HDR or DV from an SDR filename',async()=>{
 vi.mocked(nativeCall).mockResolvedValue({thumbnail:image,duration:60,width:1920,height:1080,hdr:false,dolbyVision:false})
 const card=mount(LocalCard,{props:{name:'4K HDR DV.mp4',path:JSON.stringify(['local','misleading.mp4']),mode:'list',portraitList:true},global:{stubs:{WatchedIndicator:true,MediaPosterPlaceholder:true}}});await flushPromises()
 expect(card.find('.video-range-badge').exists()).toBe(false);expect(card.find('.local-file-info small').text()).toContain('1080p');card.unmount()
})
it('loads a document thumbnail through native account artwork, never directly from its CDN URL',async()=>{
 vi.mocked(nativeCall).mockResolvedValue(image)
 const card=mount(RemoteCard,{props:{name:'Document.pdf',directory:false,sourceId:'google',fileId:'document',thumbnail:'https://lh3.googleusercontent.com/document',mode:'list'}});await flushPromises()
 expect(nativeCall).toHaveBeenCalledWith('source_artwork',{sourceId:'google',fileId:'document',thumbnail:'https://lh3.googleusercontent.com/document'})
 expect(card.get('img').attributes('src')).toBe(image);card.unmount()
})
it('falls back to account-scoped remote video extraction when artwork is absent',async()=>{
 vi.mocked(nativeCall).mockRejectedValueOnce(new Error('No provider artwork')).mockResolvedValueOnce(image)
 const card=mount(RemoteCard,{props:{name:'Video.mp4',directory:false,sourceId:'dropbox',fileId:'video',video:true}});await flushPromises()
 expect(nativeCall).toHaveBeenLastCalledWith('source_thumbnail',{sourceId:'dropbox',fileId:'video',local:false});expect(card.get('img').attributes('src')).toBe(image);card.unmount()
})

it('preserves probed tags when no frame can be extracted', async () => {
 const path = JSON.stringify(['local', 'sample.wmv'])
 vi.mocked(nativeCall).mockResolvedValue({ thumbnail: '', duration: 64, width: 7680, height: 4320, hdr: true })
 const card = mount(LocalCard, { props: { name: 'sample.wmv', path, mode: 'list', video: true } })
 try {
  await flushPromises()
  expect(nativeCall).toHaveBeenCalledWith('local_video_preview', { sourceId: 'local', relativePath: 'sample.wmv' })
  expect(card.find('img').exists()).toBe(false)
  expect(card.text()).toContain('8K')
  expect(card.get('.video-range-badge').text()).toBe('HDR')
 } finally {
  card.unmount()
 }
})

it('shows the extracted image in grid view if the poster cannot be loaded', async () => {
 vi.mocked(nativeCall).mockResolvedValue({ thumbnail: image, duration: 20, width: 1920, height: 1080 })
 const card = mount(LocalCard, { props: { name: 'grid.mp4', path: JSON.stringify(['local', 'grid.mp4']), mode: 'grid', thumbnail: 'data:image/png;base64,cG9zdGVy' } })
 try {
  await flushPromises()
  await card.get('img').trigger('error')
  expect(card.get('img').attributes('src')).toBe(image)
 } finally {
  card.unmount()
 }
})

it('shares visibility checks across local and remote cards and ignores removed targets', async () => {
 const observers: IntersectionObserverCallback[] = []
 const unobserve = vi.fn()
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
   expect(options.rootMargin).toBe('200px')
   observers.push(callback)
  }
  observe() {}
  unobserve(target: Element) { unobserve(target) }
 })
 vi.mocked(nativeCall).mockResolvedValue(null)
 const local = mount(LocalCard, { props: { name: 'nearby.mp4', path: JSON.stringify(['local', 'nearby.mp4']) } })
 const remoteProps = { name: 'document.pdf', directory: false, sourceId: 'remote', thumbnail: 'https://example.com/document' }
 const removed = mount(RemoteCard, { props: { ...remoteProps, fileId: 'removed' } })
 const remote = mount(RemoteCard, { props: { ...remoteProps, fileId: 'active' } })
 const removedTarget = removed.element
 removed.unmount()
 const notify = (...entries: Array<[Element, boolean]>) => {
  expect(observers).toHaveLength(1)
  observers[0]!(entries.map(([target, isIntersecting]) => ({ target, isIntersecting } as IntersectionObserverEntry)), {} as IntersectionObserver)
 }
 try {
  notify([local.element, false], [removedTarget, true])
  expect(nativeCall).not.toHaveBeenCalled()
  notify([local.element, true], [local.element, true], [remote.element, false])
  await flushPromises()
  expect(nativeCall).toHaveBeenCalledExactlyOnceWith('local_video_preview', { sourceId: 'local', relativePath: 'nearby.mp4' })
  expect(unobserve.mock.calls).toEqual([[removedTarget]])
  notify([remote.element, true])
  await flushPromises()
  expect(nativeCall).toHaveBeenLastCalledWith('source_artwork', { sourceId: 'remote', fileId: 'active', thumbnail: remoteProps.thumbnail })
  expect(unobserve.mock.calls).toEqual([[removedTarget]])
 } finally {
  local.unmount()
  remote.unmount()
 }
})

it('defers artwork while keeping offscreen cards selectable and keyboard accessible', async () => {
 let notify: IntersectionObserverCallback | undefined
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: IntersectionObserverCallback) { notify = callback }
  observe() {}
  unobserve() {}
 })
 const local = mount(LocalCard, {
  props: { name: 'Local.mp4', thumbnail: image, selection: true, selected: true, deferArtwork: true },
 })
 const remote = mount(RemoteCard, {
  props: { name: 'Remote.mkv', directory: false, poster: image, deferArtwork: true },
 })
 try {
  expect(local.find('img').exists()).toBe(false)
  expect(remote.find('img').exists()).toBe(false)
  expect(local.get('input').element.checked).toBe(true)
  expect(remote.get('button').attributes('aria-label')).toBe('Remote.mkv')
  await local.trigger('keydown', { key: 'Enter' })
  expect(local.emitted('open')).toHaveLength(1)
  await remote.get('button').trigger('focusin')
  expect(remote.get('img').attributes('src')).toBe(image)
  expect(local.find('img').exists()).toBe(false)
  notify?.([{ target: local.element, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
  await flushPromises()
  expect(local.get('img').attributes('src')).toBe(image)

  const selected = local.get('input').element
  notify?.([{ target: local.element, isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver)
  await flushPromises()
  expect(local.find('img').exists()).toBe(false)
  expect(local.get('input').element).toBe(selected)
  expect(selected.checked).toBe(true)
  await remote.get('button').trigger('focusout', { relatedTarget: document.body })
  expect(remote.find('img').exists()).toBe(false)
  await remote.get('button').trigger('focusin')
  expect(remote.get('img').attributes('src')).toBe(image)
 } finally {
  local.unmount()
  remote.unmount()
 }
})

it('discards a pending offscreen remote preview and restores it from cache on reentry', async () => {
 let notify: IntersectionObserverCallback | undefined
 vi.stubGlobal('IntersectionObserver', class {
  constructor(callback: IntersectionObserverCallback) { notify = callback }
  observe() {}
  unobserve() {}
 })
 let finish!: (value: string) => void
 vi.mocked(nativeCall).mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve }))
 const card = mount(RemoteCard, {
  props: { name: 'Background.mp4', directory: false, sourceId: 'preview-source', fileId: 'background', video: true, deferArtwork: true },
 })
 const visibility = async (isIntersecting: boolean) => {
  notify!([{ target: card.element, isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
  await flushPromises()
 }
 try {
  await visibility(true)
  expect(nativeCall).toHaveBeenCalledTimes(1)
  await visibility(false)
  finish(image)
  await flushPromises()
  expect(card.find('img').exists()).toBe(false)
  await visibility(true)
  expect(card.get('img').attributes('src')).toBe(image)
  expect(nativeCall).toHaveBeenCalledTimes(1)
 } finally {
  card.unmount()
 }
})
