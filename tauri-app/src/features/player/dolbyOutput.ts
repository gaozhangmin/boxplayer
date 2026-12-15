// Only advertise the format negotiated by the audio sink. Neither codec implies Atmos.
export function dolbyOutput(format?: string | null) {
  if (format === 'spdif-eac3') return 'Dolby Digital Plus'
  if (format === 'spdif-truehd') return 'Dolby TrueHD'
  return null
}
