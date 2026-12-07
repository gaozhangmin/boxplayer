import { computed, nextTick, onActivated, onDeactivated, ref, shallowRef, watch, type Ref } from 'vue'
import { FILE_PREVIEW_MARGIN_PX } from './observeFilePreview'

interface DirectoryFile { file_id: string; drive_id: string }
interface Geometry { columns: number; width: number; height: number; top: number; estimate: number; gap: number; paddingTop: number }
type Entry<File> =
  | { kind: 'file'; key: string; index: number; file: File }
  | { kind: 'spacer'; key: string; height: number }

const LIST_OVERSCAN_ROWS = 3

/** Offsets include the following gap; subtract it at a window or scroll extent boundary. */
export function directoryRowOffsets(rows: number, estimate: number, measured: ReadonlyMap<number, number>) {
  const offsets = new Float64Array(rows + 1)
  for (let row = 0; row < rows; row++) offsets[row + 1] = offsets[row] + (measured.get(row) ?? estimate)
  return offsets
}

export function directoryRowAt(offsets: Float64Array, position: number) {
  let start = 0
  let end = offsets.length - 1
  while (start < end) {
    const middle = start + Math.floor((end - start + 1) / 2)
    if (offsets[middle] <= position) start = middle
    else end = middle - 1
  }
  return Math.min(start, Math.max(0, offsets.length - 2))
}

export function directoryVisibleRows(offsets: Float64Array, top: number, height: number, list: boolean) {
  const rows = offsets.length - 1
  const buffer = list ? 0 : FILE_PREVIEW_MARGIN_PX
  const extraRows = list ? LIST_OVERSCAN_ROWS : 0
  return {
    first: Math.max(0, directoryRowAt(offsets, top - buffer) - extraRows),
    end: Math.min(rows, directoryRowAt(offsets, top + height + buffer) + extraRows + 1),
  }
}

export function useDirectoryWindow<File extends DirectoryFile>(
  element: Ref<HTMLElement | undefined>, items: Readonly<Ref<readonly File[]>>,
  list: Readonly<Ref<boolean>>, enabled: Readonly<Ref<boolean>>,
) {
  const active = ref(true)
  onActivated(() => { active.value = true })
  onDeactivated(() => { active.value = false })
  const geometry = shallowRef<Geometry>({ columns: 1, width: 0, height: 600, top: 0, estimate: 172, gap: 0, paddingTop: 0 })
  const measured = shallowRef(new Map<number, number>())
  const focused = ref<string>()
  const focusedIndex = computed(() => focused.value === undefined ? -1
    : items.value.findIndex(file => file.file_id === focused.value))
  const columnCount = computed(() => geometry.value.columns)
  const stride = computed(() => geometry.value.estimate)
  const rowGap = computed(() => geometry.value.gap)
  const rows = computed(() => Math.ceil(items.value.length / columnCount.value))
  const offsets = computed(() => directoryRowOffsets(rows.value, stride.value, measured.value))
  const visibleRows = computed((previous?: { first: number; end: number }) => {
    const { top, height } = geometry.value
    const { first, end } = directoryVisibleRows(offsets.value, top, height, list.value)
    return previous?.first === first && previous.end === end ? previous : { first, end }
  })
  const rendered = computed<Entry<File>[]>(() => {
    if (!enabled.value) return items.value.map((file, index) => ({ kind: 'file', key: `file:${file.file_id}`, index, file }))
    const columns = columnCount.value
    const gap = rowGap.value
    const positions = offsets.value
    const { first, end } = visibleRows.value
    const spans = [[first, end]]
    if (focusedIndex.value >= 0) {
      const row = Math.floor(focusedIndex.value / columns)
      if (row < first) spans.unshift([row, row + 1])
      if (row >= end) spans.push([row, row + 1])
    }

    let previous = 0
    const entries: Entry<File>[] = []
    for (const [from, to] of spans) {
      if (from > previous) entries.push({ kind: 'spacer', key: `before-${from}`, height: positions[from] - positions[previous] - gap })
      for (let index = from * columns; index < Math.min(to * columns, items.value.length); index++) {
        const file = items.value[index]
        entries.push({ kind: 'file', key: `file:${file.file_id}`, index, file })
      }
      previous = to
    }
    if (previous < rows.value) entries.push({ kind: 'spacer', key: 'tail', height: positions[rows.value] - positions[previous] - gap })
    return entries
  })

  let scroller: HTMLElement | undefined
  let observer: ResizeObserver | undefined
  let frame: number | undefined
  let measureSizes = false
  const observed = new Set<Element>()
  function observeCards() {
    if (!scroller || !element.value) return
    const cards = new Set(Array.from(element.value.querySelectorAll(':scope > [data-directory-index]')))
    for (const card of observed) if (!cards.has(card)) observer?.unobserve(card)
    for (const card of cards) if (!observed.has(card)) observer?.observe(card)
    observed.clear()
    for (const card of cards) observed.add(card)
    if (!observer) schedule(true)
  }

  function updateGeometry() {
    frame = undefined
    const grid = element.value
    if (!grid || !scroller || !grid.clientWidth) return
    const viewport = scroller.getBoundingClientRect()
    const current = geometry.value
    let next = current
    if (measureSizes || !current.width) {
      measureSizes = false
      const style = getComputedStyle(grid)
      const columns = list.value ? 1 : Math.max(1, style.gridTemplateColumns.trim().split(/\s+/).length)
      const gap = parseFloat(style.rowGap) || 0
      const width = grid.clientWidth
      const paddingTop = parseFloat(style.paddingTop) || 0
      if (width !== current.width || columns !== current.columns || gap !== current.gap || paddingTop !== current.paddingTop) {
        const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
        const columnGap = parseFloat(style.columnGap) || 0
        const cardWidth = (width - padding - (columns - 1) * columnGap) / columns
        const estimate = list.value ? (items.value[0]?.drive_id === 'local' ? 172 : 162) : cardWidth * 1.5 + 27 + gap
        next = { ...current, width, columns, gap, paddingTop, estimate: Math.max(1, estimate) }
        measured.value = new Map()
        // Existing DOM rows still use the previous columns until Vue patches the spacers.
        void nextTick(() => schedule(true))
      } else {
        const heights = new Map<number, number>()
        for (const card of observed) {
          const index = Number((card as HTMLElement).dataset.directoryIndex)
          const height = card.getBoundingClientRect().height
          if (!(height > 0)) continue
          const row = Math.floor(index / columns)
          heights.set(row, Math.max(heights.get(row) ?? 0, height + gap))
        }
        let updated: Map<number, number> | undefined
        const top = viewport.top + scroller.clientTop - grid.getBoundingClientRect().top - paddingTop
        const anchor = directoryRowAt(offsets.value, top)
        const anchorBefore = offsets.value[anchor]
        for (const [row, size] of heights) {
          if (Math.abs((measured.value.get(row) ?? next.estimate) - size) < .01) continue
          updated ??= new Map(measured.value)
          updated.set(row, size)
        }
        if (updated) {
          measured.value = updated
          const correction = offsets.value[anchor] - anchorBefore
          const scrollTop = scroller.scrollTop
          if (top > 0 && Math.abs(correction) > .5) {
            void nextTick(() => {
              if (scroller && Math.abs(scroller.scrollTop - scrollTop) < 1) scroller.scrollTop += correction
            })
          }
        }
      }
    }
    const top = viewport.top + scroller.clientTop - grid.getBoundingClientRect().top - next.paddingTop
    const height = scroller.clientHeight
    if (top !== current.top || height !== current.height || next !== current) geometry.value = { ...next, top, height }
  }
  function schedule(sizes = false) {
    measureSizes ||= sizes
    if (frame === undefined && scroller) frame = requestAnimationFrame(updateGeometry)
  }
  const onScroll = () => schedule()
  const onResize = () => schedule(true)
  watch(() => active.value && enabled.value ? element.value : undefined, (grid, _, cleanup) => {
    scroller = grid?.closest<HTMLElement>('.files-browser') ?? undefined
    if (!grid || !scroller) return
    const viewport = scroller
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => schedule(true))
      observer.observe(grid)
      observer.observe(viewport)
    }
    observeCards()
    viewport.addEventListener('scroll', onScroll, { passive: true })
    if (!observer) window.addEventListener('resize', onResize)
    schedule(true)
    cleanup(() => {
      observer?.disconnect()
      observer = undefined
      observed.clear()
      viewport.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      scroller = undefined
    })
  }, { flush: 'post' })
  watch(rendered, observeCards, { flush: 'post' })
  watch([items, list], ([next, mode], [previous, priorMode]) => {
    // Appending a page preserves measurements of complete pre-existing rows.
    const previousRowsStillMatch = next.length >= previous.length && previous.every((file, index) =>
      file.file_id === next[index].file_id && file.drive_id === next[index].drive_id)
    if (mode !== priorMode || !previousRowsStillMatch) {
      measured.value = new Map()
    } else if (next.length > previous.length && previous.length % columnCount.value) {
      const heights = new Map(measured.value)
      heights.delete(Math.floor(previous.length / columnCount.value))
      measured.value = heights
    }
    schedule(true)
  }, { flush: 'post' })

  function updateFocus(target: EventTarget | null) {
    const item = target instanceof Element ? target.closest<HTMLElement>('[data-directory-index]') : null
    focused.value = item && element.value?.contains(item) ? items.value[Number(item.dataset.directoryIndex)]?.file_id : undefined
  }

  function handleTab(event: KeyboardEvent) {
    if (!enabled.value || !scroller || event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
    const grid = element.value
    const item = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-directory-index]') : null
    if (!grid || !item || !grid.contains(item)) return
    const focusables = (entry: HTMLElement) => entry.matches('[tabindex="0"]') ? [entry]
      : Array.from(entry.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]'))
    const controls = focusables(item)
    if (event.target !== (event.shiftKey ? controls[0] : controls.at(-1))) return
    const index = Number(item.dataset.directoryIndex) + (event.shiftKey ? -1 : 1)
    const file = items.value[index]
    if (!file) return
    const selector = `[data-directory-index="${index}"]`
    if (grid.querySelector(selector)) return
    event.preventDefault()
    const row = Math.floor(index / geometry.value.columns)
    scroller.scrollTop += offsets.value[row] - geometry.value.top
    if (frame !== undefined) cancelAnimationFrame(frame)
    updateGeometry()
    void nextTick(() => {
      if (items.value[index]?.file_id !== file.file_id || !grid.isConnected) return
      const entry = grid.querySelector<HTMLElement>(selector)
      if (!entry) return
      const targets = focusables(entry)
      const target = event.shiftKey ? targets.at(-1) : targets[0]
      target?.focus()
    })
  }
  return { rendered, updateFocus, handleTab }
}
