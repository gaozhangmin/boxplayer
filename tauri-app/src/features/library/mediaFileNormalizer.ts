export interface NormalizedMediaFileDescriptor {
  normalizedFileName: string
  cleanedTitle: string
  searchTitle?: string
  searchTitles?: string[]
  releaseYear?: number
  seasonNumber?: number
  episodeNumber?: number
  episodeNumbers?: number[]
}

const MEDIA_EXTENSIONS = new Set(['mkv', 'mp4', 'm4v', 'avi', 'mov', 'wmv', 'flv', 'ts', 'm2ts', 'webm', 'mpg', 'mpeg', '3gp', 'rmvb', 'asf', 'divx', 'xvid', 'mts', 'vob', 'ogv', 'dv'])
const CHINESE_NUMBER_PATTERN = '[一二三四五六七八九十两零〇\\d]+'
const HAN_CHAR = '[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]'
const CJK_CHAR = '[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]'
const TECHNICAL_TAG_PATTERN = new RegExp(`(?:^|[.\\s_\\-\\[\\]()（）【】])(?:(?:hd)?(?:4320p|2160p|1440p|1080[pi]?|720p|576p|480p|8k|4k)(?:[ ._-]*(?:60|120)fps)?|超高清|uhd|web[ ._-]?(?:dl|rip)?|webrip|bluray|blu[ ._-]?ray|bdrip|bdremux|remux|hdtv|dvd(?:rip)?|h[ ._-]?26[45]|x26[45]|hevc|avc|av1|vvc|vc[ ._-]?1|mpeg[ ._-]?[24]|10[ ._-]?bit|8[ ._-]?bit|aac(?:[ ._-]?\\d+(?:\\.\\d+)?)?|e?[ ._-]?ac[ ._-]?3|dts(?:[ ._-]?hd)?|truehd|ddp(?:[ ._-]?\\d+(?:\\.\\d+)?)?|atmos|flac|opus|hdr(?:10(?:\\+)?|[ ._-]?dv)?|dolby[ ._-]?vision|\\d{2,3}fps|nf|amzn|dsnp|hmax|atvp|proper|repack|imax|hybrid|(?:官方)?(?:中字|中文字幕|字幕)|中英(?:双语|字幕)?|国英(?:双语|字幕)?|(?:国|日|韩|英|粤)(?:语)?(?:中字|字幕)|(?:普通话|国语|日语|英语|粤语|央配|台配|国配|原声)(?:版)?)(?=$|[.\\s_\\-\\[\\]()（）【】]|${CJK_CHAR})`, 'i')
const PROMO_BRACKET_PATTERN = /(?:\[[^\]]*(?:www\.|\.com|\.cn|\.net|\.org|公众号|微信|关注|资源)[^\]]*\]|【[^】]*(?:公众号|微信|关注|资源|www\.|\.com|英语版|国语版|普通话版|粤语版|日语版|央配|台配|国配|内封|字幕|杜比|全\d+集|4k|8k|2160p|1080p)[^】]*】|（[^）]*(?:央配|台配|国配|英语版|国语版|普通话|日语|全\d+集|\d+集|内封|字幕|杜比)[^）]*）|\([^)]*(?:全\d+集|\d+集|完整版)[^)]*\))/gi
const SEASON_RANGE_PARENS_PATTERN = /(?:[(（【][^)）】]*\d+\s*[-~–—]\s*\d+\s*季[^)）】]*[)）】]|\d+\s*[-~–—]\s*\d+\s*季)/g
const EDITION_SUFFIX_PATTERN = /(?:\s+(?:director(?:'|’)?s?\s+cut|extended(?:\s+cut)?|final\s+cut|uncut|unrated|remaster(?:ed)?|restored|dc|导剪版|导演剪辑(?:加长)?版|加长版|重制版|未删减(?:版)?|未分级版|(?:\d+\s*)?周年修复版|修复版))+$/i
const GENERIC_FOLDERS = new Set([
  'tv', 'tv shows', 'shows', 'series', '电视剧', '剧集', '电视', '动漫', 'anime',
  'movie', 'movies', 'film', 'films', '电影', '影片',
  'media', 'library', '媒体库', 'video', 'videos', '视频', 'downloads', '下载',
  '来自分享', '分享', '我的分享', '所有文件', '备用', '资源', '资源库', '新建文件夹', 'new folder', 'untitled folder',
  '日语', '国语', '英语', '粤语', '普通话', '普通话版', '日语版', '国语版', '英语版', '粤语版',
  '央配', '央配版', '台配', '台配版', '国配', '国配版', '原声', '原声版'
])
const SERIES_FOLDERS = new Set(['tv', 'tv shows', 'shows', 'series', '电视剧', '剧集', '电视', '动漫', 'anime'])
const GENERIC_TITLES = new Set(['video', 'movie', 'film', 'sample', 'preview', 'index', '影片', '电影', '视频'])

type SeasonEpisode = { season: number; episode: number }

export class MediaFileNormalizer {
  normalize(fileName: string, folderHint?: string): NormalizedMediaFileDescriptor {
    const mediaName = this.removeMediaExtension(fileName)
    const folderInfo = this.folderInfoFromHint(folderHint)
    const folderTitle = folderInfo?.title
    const folderSeason = this.parseSeasonNumber(folderHint)
    const isSeriesFolder = this.containsSeriesFolder(folderHint)
    const parsedSeasonEpisode = this.parseSeasonEpisode(mediaName, folderSeason, folderTitle !== undefined || isSeriesFolder)
    const leadingSeasonEp = !parsedSeasonEpisode && folderSeason !== undefined && folderTitle !== undefined
      ? this.leadingSeasonFolderEpisode(mediaName)
      : undefined
    const nameSeason = this.parseSeasonNumberInName(mediaName)
    const seasonEpisode = parsedSeasonEpisode
      ?? this.standaloneEpisode(mediaName, folderSeason)
      ?? (leadingSeasonEp !== undefined ? { season: folderSeason!, episode: leadingSeasonEp } : undefined)
    if (seasonEpisode && !this.hasExplicitSeasonInName(mediaName) && folderSeason !== undefined) {
      seasonEpisode.season = folderSeason
    }
    const chainedEpisodes = this.parseChainedEpisodes(mediaName)
    const multipleEpisodes = mediaName.match(/S\d{1,2}[ ._-]*E(\d{1,3})\s*-\s*E?(\d{1,3})(?!\d)/i)
    const episodeNumbers = chainedEpisodes
      ?? (multipleEpisodes && Number(multipleEpisodes[2]) > Number(multipleEpisodes[1]) && Number(multipleEpisodes[2]) - Number(multipleEpisodes[1]) < 100
        ? Array.from({ length: Number(multipleEpisodes[2]) - Number(multipleEpisodes[1]) + 1 }, (_, index) => Number(multipleEpisodes[1]) + index)
        : undefined)
    const cleanSourceName = mediaName.replace(PROMO_BRACKET_PATTERN, ' ')
    const titleRegion = this.titleRegion(cleanSourceName, seasonEpisode !== undefined)
    const yearInfo = this.extractReleaseYear(titleRegion, cleanSourceName)
    const releaseYear = yearInfo?.year ?? ((seasonEpisode && seasonEpisode.season > 1) ? undefined : folderInfo?.year)
    const cleanedTitle = this.cleanTitle(titleRegion, yearInfo?.year)

    const preferFolderPrimary = Boolean((leadingSeasonEp !== undefined || this.isStandaloneEpisodeName(mediaName)) && folderTitle)
    const searchTitles: string[] = []
    const pushTitle = (candidate?: string) => {
      const value = candidate?.trim()
      if (!value || !MediaFileNormalizer.isSearchableTitle(value) || GENERIC_TITLES.has(value.toLowerCase())) return
      if (!searchTitles.includes(value)) searchTitles.push(value)
    }

    if (preferFolderPrimary) {
      pushTitle(folderTitle)
      this.appendEditionStripped(folderTitle!, pushTitle)
    }
    if (!preferFolderPrimary && MediaFileNormalizer.isSearchableTitle(cleanedTitle)) {
      pushTitle(cleanedTitle)
      if (yearInfo?.cnAttached) pushTitle(this.cleanTitle(titleRegion))
      this.appendEditionStripped(cleanedTitle, pushTitle)
    }
    if (searchTitles.length === 0 && folderTitle) {
      pushTitle(folderTitle)
      this.appendEditionStripped(folderTitle, pushTitle)
    }

    if (seasonEpisode) {
      pushTitle(folderTitle)
      for (const existing of [...searchTitles]) {
        if (existing.endsWith('精彩集')) pushTitle(existing.slice(0, -3).trim())
      }
    } else {
      for (const existing of [...searchTitles]) {
        this.appendMovieTrailingOne(existing, pushTitle)
      }
    }
    for (const existing of [...searchTitles]) {
      this.appendBilingualSplits(existing, pushTitle)
      this.appendAlphaIndexStripped(existing, pushTitle)
    }

    const searchTitle = searchTitles[0]

    return {
      normalizedFileName: mediaName.replace(/\s/g, '').toLowerCase(),
      cleanedTitle,
      searchTitle,
      ...(searchTitles.length > 1 ? { searchTitles } : {}),
      releaseYear,
      seasonNumber: seasonEpisode?.season,
      episodeNumber: seasonEpisode?.episode,
      ...(episodeNumbers ? { episodeNumbers } : {})
    }
  }

  static isSearchableTitle(title: string): boolean {
    const compactTitle = title.replace(/\s/g, '')
    return /^\d{4}$/.test(compactTitle) || (compactTitle.length > 0 && !/^\d+$/.test(compactTitle) && /\p{L}/u.test(compactTitle))
  }

  private stripLeadingMetadataPrefix(value: string): string {
    let working = value
    while (true) {
      const match = working.match(/^\s*(?:\[[^\]]+\]|【[^】]+】)\s*/)
      if (!match || !match[0]) break
      const candidate = working.slice(match[0].length)
      if (!MediaFileNormalizer.isSearchableTitle(this.cleanTitle(candidate))) break
      working = candidate
    }
    return working
  }

  private titleRegion(name: string, includeLooseMarkers = false): string {
    const trimmed = this.stripLeadingMetadataPrefix(name)
    const epIdx = this.seasonEpisodeIndex(trimmed, includeLooseMarkers)
    const techIdx = this.technicalTagIndex(trimmed)
    const boundaries = [epIdx, techIdx].filter((value): value is number => value !== undefined)
    if (boundaries.length === 0) return trimmed
    const boundary = Math.min(...boundaries)
    const prefix = trimmed.slice(0, boundary)
    if (techIdx === boundary) {
      return prefix.replace(/\s*(?:\[[^\]]*\]?|\([^)]*\)?|（[^）]*）?|【[^】]*】?)\s*$/, '')
    }
    return prefix
  }

  private extractReleaseYear(titleRegion: string, originalName: string): { year: number; cnAttached: boolean } | undefined {
    const bracketed = originalName.match(/[\(\[（【](19\d{2}|20\d{2})[\)\]）】]/)
    if (bracketed && this.cleanTitle(titleRegion, Number(bracketed[1])).length > 0) {
      return { year: Number(bracketed[1]), cnAttached: false }
    }

    const separated = titleRegion.match(/(?:^|[.\s_-])(19\d{2}|20\d{2})(?=$|[.\s_-])/)
    if (separated && this.cleanTitle(titleRegion, Number(separated[1])).length > 0) {
      return { year: Number(separated[1]), cnAttached: false }
    }

    const cnAttached = titleRegion.match(new RegExp(`${HAN_CHAR}(19\\d{2}|20\\d{2})(?=$|[.\\s_-])`))
    if (cnAttached && this.cleanTitle(titleRegion, Number(cnAttached[1])).length > 0) {
      return { year: Number(cnAttached[1]), cnAttached: true }
    }
    return undefined
  }

  private cleanTitle(value: string, releaseYear?: number): string {
    let title = value
    if (releaseYear) {
      title = title
        .replace(new RegExp(`[\\(\\[（【]${releaseYear}[\\)\\]）】]`, 'g'), ' ')
        .replace(new RegExp(`(?:^|[.\\s_-])${releaseYear}(?=$|[.\\s_-])`), ' ')
        .replace(new RegExp(`(${HAN_CHAR})${releaseYear}(?=$|[.\\s_-])`), '$1 ')
    }
    title = this.stripLeadingMetadataPrefix(title)
    title = title.replace(/^\s*no\.?\s*\d+\s*[|｜]\s*/i, '')
    return title
      .replace(/[.+_\-=|/\\;:,'!?~"%#$&*<>｜[\](){}（）【】]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  }

  private parseChainedEpisodes(name: string): number[] | undefined {
    const chain = name.match(/(?:^|[^A-Za-z0-9])S(?:eason)?[ ._-]*(\d{1,3})((?:[ ._]*E(?:p(?:isode)?)?[ ._-]*\d{1,4}){2,})(?![A-Za-z0-9])/i)
    if (!chain) return undefined
    const eps = [...chain[2].matchAll(/E(?:p(?:isode)?)?[ ._-]*(\d{1,4})/gi)].map(m => Number(m[1]))
    const unique = [...new Set(eps)].sort((a, b) => a - b)
    return unique.length >= 2 ? unique : undefined
  }

  private parseSeasonNumberInName(name: string): number | undefined {
    const season = name.match(/(?<![A-Za-z0-9])(?:SE?|Season)[ ._-]*0*(\d{1,3})(?![A-Za-z0-9])/i)
    if (season) return Number(season[1])
    const chinese = name.match(new RegExp(`第(${CHINESE_NUMBER_PATTERN})季`))
    return chinese ? this.parseNumber(chinese[1]) : undefined
  }

  private hasExplicitSeasonInName(name: string): boolean {
    return new RegExp(`(?:^|[^A-Za-z0-9])(?:SE?|Season)[ ._-]*\\d|\\d{1,2}x\\d|第${CHINESE_NUMBER_PATTERN}季`, 'i').test(name)
  }

  private parseSeasonEpisode(name: string, folderSeason?: number, hasSeriesContext = false): SeasonEpisode | undefined {
    const chain = name.match(/(?:^|[^A-Za-z0-9])S(?:eason)?[ ._-]*(\d{1,3})(?:[ ._]*E(?:p(?:isode)?)?[ ._-]*(\d{1,4})){2,}(?![A-Za-z0-9])/i)
    if (chain) {
      const firstEp = name.slice(chain.index!).match(/E(?:p(?:isode)?)?[ ._-]*(\d{1,4})/i)
      if (firstEp) return { season: Number(chain[1]), episode: Number(firstEp[1]) }
    }
    const nameSeason = this.parseSeasonNumberInName(name)
    const fallbackSeason = nameSeason ?? folderSeason ?? 1
    const patterns: RegExp[] = [
      /(?:^|[^A-Za-z0-9])S(?:eason)?[ ._-]*(\d{1,2})[ ._-]*E(?:pisode)?[ ._-]*(\d{1,3})(?![A-Za-z0-9])/i,
      /(?:^|[^A-Za-z0-9])S(?:eason)?[ ._-]*(\d{1,2})[._-]+(\d{1,3})(?![A-Za-z0-9])/i,
      /(?:^|[^A-Za-z0-9])(\d{1,2})x(\d{1,3})(?![A-Za-z0-9])/i,
      new RegExp(`第(${CHINESE_NUMBER_PATTERN})季.*?第(${CHINESE_NUMBER_PATTERN})(?:集|话)`)
    ]

    for (const pattern of patterns) {
      const match = name.match(pattern)
      if (!match) continue
      const season = this.parseNumber(match[1])
      const episode = this.parseNumber(match[2])
      if (season !== undefined && episode !== undefined) return { season, episode }
    }

    const markerEpisode = name.match(/(?:^|[^A-Za-z0-9])(?:Episode|Ep|E)[ ._-]*(?!(?:19|20)\d{2}(?!\d))(\d{1,4})(?![A-Za-z0-9])/i)
    if (markerEpisode) return { season: fallbackSeason, episode: Number(markerEpisode[1]) }

    const chineseEpisode = name.match(new RegExp(`第(${CHINESE_NUMBER_PATTERN})(?:集|话)`))
    const episode = chineseEpisode ? this.parseNumber(chineseEpisode[1]) : undefined
    if (episode !== undefined) return { season: fallbackSeason, episode }

    const animeEp = name.match(/\s[-–—]\s*0*(\d{1,4})(?:v\d+)?(?=$|[ ._\-[(])/i)
    if (animeEp) return { season: fallbackSeason, episode: Number(animeEp[1]) }

    if (nameSeason !== undefined || folderSeason !== undefined || hasSeriesContext) {
      const trailingEp = name.match(/(?:\s+|_+)0*(\d{1,3})(?:v\d+)?\s*$/i)
      if (trailingEp) return { season: fallbackSeason, episode: Number(trailingEp[1]) }
    }
    return undefined
  }

  private seasonEpisodeIndex(name: string, includeLooseMarkers = false): number | undefined {
    const patterns: RegExp[] = [
      /(?:^|[^A-Za-z0-9])S(?:eason)?[ ._-]*\d{1,3}(?:[ ._-]*E(?:p(?:isode)?)?[ ._-]*\d{1,4}){2,}(?![A-Za-z0-9])/i,
      /(?:^|[^A-Za-z0-9])S(?:eason)?[ ._-]*\d{1,2}[ ._-]*E(?:pisode)?[ ._-]*\d{1,3}(?![A-Za-z0-9])/i,
      /(?:^|[^A-Za-z0-9])S(?:eason)?[ ._-]*\d{1,2}[._-]+\d{1,3}(?![A-Za-z0-9])/i,
      /(?:^|[^A-Za-z0-9])\d{1,2}x\d{1,3}(?![A-Za-z0-9])/i,
      new RegExp(`第${CHINESE_NUMBER_PATTERN}季.*?第${CHINESE_NUMBER_PATTERN}(?:集|话)`),
      /(?:^|[^A-Za-z0-9])(?:Episode|Ep|E)[ ._-]*(?!(?:19|20)\d{2}(?!\d))\d{1,4}(?![A-Za-z0-9])/i,
      new RegExp(`第${CHINESE_NUMBER_PATTERN}(?:集|话)`)
    ]
    if (includeLooseMarkers) {
      patterns.push(
        /(?:^|[^A-Za-z0-9])(?:SE?|Season)[ ._-]*0*\d{1,3}(?![A-Za-z0-9])/i,
        new RegExp(`第${CHINESE_NUMBER_PATTERN}季`),
        /\s[-–—]\s*0*\d{1,4}(?:v\d+)?(?=$|[ ._\-[(])/i,
        /(?:\s+|_+)0*\d{1,3}(?:v\d+)?\s*$/i
      )
    }
    const indexes = patterns.map(pattern => name.search(pattern)).filter(index => index >= 0)
    return indexes.length > 0 ? Math.min(...indexes) : undefined
  }

  private isStandaloneEpisodeName(name: string): boolean {
    return /^\s*(?:\[[^\]]+\]\s*)*0*\d{1,3}[.\s_-]*$/i.test(this.titleRegion(name))
  }

  private leadingSeasonFolderEpisode(name: string): number | undefined {
    const match = name.match(/^\s*(?:CE|EP?)?0*(\d{1,3})(?:\s*[-–—.]\s*|\s+)(?=\S)/i)
    if (!match) return undefined
    const n = Number(match[1])
    return n >= 1 && n <= 500 ? n : undefined
  }

  private standaloneEpisode(name: string, folderSeason?: number): SeasonEpisode | undefined {
    const match = this.titleRegion(name).match(/^\s*0*(\d{1,3})[.\s_-]*$/)
    return match && folderSeason !== undefined ? { season: folderSeason, episode: Number(match[1]) } : undefined
  }

  private parseSeasonNumber(folderHint?: string): number | undefined {
    if (!folderHint) return undefined
    for (const component of this.folderComponents(folderHint).reverse()) {
      const season = component.match(/(?<![A-Za-z0-9])(?:SE?|Season)[ ._-]*0*(\d{1,3})(?![A-Za-z0-9])/i)
      if (season) return Number(season[1])
      const chinese = component.match(new RegExp(`第(${CHINESE_NUMBER_PATTERN})季`))
      const value = chinese ? this.parseNumber(chinese[1]) : undefined
      if (value !== undefined) return value
    }
    return undefined
  }

  private containsSeriesFolder(folderHint?: string): boolean {
    return folderHint ? this.folderComponents(folderHint).some(c => SERIES_FOLDERS.has(c.toLowerCase())) : false
  }

  private folderInfoFromHint(folderHint?: string): { title: string; year?: number } | undefined {
    if (!folderHint) return undefined
    const components = this.folderComponents(folderHint)
    for (let i = components.length - 1; i >= 0; i--) {
      const rawComponent = components[i]!
      let candidate = rawComponent.replace(PROMO_BRACKET_PATTERN, ' ').replace(SEASON_RANGE_PARENS_PATTERN, ' ')
      const seasonMatch = candidate.match(/(?<![A-Za-z0-9])(?:SE?|Season)[ ._-]*0*\d{1,3}(?![A-Za-z0-9])/i)
        || candidate.match(new RegExp(`第${CHINESE_NUMBER_PATTERN}季`))
      if (seasonMatch && seasonMatch.index !== undefined) {
        const before = candidate.slice(0, seasonMatch.index).trim()
        const after = candidate.slice(seasonMatch.index + seasonMatch[0].length).trim()
        if (!before && (!after || /^(?:最终季|4k|8k|2160p|1080p|720p)/i.test(after))) continue
        candidate = `${before} ${after}`.trim()
      }
      candidate = candidate.replace(/(?:全|共)\s*\d{1,3}\s*(?:集|话)\s*$/, '')
      candidate = candidate.replace(/^(?:美剧|英剧|日剧|韩剧|国产剧|港剧|台剧)\s+/, '')
      candidate = this.stripLeadingMetadataPrefix(candidate)
      const techIdx = this.technicalTagIndex(candidate)
      if (techIdx !== undefined) candidate = candidate.slice(0, techIdx)
      const yearInfo = this.extractReleaseYear(candidate, rawComponent)
      const title = this.cleanTitle(candidate, yearInfo?.year)
      if (MediaFileNormalizer.isSearchableTitle(title) && !GENERIC_FOLDERS.has(title.toLowerCase())) {
        return { title, year: yearInfo?.year }
      }
    }
    return undefined
  }

  private appendEditionStripped(title: string, push: (v?: string) => void): void {
    const match = title.match(EDITION_SUFFIX_PATTERN)
    if (match && match.index !== undefined) push(title.slice(0, match.index).trim())
  }

  private appendMovieTrailingOne(title: string, push: (v?: string) => void): void {
    const trimmed = title.trim()
    if (!trimmed.endsWith('1') || trimmed.length < 2) return
    const prev = trimmed[trimmed.length - 2]!
    if (prev === ' ' || new RegExp(HAN_CHAR).test(prev)) push(trimmed.slice(0, -1).trim())
  }

  private appendBilingualSplits(title: string, push: (v?: string) => void): void {
    const cjkRe = new RegExp(CJK_CHAR)
    const hasCjk = [...title].some(ch => cjkRe.test(ch))
    const hasLatin = /[A-Za-z]/.test(title)
    if (!hasCjk || !hasLatin) return
    const cjkTokens: string[] = []
    const latinTokens: string[] = []
    let last: 'C' | 'L' | '' = ''
    for (const token of title.trim().split(/\s+/)) {
      const tc = [...token].some(ch => cjkRe.test(ch))
      const tl = /[A-Za-z]/.test(token)
      if (tc && !tl) { cjkTokens.push(token); last = 'C' }
      else if (tl && !tc) { latinTokens.push(token); last = 'L' }
      else if (tc && tl) {
        let sc = '', sl = ''
        for (const ch of token) {
          if (cjkRe.test(ch)) sc += ch
          else if (/[A-Za-z]/.test(ch)) sl += ch
          else if (/\d/.test(ch)) { if (sl && !sc) sl += ch; else sc += ch }
        }
        if (sc) cjkTokens.push(sc)
        if (sl) latinTokens.push(sl)
      } else if (last === 'L') latinTokens.push(token)
      else cjkTokens.push(token)
    }
    const c = cjkTokens.join(' ').trim()
    const l = latinTokens.join(' ').trim()
    if (c.length >= 2) push(c)
    if (l.length >= 2) push(l)
  }

  private appendAlphaIndexStripped(title: string, push: (v?: string) => void): void {
    if (new RegExp(`^[a-z] ${HAN_CHAR}{3,}`).test(title)) push(title.slice(2))
  }

  private folderComponents(folderHint: string): string[] {
    const components = folderHint.split(/[\\/]/).filter(Boolean)
    const last = components[components.length - 1]
    if (last && this.removeMediaExtension(last) !== last) components.pop()
    return components
  }

  private technicalTagIndex(value: string): number | undefined {
    const match = TECHNICAL_TAG_PATTERN.exec(value)
    return match?.index
  }

  private removeMediaExtension(value: string): string {
    const match = value.match(/\.([^.]+)$/)
    return match && MEDIA_EXTENSIONS.has(match[1].toLowerCase()) ? value.slice(0, -match[0].length) : value
  }

  private parseNumber(value: string): number | undefined {
    if (/^\d+$/.test(value)) return Number(value)
    const digits: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
    let result = 0
    let current = 0
    for (const character of value) {
      if (character === '十') {
        result += Math.max(current, 1) * 10
        current = 0
      } else if (digits[character] !== undefined) {
        current = digits[character]
      } else {
        return undefined
      }
    }
    const number = result + current
    return number > 0 ? number : undefined
  }
}

export const mediaFileNormalizer = new MediaFileNormalizer()
