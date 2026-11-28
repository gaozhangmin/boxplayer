import { expect, it } from 'vitest'
import { beginIndexSnapshot } from '@/features/netdisk-agent/tools/indexSnapshotOrder'

it('serializes an in-flight older commit before committing the newer snapshot', async () => {
  const first = beginIndexSnapshot('scope-inflight')
  let finish!: () => void
  const writes: string[] = []
  const old = first.commit(async () => { await new Promise<void>(resolve => { finish = resolve }); writes.push('old') })
  await Promise.resolve()
  const second = beginIndexSnapshot('scope-inflight')
  const fresh = second.commit(async () => { writes.push('new') })
  finish(); await Promise.all([old, fresh])
  first.release(); second.release()
  expect(writes).toEqual(['old', 'new'])
})
