import {expect,it} from 'vitest'
import {musicCatalogHints} from '@/features/media/electron/utils/musicCatalog'
import {guessArtistTitle} from '@/features/media/electron/utils/musicMetadata'
import {ensureArtistTitle} from '@/features/media/electron/store/musiclibrary'

const title='想你就写信 (Live)'
const artist='周杰伦&李硕&张鑫[中国新歌声第二季 第13期]'
const file_name=`${title} - ${artist}.flac`

it('uses the title-first live collaboration filename consistently for library and lyrics',()=>{
  expect(musicCatalogHints({file_name} as any)).toMatchObject({title,artist})
  expect(guessArtistTitle(file_name)).toEqual({title,artist})
})

it.each(['周杰伦 - 夜曲.flac','周杰伦 - 青花瓷 (Live).flac','甲&乙 - 合唱 (Live).flac','普通标题 - 名称.flac'])(
  'retains the artist-first convention for %s',file_name=>{
    const [artist,title]=file_name.replace(/\.flac$/,'').split(' - ')
    expect(musicCatalogHints({file_name} as any)).toMatchObject({title,artist})
    expect(guessArtistTitle(file_name)).toEqual({title,artist})
  })

it('repairs only the old exact filename inversion and preserves source identity and user data',()=>{
  const original={file_name,title:artist,artist:title,metadata_source:'filename',file_id:'selected-local-id',local_url:'mediafile://localhost/local-id',lyric_text:'user lyrics'} as any
  expect(ensureArtistTitle(original)).toEqual({...original,title,artist})
  expect(original.title).toBe(artist)
  for(const metadata_source of ['manual','embedded','online']){
    const protectedTrack={...original,metadata_source}
    expect(ensureArtistTitle(protectedTrack)).toBe(protectedTrack)
  }
  const edited={...original,title:'用户指定标题'}
  expect(ensureArtistTitle(edited)).toBe(edited)
})
