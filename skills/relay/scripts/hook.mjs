// Plain messages can receive updates only in an explicitly linked chat with --sync.
import { isAbsolute, join } from 'node:path'
import { createHash } from 'node:crypto'
import { mkdirSync, lstatSync, rmdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

// Separate processes can report multiple tools for the same turn at once.
// Serialize read/modify/write within that session, leaving other sessions free.
async function withSessionLock(client, event, update) {
  const { directory } = await import('./workspace.mjs')
  const key = createHash('sha256')
    .update(JSON.stringify([client, event.session_id]))
    .digest('hex')
  const lock = join(directory, '.lock-' + key)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const start = Date.now()
  const timeout = ['SessionEnd', 'Interrupt'].includes(event.hook_event_name) ? 1500 : 6000
  for (;;) {
    try {
      mkdirSync(lock, { mode: 0o700 })
      break
    } catch (error) {
      if (error.code !== 'EEXIST' || Date.now() - start > timeout) throw error
      const info = lstatSync(lock, { throwIfNoEntry: false })
      if (info?.isDirectory() && Date.now() - info.mtimeMs > 30000) {
        try {
          rmdirSync(lock)
        } catch (e) {
          if (e.code !== 'ENOENT') throw e
        }
      }
      await delay(12 + Math.floor(Math.random() * 20))
    }
  }
  try {
    return await update()
  } finally {
    rmdirSync(lock)
  }
}

async function run() {
  const client = process.argv[2]
  const sync = process.argv[3] === '--sync'
  const context = sync || process.argv[3] === '--context'
  if (client !== 'claude' && client !== 'codex') return
  let text = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) {
    text += chunk
    if (text.length > 16 * 1024 * 1024) return
  }
  const event = JSON.parse(text)
  if (!isAbsolute(event.cwd)) return
  process.chdir(event.cwd)
  if (!event.session_id || event.agent_id || event.agent_type || event.is_sidechain) return
  if (event.hook_event_name === 'SessionStart')
    await import('./update-state.mjs').then(({ schedule }) => schedule()).catch(() => {})
  if (context && event.hook_event_name !== 'SessionStart')
    return withSessionLock(client, event, () => dispatch(client, event, context, sync))
  return dispatch(client, event, context, sync)
}

async function dispatch(client, event, context, sync) {
  if (['SessionStart', 'SessionEnd', 'UserPromptSubmit'].includes(event.hook_event_name)) {
    const { startupHook } = await import('./startup.mjs')
    const response = startupHook(client, event, context, sync)
    if (response) return response
  }
  const { handle } = await import('./autosave.mjs')
  const result = handle(client, event, context, sync)
  if (context && event.hook_event_name === 'UserPromptSubmit' && result) {
    const { resumeResponse } = await import('./startup.mjs')
    return resumeResponse(result.id, result)
  }
}

try {
  console.log(JSON.stringify((await run()) ?? {}))
} catch {
  console.error('RelayGo could not update the local checkpoint.')
  console.log('{}')
}
