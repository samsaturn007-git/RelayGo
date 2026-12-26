#!/usr/bin/env node
import { serve } from '@hono/node-server'
import { randomBytes, createHash } from 'node:crypto'
import { mkdirSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { application } from './app.js'
import { seed, simulation } from './demo.js'
import { providers } from './providers.js'
import { Store } from './store.js'
import { launchClaude } from './launch.js'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: 'string' }, autosave: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
})
const command = positionals[0] ?? 'start'
if (values.help || !['start', 'demo', 'claude'].includes(command) || positionals.length > 1) {
  console.log(
    'relay-failover [start | demo | claude] [--port 4317]\nStart from the project directory. Demo uses local fixtures only.',
  )
  process.exit(values.help ? 0 : 1)
}
const demo = command === 'demo'
const port = Number(values.port ?? (demo ? 4317 : 4318))
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('Specify a port from 1024 to 65535.')
  process.exit(1)
}
if (!demo && !process.env.ANTHROPIC_API_KEY) {
  console.error('Set ANTHROPIC_API_KEY to start. Use the demo command to try RelayGo offline.')
  process.exit(1)
}

const mask = process.umask(0o077)
const dir = realpathSync(process.cwd())
const home = join(homedir(), '.relay-failover')
if (!demo) mkdirSync(home, { recursive: true, mode: 0o700 })
const id = createHash('sha256').update(dir).digest('hex')
const store = new Store(demo ? ':memory:' : join(home, id + '.sqlite'))
if (demo) seed(store)
const project = demo ? 'atlas-api' : basename(dir)
const agent = 'relay-' + randomBytes(24).toString('hex')
const admin = randomBytes(32).toString('hex')
const api = demo ? simulation : providers(process.env.ANTHROPIC_API_KEY!, process.env.OPENAI_API_KEY)
const checkpoint =
  !demo && values.autosave ? (await import('../skills/relay/scripts/autosave.mjs')).gatewaySave : undefined
const config = { demo, project, port, agent, admin, checkpoint, web: join(import.meta.dirname, 'web') }
const app = application(store, api, config)
const base = 'http://127.0.0.1:' + port
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port, overrideGlobalObjects: false }, () => {
  console.log('RelayGo · ' + (demo ? 'offline demo' : 'project ' + project))
  console.log('Console  ' + base + '/' + (demo ? '' : '#key=' + admin))
  if (demo) return
  if (checkpoint) console.log('Local autosave enabled for refusals and usage limits.')
  if (!api.fallback) console.log('OPENAI_API_KEY is missing. Handoffs are disabled.')
  if (command === 'claude') {
    void session()
      .catch((error) => {
        console.error(
          error.code === 'ENOENT' ? 'Claude Code was not found on PATH.' : 'Claude Code could not start.',
        )
        process.exitCode = 1
      })
      .finally(() => {
        server.close(() => store.db.close())
        if ('closeAllConnections' in server) server.closeAllConnections()
      })
    return
  }
  console.log('\nRun in a second terminal with the same project open\n')
  console.log('ANTHROPIC_BASE_URL=' + base + ' ANTHROPIC_API_KEY=' + agent + ' claude --bare')
})

async function session() {
  if (process.stdin.isTTY) {
    const ready = await new Promise<boolean>((resolve) => {
      const prompt = createInterface({ input: process.stdin, output: process.stdout })
      prompt.once('close', () => resolve(false))
      prompt.question('Open the private console above, then press Enter to launch Claude Code. ', () => {
        resolve(true)
        prompt.close()
      })
    })
    if (!ready) return
  }
  const id = checkpoint
    ? await (await import('../skills/relay/scripts/startup.mjs')).askAtLaunch('claude')
    : undefined
  if (process.exitCode === 130) return
  // Preserve the user's normal file permissions for edits made by the child.
  process.umask(mask)
  const child = launchClaude(base, agent, id ? ['/relay resume ' + id] : [])
  process.umask(0o077)
  const terminate = () => child.kill('SIGTERM')
  // The foreground child receives terminal interrupts directly.
  const interrupt = () => {}
  process.on('SIGINT', interrupt)
  process.once('SIGTERM', terminate)
  try {
    process.exitCode = await new Promise<number>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code) => resolve(code ?? 1))
    })
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
  }
}
server.on('error', () => {
  console.error('Could not listen on ' + base + '. Choose another port with --port.')
  process.exitCode = 1
})
