import type { OrderedFile as IAliGetFileModel, OrderedFile as DirData } from '../adapters/orderedFile'


export function OrderNode(order: string, list: DirData[]) {
  const orders = order.split(' ')
  const orderby = orders[0].toLowerCase()
  order = orders[1].toLowerCase()
  if (orderby == 'size' && order == 'asc') return OrderBySizeAsc(list)
  if (orderby == 'size' && order == 'desc') return OrderBySizeDesc(list)
  if (orderby == 'updated_at' && order == 'asc') return OrderByTimeAsc(list)
  if (orderby == 'updated_at' && order == 'desc') return OrderByTimeDesc(list)
  if (orderby == 'name' && order == 'asc') return OrderByNameAsc(list)
  if (orderby == 'name' && order == 'desc') return OrderByNameDesc(list)
  return list
}

export function OrderDir(orderby: string, order: string, list: IAliGetFileModel[]) {
  // 始终将文件夹置顶：先拆分文件夹和文件，分别排序后再合并
  const dirs = list.filter((item) => item.isDir)
  const files = list.filter((item) => !item.isDir)
  const sortFn = (items: IAliGetFileModel[]) => {
    orderby = orderby.toLowerCase()
    order = order.toLowerCase()
    if (orderby == 'size' && order == 'asc') return OrderBySizeAsc(items)
    if (orderby == 'size' && order == 'desc') return OrderBySizeDesc(items)
    if (orderby == 'updated_at' && order == 'asc') return OrderByTimeAsc(items)
    if (orderby == 'updated_at' && order == 'desc') return OrderByTimeDesc(items)
    if (orderby == 'name' && order == 'asc') return OrderByNameAsc(items)
    if (orderby == 'name' && order == 'desc') return OrderByNameDesc(items)
    return items
  }
  return [...sortFn(dirs), ...sortFn(files)]
}

export function OrderFile(orderby: string, order: string, list: IAliGetFileModel[]) {
  const dirs = list.filter((item) => item.isDir)
  const files = list.filter((item) => !item.isDir)
  const sortFn = (items: IAliGetFileModel[]) => {
    orderby = orderby.toLowerCase()
    order = order.toLowerCase()
    if (orderby == 'size' && order == 'asc') return OrderBySizeAsc(items)
    if (orderby == 'size' && order == 'desc') return OrderBySizeDesc(items)
    if (orderby == 'updated_at' && order == 'asc') return OrderByTimeAsc(items)
    if (orderby == 'updated_at' && order == 'desc') return OrderByTimeDesc(items)
    if (orderby == 'name' && order == 'asc') return OrderByNameAsc(items)
    if (orderby == 'name' && order == 'desc') return OrderByNameDesc(items)
    return items
  }
  return [...sortFn(dirs), ...sortFn(files)]
}


interface SortableNameKey {
  normalized: string
  asciiLead: boolean
}

const hanNumberReg = /[零一Ⅰ壹二Ⅱ贰三Ⅲ叁四Ⅳ肆五Ⅴ伍六Ⅵ陆七Ⅶ柒八Ⅷ捌九Ⅸ玖十Ⅹ拾百佰千仟万]/

function isAsciiLetter(value: string): boolean {
  if (!value) return false
  const code = value.charCodeAt(0)
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

export function buildFileNameSortKey(name: string): SortableNameKey {
  const normalized = replaceHanNumber(name)
  return { normalized, asciiLead: isAsciiLetter(normalized) }
}

export function compareFileNameSortKeys(a: SortableNameKey, b: SortableNameKey): number {
  if (a.asciiLead || b.asciiLead) return intlen.compare(a.normalized, b.normalized)
  return intlcn.compare(a.normalized, b.normalized)
}

function sortByPrimaryAndName<T extends { name: string }>(
  list: T[],
  primary: (a: T, b: T) => number,
  descendingName: boolean,
): T[] {
  if (list.length <= 1) return list
  const cache = new Map<string, SortableNameKey>()
  const keyOf = (name: string): SortableNameKey => {
    let key = cache.get(name)
    if (!key) {
      key = buildFileNameSortKey(name)
      cache.set(name, key)
    }
    return key
  }
  return list.sort((a, b) => {
    const diff = primary(a, b)
    if (diff !== 0) return diff
    return descendingName
      ? compareFileNameSortKeys(keyOf(b.name), keyOf(a.name))
      : compareFileNameSortKeys(keyOf(a.name), keyOf(b.name))
  })
}

function sortByNameInPlace<T extends { name: string }>(list: T[], descending: boolean): T[] {
  if (list.length <= 1) return list
  const indexed = list.map((item) => ({ item, key: buildFileNameSortKey(item.name) }))
  indexed.sort(
    descending
      ? (b, a) => compareFileNameSortKeys(a.key, b.key)
      : (a, b) => compareFileNameSortKeys(a.key, b.key),
  )
  for (let i = 0; i < indexed.length; i++) {
    list[i] = indexed[i]!.item
  }
  return list
}

function OrderByTimeAsc(list: { time: number; name: string }[]) {
  return sortByPrimaryAndName(list, (a, b) => a.time - b.time, false)
}

function OrderByTimeDesc(list: { time: number; name: string }[]) {
  return sortByPrimaryAndName(list, (a, b) => b.time - a.time, true)
}

function OrderBySizeAsc(list: { size: number; name: string }[]) {
  return sortByPrimaryAndName(list, (a, b) => a.size - b.size, false)
}

function OrderBySizeDesc(list: { size: number; name: string }[]) {
  return sortByPrimaryAndName(list, (a, b) => b.size - a.size, true)
}

function OrderByNameAsc(list: { name: string }[]) {
  return sortByNameInPlace(list, false)
}

function OrderByNameDesc(list: { name: string }[]) {
  return sortByNameInPlace(list, true)
}

const intlcn = new Intl.Collator(['zh-CN-u-co-pinyin', 'jp', 'en'], { numeric: true })
const intlen = new Intl.Collator(['en', 'zh-CN-u-co-pinyin', 'jp'], { numeric: true })

function replaceHanNumber(a: string): string {
  if (!hanNumberReg.test(a)) return a
  let b = ''
  let c = ''

  for (let i = 0, maxi = a.length; i < maxi; i++) {
    c = a[i]
    switch (c) {
      case '零':
        b += '0'
        break
      case '一':
        b += '1'
        break
      case 'Ⅰ':
        b += '1'
        break
      case '壹':
        b += '1'
        break
      case '二':
        b += '2'
        break
      case 'Ⅱ':
        b += '2'
        break
      case '贰':
        b += '2'
        break
      case '三':
        b += '3'
        break
      case 'Ⅲ':
        b += '3'
        break
      case '叁':
        b += '3'
        break
      case '四':
        b += '4'
        break
      case 'Ⅳ':
        b += '4'
        break
      case '肆':
        b += '4'
        break
      case '五':
        b += '5'
        break
      case 'Ⅴ':
        b += '5'
        break
      case '伍':
        b += '5'
        break
      case '六':
        b += '6'
        break
      case 'Ⅵ':
        b += '6'
        break
      case '陆':
        b += '6'
        break
      case '七':
        b += '7'
        break
      case 'Ⅶ':
        b += '7'
        break
      case '柒':
        b += '7'
        break
      case '八':
        b += '8'
        break
      case 'Ⅷ':
        b += '8'
        break
      case '捌':
        b += '8'
        break
      case '九':
        b += '9'
        break
      case 'Ⅸ':
        b += '9'
        break
      case '玖':
        b += '9'
        break
      case '十':
        b += ''
        break
      case 'Ⅹ':
        b += ''
        break
      case '拾':
        b += ''
        break
      case '百':
        b += ''
        break
      case '佰':
        b += ''
        break
      case '千':
        b += ''
        break
      case '仟':
        b += ''
        break
      case '万':
        b += ''
        break
      default:
        b += c
    }
  }
  return b
}
