import type { PlayerSnapshot } from '@/platform/contracts'

const timelineActions = new Set([
  'seek', 'seekRelative', 'seekForward', 'seekBackward', 'nextChapter', 'previousChapter',
  'audio', 'subtitle', 'subtitleSecondary',
])

export const targetsTimeline = (action: string) => timelineActions.has(action)

export function sameTimeline(previous: PlayerSnapshot, current: PlayerSnapshot) {
  return previous.sessionId === current.sessionId && previous.itemId === current.itemId
    && previous.sourceId === current.sourceId && previous.queueIndex === current.queueIndex
    && previous.timelineRevision === current.timelineRevision
    && previous.cloudQuality === current.cloudQuality && previous.serverMediaSourceId === current.serverMediaSourceId
}

export function timelineArgument(timelineRevision?: number) {
  return timelineRevision === undefined ? {} : { timelineRevision }
}
