import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import ServerHomeShelfRows, { type ServerHomeRow, type ServerHomeShelfDisplay } from '@/features/servers/ServerHomeShelfRows.vue'

describe('ServerHomeShelfRows per-row update isolation', () => {
  it('re-renders only the mutated shelf item and reflects retry loading transitions', async () => {
    const updates = new Map<string, number>()

    const UnifiedMediaRowProbe = defineComponent({
      name: 'UnifiedMediaRow',
      props: {
        row: { type: Object, required: true },
        retrying: { type: Boolean, default: false },
      },
      setup(props) {
        return () => {
          const row = props.row as { key: string; error?: string; cards: Array<{ title: string }> }
          updates.set(row.key, (updates.get(row.key) ?? 0) + 1)
          return h('div', {
            class: 'probe-row',
            'data-key': row.key,
            'data-retrying': String(!!props.retrying),
            'data-error': row.error ?? '',
            'data-count': String(row.cards.length),
          })
        }
      },
    })

    const rows = reactive<ServerHomeRow[]>([
      {
        key: 'latest',
        title: 'Latest',
        route: { kind: 'category', category: 'latest', title: 'Latest' },
        items: [{ id: 'a1', name: 'Film A', kind: 'movie', genres: [], studios: [], overview: '', watched: false, size: 0, isDirectory: false, playable: true }],
        loading: false,
        needsPreview: false,
      },
      {
        key: 'nextup',
        title: 'Next Up',
        route: { kind: 'category', category: 'nextup', title: 'Next Up' },
        items: [],
        error: 'Timeout',
        loading: false,
        needsPreview: false,
      },
    ])

    const display: ServerHomeShelfDisplay = {
      row: row => ({
        key: `server:${row.key}`,
        title: row.title,
        error: row.error,
        loading: row.loading && !row.error,
        retry: () => {},
        more: () => {},
        cards: row.items.map(item => ({
          key: item.id,
          title: item.name,
          action: () => {},
        })),
      }),
      snapshot: () => ({}),
      visibility: () => {},
    }

    const ViewportProbe = defineComponent({
      name: 'HomeShelfViewport',
      emits: ['visible', 'inViewport'],
      setup(_, { slots }) {
        return () => h('div', { class: 'viewport-probe' }, slots.default?.())
      },
    })

    const wrapper = mount(ServerHomeShelfRows, {
      props: {
        rows,
        homeKeys: ['latest', 'nextup'],
        portrait: true,
        display,
      },
      global: {
        stubs: {
          HomeShelfViewport: ViewportProbe,
          UnifiedMediaRow: UnifiedMediaRowProbe,
        },
      },
    })

    await flushPromises()
    expect(updates.get('server:latest')).toBe(1)
    expect(updates.get('server:nextup')).toBe(1)

    // Retry the failed shelf (needsPreview is already false):
    // ONLY server:nextup should re-render with retrying="true", sibling server:latest stays at 1 render.
    rows[1]!.loading = true
    await flushPromises()
    expect(wrapper.get('[data-key="server:nextup"]').attributes('data-retrying')).toBe('true')
    expect(updates.get('server:nextup')).toBe(2)
    expect(updates.get('server:latest')).toBe(1)

    // Populate items on server:nextup: sibling server:latest STILL stays at 1 render.
    rows[1]!.items = [{ id: 'b1', name: 'Episode B', kind: 'episode', genres: [], studios: [], overview: '', watched: false, size: 0, isDirectory: false, playable: true }]
    rows[1]!.error = undefined
    rows[1]!.loading = false
    await flushPromises()
    expect(wrapper.get('[data-key="server:nextup"]').attributes('data-count')).toBe('1')
    expect(wrapper.get('[data-key="server:nextup"]').attributes('data-retrying')).toBe('false')
    expect(updates.get('server:nextup')).toBe(3)
    expect(updates.get('server:latest')).toBe(1)

    wrapper.unmount()
  })
})
