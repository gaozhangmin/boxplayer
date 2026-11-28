import { nativeCall } from '@/platform/native'
import type { ResolvedMedia } from '@/features/sources/contracts'
import { parseLocalMusicHead, type HeadResult } from './shared/client'
const API = 'https://api.boxplayer.cc/api/music'
export interface MusicQuery { id: string; title: string; artist?: string; album?: string; context?: string; trackNumber?: number }
export interface MusicMatch { id: string; title: string; artist: string; album?: string; artworkURL?: string; provider: string; confidence: number }

/** Ready for the music migration: original media travels through the existing
 * account/proxy gateway; only a bounded prefix reaches the local shared parser. */
export async function readMusicHead(media: ResolvedMedia): Promise<HeadResult> {
  throw new Error('Network audio metadata reads are disabled')
}
export async function readLocalMusicHead(file: File): Promise<HeadResult> {
  const bytes = new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer())
  let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte)
  return parseLocalMusicHead(btoa(binary))
}
export async function lookupMusic(tracks: MusicQuery[]): Promise<{ matches: MusicMatch[]; retryableFailureIDs: string[] }> {
  const response = await fetch(`${API}/metadata`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tracks }), signal: AbortSignal.timeout(45000) })
  if (!response.ok) throw new Error(`Music catalog unavailable (${response.status})`)
  const result = await response.json()
  if (!Array.isArray(result.matches) || !Array.isArray(result.retryableFailureIDs)) throw new Error('Invalid music catalog response')
  return result
}
export async function lookupMusicLyrics(query: { title: string; artist: string; album?: string; durationSec?: number }): Promise<string> {
  const response = await fetch(`${API}/lyrics`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query), signal: AbortSignal.timeout(12000) })
  if (!response.ok) throw new Error(`Music lyrics unavailable (${response.status})`)
  const result = await response.json()
  return typeof result.lyrics === 'string' ? result.lyrics : ''
}
