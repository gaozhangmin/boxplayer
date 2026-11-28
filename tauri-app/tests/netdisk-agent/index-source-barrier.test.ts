import { expect, it } from 'vitest'
import { beginSourceIndexRead, clearSourceIndexBarrier } from '@/features/netdisk-agent/tools/indexSourceBarrier'

it('does not let a directory read started before clearing repopulate the source', async () => {
  const oldRead = beginSourceIndexRead('source-old')
  const events: string[] = []
  await clearSourceIndexBarrier('source-old', async () => { events.push('clear') })
  await oldRead(async () => { events.push('old') })
  await beginSourceIndexRead('source-old')(async () => { events.push('fresh') })
  expect(events).toEqual(['clear', 'fresh'])
})

it('waits for an already running commit and orders fresh reads after clearing', async () => {
  let finish!: () => void
  const events: string[] = []
  const old = beginSourceIndexRead('source-running')(async () => {
    events.push('started')
    await new Promise<void>(resolve => { finish = resolve })
    events.push('finished')
  })
  await Promise.resolve()
  const clearing = clearSourceIndexBarrier('source-running', async () => { events.push('clear') })
  const fresh = beginSourceIndexRead('source-running')(async () => { events.push('fresh') })
  finish()
  await Promise.all([old, clearing, fresh])
  expect(events).toEqual(['started', 'finished', 'clear', 'fresh'])
})
