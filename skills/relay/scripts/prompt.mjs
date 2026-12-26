// Older shell blocks expect a single handoff ID. New ones can also receive a
// validated native session ID. All interactive text goes to stderr.
await import('./update-state.mjs').then(({ schedule }) => schedule()).catch(() => {})
try {
  const { askAtLaunch } = await import('./startup.mjs')
  const client = process.argv[2]
  const linked = process.argv[3] === '--linked'
  const id = await askAtLaunch(client, linked)
  if (id) {
    const session = linked && (await import('./history.mjs')).resumeSession(client, id)
    process.stdout.write(session ? id + '/' + session : id)
  }
} catch {
  console.error('RelayGo could not check for interrupted tasks. Opening a fresh session.')
}
