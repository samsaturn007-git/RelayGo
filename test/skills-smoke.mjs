// Exercise explicit skill loading with the installed clients. All model requests
// use empty homes, dummy credentials and a local server that returns plain text.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'

const temp = mkdtempSync(join(tmpdir(), 'relay-skills-'))
const cwd = join(temp, 'work')
const env = {
  RELAYGO_NO_UPDATE: '1',
  PATH: process.env.PATH,
  HOME: temp,
  CODEX_HOME: join(temp, '.codex'),
  CLAUDE_CONFIG_DIR: join(temp, '.claude'),
}
const cli = join(import.meta.dirname, '..', 'relay.mjs')
const instructions = readFileSync(join(import.meta.dirname, '..', 'skills/relay/SKILL.md'), 'utf8')
  .split('---\n')
  .at(-1)
  .trim()
const task = 'Fix title formatting\nPreserve Unicode and keep the public API.'
const decision = 'I chose grapheme clusters.'
const progress = 'Added a test for tabs.'
let handoff
let transferred = false
let nextReply
let expectedUpdate
let followup
const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  if (!['/v1/messages', '/v1/responses'].includes(path)) return res.writeHead(404).end()
  let body = ''
  for await (const chunk of req.setEncoding('utf8')) body += chunk
  const request = JSON.parse(body)
  if (
    handoff &&
    (followup
      ? body.includes(followup) && body.includes('The linked RelayGo chat has updates.')
      : body.includes(JSON.stringify(instructions).slice(1, -1))) &&
    body.includes('resume ' + handoff) &&
    body.includes(expectedUpdate) &&
    (expectedUpdate === decision
      ? body.includes('Preserve Unicode')
      : body.includes('Updates since this chat last participated'))
  )
    transferred = true
  if (path === '/v1/messages') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: request.model,
        stop_reason: 'end_turn',
        usage: { input_tokens: 5, output_tokens: 1 },
        content: [{ type: 'text', text: nextReply ?? decision }],
      }),
    )
  } else {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const event = (type, data) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n'
    const item = {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: nextReply ?? progress, annotations: [] }],
    }
    res.end(
      event('response.created', { response: { id: 'resp_1', status: 'in_progress', output: [] } }) +
        event('response.output_item.done', { item, output_index: 0 }) +
        event('response.completed', { response: { id: 'resp_1', status: 'completed', output: [item] } }),
    )
  }
})

async function check(name, args, beforeInstall = false) {
  transferred = false
  const child = spawn(name, args, { cwd, env, timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })
  let error = ''
  child.stderr.on('data', (s) => (error += s))
  child.stdout.resume()
  const [code] = await once(child, 'close')
  assert.equal(code, 0, error)
  if (beforeInstall) return
  if (handoff)
    assert.ok(transferred, name + ' did not deliver the skill and working history to the simulated model')
  const { saved } = JSON.parse(
    execFileSync(process.execPath, [cli, 'resume', '--json'], { cwd, env, encoding: 'utf8' }),
  )
  assert.equal(saved.auto.context.turns[0].user, task)
  assert.equal(saved.auto.client, name)
  handoff = saved.id
  console.log(name + ' saved ' + saved.auto.context.turns.length + ' turn(s) with a simulated model.')
}

try {
  mkdirSync(cwd)
  mkdirSync(env.CODEX_HOME)
  execFileSync('git', ['init', '-q'], { cwd, env })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  env.ANTHROPIC_BASE_URL = url
  env.ANTHROPIC_API_KEY = 'local-only'
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
  writeFileSync(
    join(env.CODEX_HOME, 'config.toml'),
    `model_provider="fixture"
model="gpt-5.4"
[model_providers.fixture]
name="RelayGo local fixture"
base_url="${url}/v1"
wire_api="responses"
requires_openai_auth=false
request_max_retries=0
stream_max_retries=0
`,
  )
  // Generate both historical formats with the real CLIs before RelayGo exists.
  await check('claude', ['--model', 'claude-sonnet-5-6', '-p', task], true)
  await check('codex', ['--no-daemon', 'exec', '--sandbox', 'read-only', task], true)
  const local = (...args) =>
    JSON.parse(execFileSync(process.execPath, [cli, ...args, '--json'], { cwd, env, encoding: 'utf8' }))
  execFileSync(process.execPath, [cli, 'install', 'codex'], { cwd, env })
  const installed = join(temp, '.agents', 'skills', 'relay', 'scripts', 'relay.mjs')
  execFileSync(process.execPath, [installed, 'install', 'both', '--history', '--sync'], { cwd, env })
  const report = local('doctor')
  assert.equal(report.clients.length, 2)
  assert.ok(report.clients.every((item) => item.skill === 'current' && item.hooks === 'sync' && item.history))
  const old = local('history')
  assert.deepEqual(old.map((item) => item.client).sort(), ['claude', 'codex'])
  for (const item of old) {
    const preview = local('preview', item.id)
    assert.equal(preview.auto.context.turns.length, 1)
    assert.equal(preview.auto.context.turns[0].user, task)
    assert.equal(preview.auto.context.turns[0].reply, item.client === 'claude' ? decision : progress)
  }
  assert.deepEqual(local('list'), [])
  handoff = local('import', old.find((item) => item.client === 'claude').id).id
  console.log('Both pre-installation conversations loaded correctly. Only the selected one was imported.')
  const session = (client) => {
    const script = new URL('../skills/relay/scripts/history.mjs', import.meta.url)
    const code =
      'import {resumeSession} from ' +
      JSON.stringify(script.href) +
      ';console.log(resumeSession(process.argv[1], process.argv[2]) ?? "")'
    return execFileSync(process.execPath, ['--input-type=module', '-e', code, client, handoff], {
      cwd,
      env,
      encoding: 'utf8',
    }).trim()
  }
  const sessions = () =>
    [join(env.CLAUDE_CONFIG_DIR, 'projects'), join(env.CODEX_HOME, 'sessions')]
      .flatMap((dir) => readdirSync(dir, { recursive: true }).filter((name) => name.endsWith('.jsonl')))
      .sort()
  const original = session('claude')
  assert.ok(original, 'Missing link for the imported Claude Code chat. Files: ' + sessions())
  assert.equal(session('codex'), '')
  const thread = local('chat').id
  // Only in this disposable profile containing the hooks installed by this test.
  // Normal installs always require the user's own review in Codex.
  const codex = ['--no-daemon', '--dangerously-bypass-hook-trust', 'exec', '--sandbox', 'read-only']
  expectedUpdate = decision
  nextReply = progress
  await check('codex', [...codex, '$relay resume ' + handoff])
  const receiving = session('codex')
  assert.ok(receiving, 'Missing link for Codex. Files: ' + sessions())
  const paired = sessions()
  const timeline = [task, decision, progress]
  for (const cycle of [1, 2]) {
    assert.equal(session('claude'), original)
    expectedUpdate = nextReply
    nextReply = 'Claude reviewed round ' + cycle
    await check('claude', [
      '--resume',
      original,
      '--model',
      'claude-sonnet-5-6',
      '-p',
      '/relay resume ' + handoff,
    ])
    timeline.push(nextReply)
    assert.equal(session('codex'), receiving)
    expectedUpdate = nextReply
    nextReply = 'Codex completed round ' + cycle
    await check('codex', [...codex, 'resume', receiving, '$relay resume ' + handoff])
    timeline.push(nextReply)
    assert.deepEqual(sessions(), paired)
    const chat = local('chat', thread)
    assert.equal(chat.id, thread)
    assert.equal(chat.checkpoint, handoff)
    assert.deepEqual(
      chat.messages.map((m) => m.text),
      timeline,
    )
  }
  console.log('The same two native chats and one RelayGo conversation survived five switches.')
  // Re-enter each linked client with a plain user message, as if both windows
  // had stayed open. No slash command or manual handoff in either direction.
  expectedUpdate = nextReply
  followup = 'Which cases remain?'
  nextReply = 'Only zero-width spaces remain.'
  await check('claude', ['--resume', original, '--model', 'claude-sonnet-5-6', '-p', followup])
  timeline.push(followup, nextReply)
  expectedUpdate = nextReply
  followup = 'Cover that final case.'
  nextReply = 'Covered zero-width spaces.'
  await check('codex', [...codex, 'resume', receiving, followup])
  timeline.push(followup, nextReply)
  assert.deepEqual(sessions(), paired)
  assert.deepEqual(
    local('chat', thread).messages.map((m) => m.text),
    timeline,
  )
  console.log('Ordinary follow-ups received the other chat’s updates in both directions.')
} finally {
  server.close()
  rmSync(temp, { recursive: true, force: true })
}
