export interface Comment { time: number; text: string; mode?: number; color?: string }
export interface DanmakuConversions { topToRolling?: boolean; bottomToRolling?: boolean }
export function visibleComments(comments: Comment[], position: number, filter = '', conversions: DanmakuConversions = {}, speed = 100) {
  const words = filter.split(',').map(s => s.trim()).filter(Boolean)
  const duration = 8 * 100 / Math.max(50, Math.min(speed, 300))
  return comments.map((row, index) => ({ ...row, index }))
    .filter(row => Number.isFinite(row.time) && row.time >= 0 && row.time <= position && row.time > position - duration && !words.some(word => row.text.includes(word)))
    .slice(-40)
    .map(row => ({
      ...row,
      mode: row.mode === 1 && conversions.topToRolling || row.mode === 2 && conversions.bottomToRolling ? 0 : row.mode,
      lane: row.index % 8,
      progress: (position - row.time) / duration,
      color: /^#[0-9a-f]{6}$/i.test(row.color || '') ? row.color : '#ffffff',
    }))
}
