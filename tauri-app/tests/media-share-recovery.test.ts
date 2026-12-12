import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { Select, Option } from '@arco-design/web-vue'
import { nextTick } from 'vue'
import MediaShareModal from '@/features/files/electron/MediaShareModal.vue'
import ServerShare from '@/features/servers/ServerShare.vue'
import { openMediaShare, type MediaShareTarget } from '@/features/files/electron/mediaShare'
import { DriveShare } from '@/features/files/adapters/share'
import { normalizeItem } from '@/features/servers/workspace'
import { setLocale } from '@/features/files/electron/i18n'
vi.mock('@/features/files/adapters/share', async original => ({
  ...await original<typeof import('@/features/files/adapters/share')>(),
  supportsCreateShare: () => true,
  shareAccountLabel: (id?: string) => id === 'account-a' ? 'Personal Drive' : 'Work Drive',
  DriveShare: { ApiCreatShare: vi.fn() },
}))
const share = vi.mocked(DriveShare.ApiCreatShare)
const details = 'Fixture Movie\n2026\nAn offline synopsis'
const media: MediaShareTarget = {
  id: 'fixture-film', title: 'Fixture Movie', year: 2026, overview: 'An offline synopsis',
  files: ['account-a', 'account-b'].map((userId, i) => ({
    id: 'same-opaque-id', driveId: 'same-drive', userId, driveServerId: userId, name: ['A.mkv', 'B.mkv'][i],
  })) as MediaShareTarget['files'],
}
const field = (value: string) => [...document.querySelectorAll('textarea')].find(el => !el.closest('[style*="display: none"]') && el.value.includes(value))
const button = (name: string) => {
  const el = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === name)
  if (!el) throw Error('Missing button: ' + name)
  return el
}
const click = async (name: string) => { const el = button(name); el.focus(); el.click(); await flushPromises() }
async function library() {
  const wrapper = mount(MediaShareModal, { attachTo: document.body })
  openMediaShare(media); await flushPromises()
  const pick = async (n: number) => {
    const select = wrapper.getComponent(Select)
    const option = wrapper.findAllComponents(Option)[n]
    select.vm.$emit('update:modelValue', option.props('value')); await flushPromises()
  }
  return { wrapper, pick }
}
let write: ReturnType<typeof vi.fn<(value: string) => Promise<void>>>
const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
beforeEach(() => {
  share.mockReset(); setLocale('zh-CN')
  write = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
})
afterEach(() => {
  if (original) Object.defineProperty(navigator, 'clipboard', original)
  else Reflect.deleteProperty(navigator, 'clipboard')
  setLocale('zh-CN')
})
it('never presents the previous account’s link as the selected file; retry creates only the intended link', async () => {
  const { pick } = await library()
  share.mockResolvedValueOnce({ share_url: 'https://fixture.invalid/A', share_pwd: undefined })
    .mockRejectedValueOnce(new Error('fixture offline'))
    .mockResolvedValueOnce({ share_url: 'https://fixture.invalid/B', share_pwd: 'ABCD' })
  await click('创建文件分享链接')
  expect(field('fixture.invalid/A')).toBeTruthy()
  await pick(1)
  expect(field('fixture.invalid/A')).toBeUndefined()
  await click('创建文件分享链接')
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('fixture offline')
  expect(field('fixture.invalid/A')).toBeUndefined()
  await click('创建文件分享链接')
  await click('复制分享内容')
  expect(write).toHaveBeenLastCalledWith(expect.stringContaining('fixture.invalid/B'))
  expect(field('fixture.invalid/B')?.value).toContain('ABCD')
  expect(share.mock.calls.map(call => call[0])).toEqual(['account-a', 'account-b', 'account-b'])
  await pick(0)
  expect(field('fixture.invalid/A')).toBeTruthy()
  expect(field('fixture.invalid/B')).toBeUndefined()
  expect(share).toHaveBeenCalledTimes(3)
})
it('separates copying details from an already-created public link and recovers a denied copy without republishing', async () => {
  await library()
  share.mockResolvedValueOnce({ share_url: 'https://fixture.invalid/A', share_pwd: undefined })
  await click('创建文件分享链接')
  write.mockRejectedValueOnce(new Error('NotAllowed'))
  await click('复制分享内容')
  const text = field('fixture.invalid/A')!
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('手动复制')
  expect(document.activeElement).toBe(text)
  expect(text.selectionEnd! - text.selectionStart!).toBe(text.value.length)
  await click('复制媒体介绍')
  expect(write).toHaveBeenLastCalledWith(details)
  expect(field('fixture.invalid/A')).toBeTruthy()
  await click('复制分享内容')
  expect(write).toHaveBeenLastCalledWith(expect.stringContaining('fixture.invalid/A'))
  expect(share).toHaveBeenCalledOnce()
  expect(document.querySelector('[role="alert"]')).toBeNull()
})
it('keeps a server description available after the first denied clipboard write and retries in the same dialog', async () => {
  setLocale('en-US')
  const item = normalizeItem({ Id:'m', Type:'Movie', Name:'Fixture Movie', ProductionYear:2026, Overview:'An offline synopsis' }, false)
  mount(ServerShare, { props: { item }, attachTo: document.body })
  write.mockRejectedValueOnce(new Error('NotAllowed'))
  await click('Copy media details')
  const text = field(details)!
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('manually')
  expect(document.activeElement).toBe(text)
  expect(text.selectionEnd! - text.selectionStart!).toBe(text.value.length)
  await click('Copy media details')
  expect(document.querySelector('[role="status"]')?.textContent).toMatch(/copied/i)
  expect(document.querySelector('[role="alert"]')).toBeNull()
})
it('a late copy denial cannot resurrect a prior target or steal focus from another control', async () => {
  const { pick, wrapper } = await library()
  let reject!: () => void
  write.mockImplementationOnce(() => new Promise<void>((_, no) => { reject = () => no(new Error('denied')) }))
  await click('复制媒体介绍')
  await pick(1); reject(); await flushPromises()
  expect(document.querySelector('[role="alert"]')).toBeNull()
  write.mockImplementationOnce(() => new Promise<void>((_, no) => { reject = () => no(new Error('denied')) }))
  await click('复制媒体介绍')
  const other = button('创建文件分享链接'); other.focus()
  expect(document.activeElement, 'keyboard focus moved while write was pending').toBe(other)
  reject(); await flushPromises(); await nextTick()
  expect(other.isConnected, 'other control kept its DOM identity').toBe(true)
  expect(document.activeElement).toBe(other)
  expect(field(details)).toBeTruthy()
  wrapper.unmount()
})

it.each(['success', 'failure'])('does not misattribute a late %s from A to B', async completion => {
  const { wrapper, pick } = await library()
  let finish!: () => void
  share.mockImplementationOnce(() => new Promise((yes, no) => {
    finish = () => completion === 'success' ? yes({ share_url: 'https://fixture.invalid/late-A', share_pwd: undefined }) : no(Error('stale A error'))
  }))
  await click('创建文件分享链接')
  expect(wrapper.getComponent(Select).props('disabled')).toBe(true)
  // A provider/catalog update can replace the active item during the request.
  await pick(1); finish(); await flushPromises()
  expect(field('late-A')).toBeUndefined()
  expect(document.querySelector('[role="alert"]')).toBeNull()
  share.mockResolvedValueOnce({ share_url: 'https://fixture.invalid/current-B', share_pwd: undefined })
  await click('创建文件分享链接')
  expect(field('current-B')).toBeTruthy()
  expect(share.mock.calls.map(call => call[0])).toEqual(['account-a', 'account-b'])
})
it('distinguishes same-named copies from different accounts and deduplicates repeated references', async () => {
  const { wrapper } = await library()
  const files = media.files!.map(f => ({ ...f, name: 'film.mkv' }))
  openMediaShare({ ...media, files: [...files, files[0]] }); await flushPromises()
  const names = wrapper.findAllComponents(Option).map(o => o.text())
  expect(names).toEqual(['film.mkv · Personal Drive · 1/2', 'film.mkv · Work Drive · 2/2'])
})
