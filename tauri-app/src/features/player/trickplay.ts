import { computed, ref, watch, type Ref } from 'vue'
import { accountsList, endpoint, json } from '@/features/sources/transport'
import { serverArtwork } from '@/features/sources/serverMetadata'
import type { Account } from '@/features/sources/contracts'
import type { PlayerSnapshot } from '@/platform/contracts'
import { isJellyfinID } from './serverSegments'

export interface TrickplayGrid {
  width: number
  height: number
  columns: number
  rows: number
  interval: number
  count: number
}

const idKey = (value: string) => value.replaceAll('-', '').toLowerCase()

export function parseTrickplay(value: unknown, version: string): TrickplayGrid | undefined {
  if (!value || typeof value !== 'object' || !('Items' in value) || !Array.isArray(value.Items)) return
  const versions = value.Items[0]?.Trickplay
  if (!versions || typeof versions !== 'object') return
  const grids = Object.entries(versions).find(([id]) => idKey(id) === idKey(version))?.[1]
  if (!grids || typeof grids !== 'object') return

  const candidates: TrickplayGrid[] = []
  for (const info of Object.values(grids)) {
    if (!info) continue
    const { Width: width, Height: height, TileWidth: columns, TileHeight: rows, Interval: interval, ThumbnailCount: count } = info
    if (![width, height, columns, rows, interval, count].every(number => Number.isSafeInteger(number) && number > 0)) continue
    if (width * columns > 8192 || height * rows > 8192 || width * columns * height * rows > 16_000_000) continue
    candidates.push({ width, height, columns, rows, interval, count })
  }
  return candidates.sort((a, b) => Math.abs(a.width - 320) - Math.abs(b.width - 320) || a.width - b.width)[0]
}

export function trickplayFrame(grid: TrickplayGrid, seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return
  const index = Math.min(grid.count - 1, Math.floor(seconds * 1000 / grid.interval))
  const tiles = grid.columns * grid.rows
  const cell = index % tiles
  return { sheet: Math.floor(index / tiles), column: cell % grid.columns, row: Math.floor(cell / grid.columns) }
}

interface Source { account: Account; item: string; version: string; grid: TrickplayGrid }

export function useTrickplayPreview(snapshot: Readonly<Ref<PlayerSnapshot>>, position: Readonly<Ref<number | null>>) {
  const source = ref<Source>()
  const tile = ref<{ sheet: number; url: string }>()
  const frame = computed(() => source.value && position.value !== null
    ? trickplayFrame(source.value.grid, position.value)
    : undefined)

  watch(
    [() => snapshot.value.sessionId, () => snapshot.value.sourceId, () => snapshot.value.itemId,
      () => snapshot.value.serverPlayback?.mediaSourceId],
    async ([session, accountId, item, version], _, onCleanup) => {
      source.value = undefined
      if (!session || !version || !isJellyfinID(item) || !isJellyfinID(version)) return
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      try {
        const account = (await accountsList()).find(candidate => candidate.id === accountId && candidate.providerId === 'jellyfin')
        if (!account || controller.signal.aborted) return
        const query = new URLSearchParams({ ids: item, fields: 'Trickplay', userId: account.userId || '' })
        const response = await json<unknown>(account, 'GET', endpoint(account, `Items?${query}`), undefined, JSON.parse, {}, controller.signal)
        const grid = parseTrickplay(response, version)
        if (grid && !controller.signal.aborted) source.value = { account, item, version, grid }
      } catch {
        // Missing optional artwork leaves the existing timeline usable.
      }
    },
    { immediate: true },
  )

  watch([source, () => frame.value?.sheet], ([current, sheet], _, onCleanup) => {
    tile.value = undefined
    if (!current || sheet === undefined) return
    let active = true
    let url: string | undefined
    const timer = setTimeout(async () => {
      try {
        const query = new URLSearchParams({ mediaSourceId: current.version })
        url = await serverArtwork(current.account, `Videos/${encodeURIComponent(current.item)}/Trickplay/${current.grid.width}/${sheet}.jpg?${query}`)
        if (active) tile.value = { sheet, url }
        else URL.revokeObjectURL(url)
      } catch {
        // A tile can disappear while the server regenerates thumbnails.
      }
    }, 90)
    onCleanup(() => {
      active = false
      clearTimeout(timer)
      if (url) URL.revokeObjectURL(url)
    })
  })

  return computed(() => {
    const grid = source.value?.grid
    const current = frame.value
    if (!grid || !current || tile.value?.sheet !== current.sheet) return
    const percent = (index: number, count: number) => count === 1 ? '0%' : `${100 * index / (count - 1)}%`
    return {
      backgroundImage: `url("${tile.value.url}")`,
      backgroundSize: `${grid.columns * 100}% ${grid.rows * 100}%`,
      backgroundPosition: `${percent(current.column, grid.columns)} ${percent(current.row, grid.rows)}`,
      aspectRatio: `${grid.width} / ${grid.height}`,
    }
  })
}
