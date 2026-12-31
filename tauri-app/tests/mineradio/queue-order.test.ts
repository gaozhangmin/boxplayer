import { expect, it } from 'vitest'
import { restoreQueueOrder } from '@/features/music/queueOrder'
import { musicTrackKey } from '@/features/media/electron/utils/musicPlayerStorage'

const track = (id: string, title = id) => ({user_id:'local',drive_id:'local',file_id:id,title})
type Track = ReturnType<typeof track>
function previous(original: Track[], current: Track[]) {
  const remaining = [...current]
  const restored = original.flatMap(track => {
    const index = remaining.findIndex(candidate => musicTrackKey(candidate) === musicTrackKey(track))
    return index < 0 ? [] : remaining.splice(index, 1)
  })
  return [...restored, ...remaining]
}
function matchIdentity(actual: Track[], expected: Track[]) {
  expect(actual).toHaveLength(expected.length)
  expect(actual.every((track, index) => track === expected[index])).toBe(true)
}

it('restores surviving duplicates FIFO from the current queue, not stale objects', () => {
  const original = [track('b'), track('a','old-a'), track('c'), track('a','old-other'), track('d')]
  const first = track('a','fresh-first'), second = track('a','fresh-second'), third=track('a','unmatched-duplicate')
  const current = [track('new'), first, track('d'), second, track('b'), third, track('newer')]
  const result = restoreQueueOrder(original,current,musicTrackKey)
  matchIdentity(result,[current[4], first, second, current[2], current[0], third, current[6]])
  matchIdentity(result,previous(original,current))
  expect(current[1]).toBe(first)
  expect(original[1].title).toBe('old-a')
})

it('matches the previous selection/order algorithm for empty, missing, repeated and inserted rows', () => {
  let seed=1967
  const draw=(limit:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%limit}
  for (let trial=0;trial<250;trial++) {
    const original=Array.from({length:draw(40)},(_,i)=>track(String(draw(8)),'original-'+i))
    const current=Array.from({length:draw(50)},(_,i)=>track(String(draw(12)),'current-'+i))
    matchIdentity(restoreQueueOrder(original,current,musicTrackKey),previous(original,current))
  }
})

it.each([5000,10000])('restores a worst-case reversed %i-song queue with only two key visits per element', size => {
  const original=Array.from({length:size},(_,i)=>track(String(i)))
  const current=[...original].reverse()
  let visits=0
  const result=restoreQueueOrder(original,current,item=>{visits++;return musicTrackKey(item)})
  expect(visits).toBe(size*2)
  matchIdentity(result,original)
  expect(current[0]).toBe(original[size-1])
})
