// Each invocation loads one protocol and owns its own stdin/stdout stream.
if (process.argv[2] === '--transfer') {
  await import('./transfers/main.ts')
} else {
  await import('./boxplayer/main.ts')
}
