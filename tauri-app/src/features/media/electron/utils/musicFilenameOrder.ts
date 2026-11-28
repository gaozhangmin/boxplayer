/** Recognize title-first live recordings only when both sides provide evidence.
 * Ambiguous filenames retain the existing artist-first convention. */
export function titleFirstLiveRecording(left: string, right: string): boolean {
  const live = /[（(]\s*(?:live|现场(?:版)?|演唱会(?:版)?)\s*[）)]/i
  const collaboration = /[^\s&＆、]+\s*[&＆、]\s*[^\s&＆、]+/
  return live.test(left) && !live.test(right) && collaboration.test(right)
}
