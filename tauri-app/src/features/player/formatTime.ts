export function formatTime(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const parts = [Math.floor(total / 60) % 60, total % 60].map(n => String(n).padStart(2, '0'))
  if (total >= 3600) parts.unshift(String(Math.floor(total / 3600)))
  return parts.join(':')
}
