import { afterEach, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { compileStyleAsync, parse } from 'vue/compiler-sfc'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import MediaDetailInfo from '@/components/media-detail/MediaDetailInfo.vue'
import ServerDetail from '@/features/servers/electron/ServerDetail.vue'
import { normalizeItem } from '@/features/servers/workspace'

const cards = [
  { id: 'video-0', kind: 'video', title: '4K H264', selected: true, rows: Array.from({ length: 18 }, (_, index) => ({ label: `Video field ${index}`, value: index ? '3840 × 2160' : 'h264' })) },
  { id: 'audio-1', kind: 'audio', title: 'Chinese AAC stereo', selected: true, rows: [{ label: 'Codec', value: 'aac' }, { label: 'Language', value: 'chi' }] },
  { id: 'audio-2', kind: 'audio', title: 'English AAC stereo', selected: false, rows: [{ label: 'Codec', value: 'aac' }, { label: 'Language', value: 'eng' }] },
  { id: 'subtitle-3', kind: 'subtitle', title: 'Chinese ASS', selected: false, rows: [{ label: 'Codec', value: 'ass' }] },
]
const wrappers: ReturnType<typeof mount>[] = []
afterEach(() => { for (const wrapper of wrappers.splice(0)) wrapper.unmount() })
function render(props = {}) {
  const wrapper = mount(MediaDetailInfo, { props: { cards, interactive: true, selectable: true, ...props } })
  wrappers.push(wrapper)
  return wrapper
}
it('keeps real information cards selectable by mouse and keyboard, with inspection on double click', async () => {
  const wrapper = render()
  expect(wrapper.findAll('.detail-media-card')).toHaveLength(4)
  const audio = wrapper.get('[data-media-kind="audio"]')
  const alternate = wrapper.findAll('[data-media-kind="audio"]')[1]!
  for (const card of wrapper.findAll('.detail-media-card')) {
    expect(card.attributes('role')).toBe('button')
    expect(card.attributes('tabindex')).toBe('0')
    expect(card.attributes('data-glass-control')).toBe('off')
  }
  expect(audio.attributes('aria-pressed')).toBe('true')
  await alternate.trigger('click')
  await alternate.trigger('keydown', { key: 'Enter' })
  await alternate.trigger('keydown', { key: ' ' })
  expect(wrapper.emitted('select')).toEqual([[cards[2]], [cards[2]], [cards[2]]])
  await alternate.trigger('dblclick')
  await wrapper.get('button[aria-label="查看English AAC stereo详情"]').trigger('click')
  expect(wrapper.emitted('inspect')).toEqual([[cards[2]], [cards[2]]])
  expect(wrapper.emitted('select')).toHaveLength(3)
  await wrapper.setProps({ cards: cards.map(card => ({ ...card, selected: card.kind === 'audio' ? card.id === 'audio-2' : card.selected })) })
  expect(wrapper.get('.detail-media-card-audio').attributes('aria-pressed')).toBe('false')
  expect(alternate.attributes('aria-pressed')).toBe('true')
  expect(alternate.find('.detail-media-card-selected-badge').exists()).toBe(true)
  expect(audio.find('.detail-media-card-selected-badge').exists()).toBe(false)
})
it('preserves inspection-only and static card behavior', async () => {
  const inspector = render({ selectable: false })
  await inspector.get('.detail-media-card').trigger('keydown', { key: 'Enter' })
  expect(inspector.emitted('inspect')).toEqual([[cards[0]]])
  expect(inspector.get('.detail-media-card').attributes('aria-pressed')).toBeUndefined()
  const staticInfo = render({ interactive: false, selectable: false })
  await staticInfo.get('.detail-media-card').trigger('click')
  expect(staticInfo.emitted('inspect')).toBeUndefined()
  expect(staticInfo.get('.detail-media-card').attributes('role')).toBeUndefined()
})
it('passes the newly selected audio stream through the real server detail playback event', async () => {
  const item = normalizeItem({ Id: 'fixture', Type: 'Movie', Name: 'Fixture', MediaSources: [{ Id: 'source', MediaStreams: [
    { Type: 'Video', Index: 0, Codec: 'h264', Width: 3840, Height: 2160 },
    { Type: 'Audio', Index: 1, Codec: 'aac', Language: 'chi', IsDefault: true },
    { Type: 'Audio', Index: 2, Codec: 'aac', Language: 'eng', IsDefault: false },
  ] }] }, false)
  const wrapper = mount(ServerDetail, {
    props: { item, account: { id: 'fixture-server', providerId: 'emby', name: 'Fixture', baseUrl: 'https://fixture.invalid', authOrigins: [] }, children: [], similar: [], menuEntries: [] },
    global: { plugins: [createPinia()], stubs: { MediaDetailPage: { name: 'DetailShell', emits: ['play'], template: '<main class="media-detail"><button data-test-play @click="$emit(\'play\')">Play</button><slot /></main>' }, ServerArtwork: true, MediaSourceRatings: true } },
  })
  wrappers.push(wrapper)
  const audio = wrapper.findAll('.detail-media-card-audio')
  expect(audio[0]!.attributes('aria-pressed')).toBe('true')
  await audio[1]!.trigger('click')
  expect(audio[0]!.attributes('aria-pressed')).toBe('false')
  expect(audio[1]!.attributes('aria-pressed')).toBe('true')
  await wrapper.get('[data-test-play]').trigger('click')
  expect(wrapper.emitted('play')?.[0]).toEqual([item, { audio: { ordinal: 1, index: 2 } }])
})
it('uses the selected audio on the current episode’s play overlay, without leaking that selection to a different episode',async()=>{
 const episode=(id:string,n:number)=>normalizeItem({Id:id,Type:'Episode',Name:id,IndexNumber:n,MediaSources:[{Id:id+'-version',MediaStreams:[
  {Type:'Video',Index:0,Codec:'h264'},{Type:'Audio',Index:n,Language:'eng',Codec:'aac',IsDefault:true},{Type:'Audio',Index:n+5,Language:'zho',Codec:'aac'},
 ]}]},false)
 const a=episode('First',1),b=episode('Second',2)
 const view=mount(ServerDetail,{props:{item:a,episodes:[a,b],account:{id:'ux-local',providerId:'emby',name:'Fixture',baseUrl:'https://fixture.invalid',authOrigins:[]},children:[],similar:[],menuEntries:[]},
 global:{plugins:[createPinia()],stubs:{MediaDetailPage:{template:'<main><slot/></main>'},ServerArtwork:true,MediaSourceRatings:true}}})
 wrappers.push(view)
 const audio=view.findAll('[data-media-kind="audio"]')
 await audio[1]!.trigger('click')
 await view.get('button[aria-label="播放 First"]').trigger('click')
 await view.get('button[aria-label="播放 Second"]').trigger('click')
 expect(view.emitted('play')).toEqual([[a,{audio:{ordinal:1,index:6}}],[b]])
 await view.get('button[aria-label="选择 Second"]').trigger('click')
 expect(view.get('button[aria-label="选择 Second"]').attributes('aria-pressed')).toBe('true')
})
it('exports real mounted cards with the production detail, server and global CSS for browser geometry checks', async () => {
  const wrapper = render({ file: { source: 'Fixture server', name: 'Fixture.mp4', path: '/fixture/Fixture.mp4' } })
  const componentPath = resolve('src/components/media-detail/MediaDetailInfo.vue')
  const component = parse(readFileSync(componentPath, 'utf8')).descriptor
  const css: string[] = []
  const detailPath = resolve('src/components/media-detail/media-detail.less')
  const detail = await compileStyleAsync({ filename: detailPath, source: readFileSync(detailPath, 'utf8'), preprocessLang: 'less', id: 'detail' })
  expect(detail.errors).toEqual([])
  css.push(detail.code, readFileSync(resolve('src/features/servers/electron/workspace-overrides.css'), 'utf8'), readFileSync(resolve('src/styles/glass-controls.css'), 'utf8'))
  for (const style of component.styles) {
    const result = await compileStyleAsync({ filename: componentPath, source: style.content, scoped: style.scoped, id: (MediaDetailInfo as any).__scopeId })
    expect(result.errors).toEqual([])
    for (const rule of result.code.split('}').filter(rule => rule.includes('{'))) {
      expect(rule.split('{')[0]).toContain('.detail-media-card')
    }
    css.push(result.code)
  }
  if (process.env.MEDIA_SOURCE_CARD_FIXTURE) writeFileSync(process.env.MEDIA_SOURCE_CARD_FIXTURE, `<!doctype html><html><head><style>
    *{box-sizing:border-box}body{margin:0;padding:24px;font:15px Arial,sans-serif}body[arco-theme=dark]{background:#181818;color:white}
    ${css.join('\n')}
    </style></head><body><main class="media-server-workspace server-detail-surface media-detail">${wrapper.html()}</main><button id="ordinary-control">Ordinary action</button></body></html>`)
})
