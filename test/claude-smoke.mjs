// Optional smoke test with the installed agent in a private, empty workspace.
// The isolated CLI authenticates only to a loopback proxy with in-memory fakes.
import { launchClaude } from '../dist/launch.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { serve } from '@hono/node-server'
import { application } from '../dist/app.js'
import { simulation } from '../dist/demo.js'
import { Store } from '../dist/store.js'

const temp = mkdtempSync(join(tmpdir(), 'relay-smoke-'))
const agent = randomUUID(),
  admin = randomUUID()
const db = new Store(':memory:')
const { promise, resolve } = Promise.withResolvers()
let app
const server = serve(
  { port: 0, hostname: '127.0.0.1', overrideGlobalObjects: false, fetch: (r) => app.fetch(r) },
  resolve,
)
const { port } = await promise
const url = 'http://127.0.0.1:' + port
let loaded = false
const providers = {
  ...simulation,
  primary(path, raw, ...rest) {
    loaded ||= raw.includes('<command-name>/relay</command-name>') && raw.includes('scripts/relay.mjs')
    return simulation.primary(path, raw, ...rest)
  },
}
app = application(db, providers, { project: 'smoke', demo: false, agent, admin, port })
const child = launchClaude(
  url,
  agent,
  [
    '--no-session-persistence',
    '--model',
    'claude-sonnet-5-6',
    '-p',
    '/relay recover Add a unit test for whitespace-only strings in formatTitle.',
  ],
  {
    cwd: temp,
    env: {
      PATH: process.env.PATH,
      HOME: temp,
      CLAUDE_CONFIG_DIR: temp,
    },
    timeout: 20000,
    stdio: ['ignore', 'pipe', 'inherit'],
  },
)
let output = ''
child.stdout.on('data', (b) => (output += b))
const headers = { authorization: 'Bearer ' + admin, 'content-type': 'application/json' }
const timer = setInterval(async () => {
  const snapshot = await (await fetch(url + '/api/status', { headers })).json()
  for (const item of snapshot.pending) {
    await fetch(url + '/api/pending/' + item.id, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: item.choices[0] }),
    })
  }
}, 100)
try {
  const code = await new Promise((res, rej) => child.on('error', rej).on('close', res))
  assert.equal(code, 0, JSON.stringify(db.list().rows))
  assert.ok(loaded, 'Claude did not expand /relay')
  assert.match(output, /formatTitle/)
  assert.ok(db.summary().summary.switched > 0)
  console.log('Claude Code loaded /relay and received the approved simulated fallback response.')
} finally {
  clearInterval(timer)
  server.close()
  db.db.close()
  rmSync(temp, { recursive: true, force: true })
}
