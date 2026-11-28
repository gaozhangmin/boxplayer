export type ArchiveSnapshot = Record<string, string | number | boolean | null>
export interface UpstreamArchive { name?: string; createdAt?: number; savedAt?: number; snapshot: ArchiveSnapshot }
export function createArchiveCodec(): {
 normalize(raw: unknown): ArchiveSnapshot | null
 baseline(): ArchiveSnapshot
 encode(slot: UpstreamArchive): Promise<string>
 decode(text: string): Promise<UpstreamArchive>
 checksum(text: string): string
 keys: string[]
 presets: Array<{name:string;desc:string;nameHtml?:string;descHtml?:string;accent?:string;accent2?:string}>
 icons: string[]
 order: number[]
}
