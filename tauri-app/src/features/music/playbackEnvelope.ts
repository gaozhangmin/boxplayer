/** Serialized, cancellable volume envelope. Every command retains its audio-session owner. */
export class PlaybackEnvelope {
  private revision = 0
  private level = 100
  private target = 100
  private owner = ''
  constructor(private readonly current: () => string,
    private readonly send: (session: string, action: string, value?: number) => Promise<void>) {}

  reset(owner: string) { this.revision++; this.owner = owner; this.level = this.target = 100 }
  handoff(owner: string) { this.revision++; this.owner = owner; this.level = this.target }

  async control(session: string, action: string, value?: number) {
    const wasFading = this.level !== this.target
    const revision = ++this.revision
    if (session !== this.current() || session !== this.owner) return
    if (action === 'setVolume') this.level = this.target = Math.max(0, Math.min(100, value ?? 100))
    await this.send(session, action, value)
    if (wasFading && action !== 'setVolume' && action !== 'stop' && session === this.current() && revision === this.revision) {
      this.level = this.target
      await this.send(session, 'setVolume', this.target)
    }
  }

  async fade(session: string, play: boolean, duration: number) {
    const revision = ++this.revision
    const valid = () => revision === this.revision && session === this.current() && session === this.owner
    if (!valid()) return
    const ms = Number.isFinite(duration) ? Math.max(0, Math.min(3000, duration)) : 0
    if (play) {
      this.level = 0
      await this.send(session, 'setVolume', 0)
      if (!valid()) return
      await this.send(session, 'play')
      if (!valid()) return
    }
    const from = this.level, to = play ? this.target : 0, start = performance.now()
    while (valid()) {
      const progress = ms ? Math.min(1, (performance.now() - start) / ms) : 1
      this.level = from + (to - from) * progress
      await this.send(session, 'setVolume', this.level)
      if (!valid()) return
      if (progress >= 1) break
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    if (!valid()) return
    if (!play) {
      await this.send(session, 'pause')
      if (!valid()) return
      this.level = this.target
      await this.send(session, 'setVolume', this.target)
    }
  }
}
