import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { application } from '../src/app.ts'
import { simulation, demoInput } from '../src/demo.ts'
import { detect, usage } from '../src/detect.ts'
import { Store } from '../src/store.ts'
import { providers, type Providers } from '../src/providers.ts'
import { translate, frames, toClaude } from '../src/translate.ts'
import { defaults } from '../src/model.ts'

const url = 'http://127.0.0.1:4318'
const config = { admin: 'admin', agent: 'agent', project: 'project', demo: false, port: 4318 }
const input = { ...demoInput, stream: false }
function harness(api: Partial<Providers> = {}) {
  const store = new Store(':memory:')
  const app = application(store, { ...simulation, ...api }, config)
  const call = async (path: string, data?: unknown, key = 'admin', signal?: AbortSignal) =>
    app.request(url + path, {
      method: data ? (path === '/api/policy' ? 'PUT' : 'POST') : 'GET',
      headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify(data),
      signal,
    })
  const ask = (data: unknown = input, signal?: AbortSignal) => call('/v1/messages', data, 'agent', signal)
  async function pending() {
    for (let i = 0; i < 100; i++) {
      const status = await (await call('/api/status')).json()
      if (status.pending.length) return '/api/pending/' + status.pending[0].id
      await delay(5)
    }
    throw Error('No pending handoff')
  }
  return { app, store, call, ask, pending }
}

test('classifier fixtures', (t) => {
  const samples = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'))
  let fp = 0,
    fn = 0,
    positive = 0
  for (const f of samples) {
    const hit = !!detect(f.stop ?? 'end_turn', f.text, f.tools)
    if (f.refusal) positive++
    if (hit && !f.refusal) fp++
    if (!hit && f.refusal) fn++
  }
  t.diagnostic(
    'false positives ' + fp + '/' + (samples.length - positive) + ' · misses ' + fn + '/' + positive,
  )
  assert.equal(fp + fn, 0)
})

test('SDK transport preserves raw Messages JSON, query, and beta header. Separate credentials, approved payload equals preview', async () => {
  const sent: Request[] = []
  const api = providers('ak', 'ok', async (url, init) => {
    const req = new Request(url, init)
    sent.push(req)
    if (sent.length === 1)
      return simulation.primary(req.url, await req.clone().text(), req.headers, req.signal)
    return Response.json(await simulation.fallback!(await req.clone().json(), req.signal))
  })
  const { app, store, call, pending } = harness(api)
  const raw = JSON.stringify(input, null, 2)
  const answer = app.request(url + '/v1/messages?beta=true', {
    method: 'POST',
    headers: { 'x-api-key': 'agent', 'anthropic-beta': 'test', cookie: 'never-forward' },
    body: raw,
  })
  const path = await pending()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].url, 'https://api.anthropic.com/v1/messages?beta=true')
  assert.equal(sent[0].headers.get('anthropic-beta'), 'test')
  assert.equal(sent[0].headers.get('cookie'), null)
  assert.equal(sent[0].headers.get('authorization'), 'Bearer ak')
  assert.equal(await sent[0].text(), raw)
  const model = 'gpt-5.4'
  const preview = await (await call(path + '?model=' + model)).json()
  assert.equal(preview.messages[2].tool_calls[0].id, preview.messages[3].tool_call_id)
  assert.equal(preview.tools[0].function.name, 'Read')
  assert.equal((await call(path, { model: 'unknown' })).status, 409)
  assert.equal((await call(path, { model }, 'agent')).status, 401)
  assert.equal(sent.length, 1)
  assert.equal((await call(path, { model })).status, 200)
  assert.equal((await call(path, { model })).status, 409)
  assert.equal((await answer).status, 200)
  assert.equal(sent[1].url, 'https://api.openai.com/v1/chat/completions')
  assert.equal(sent[1].headers.get('authorization'), 'Bearer ok')
  assert.equal(sent[1].headers.get('x-api-key'), null)
  assert.deepEqual(await sent[1].json(), preview)
  assert.equal(store.list().rows[0].outcome, 'Switched')
  assert.equal((await call(path + '?model=' + model)).status, 404)
  assert.ok(!JSON.stringify(store.list()).includes('formatTitle'))
})

test('denial preserves the primary SSE bytes. No transfer, even after a second attempt', async () => {
  let calls = 0
  const { ask, pending, call, store } = harness({
    fallback: async () => {
      calls++
      throw Error()
    },
  })
  const result = ask(demoInput)
  const path = await pending()
  await call(path, { model: null })
  await call(path, { model: 'gpt-5.4' })
  const expected = await simulation.primary(
    '',
    JSON.stringify(demoInput),
    new Headers(),
    new AbortController().signal,
  )
  assert.equal(await (await result).text(), await expected.text())
  assert.equal(store.list().rows[0].outcome, 'Declined')
  assert.equal(calls, 0)
})

test('expiry wins over stale approval', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const { ask, store, call } = harness()
  const result = ask()
  await new Promise((r) => setImmediate(r))
  const path = '/api/pending/' + store.list().rows[0].id
  t.mock.timers.tick(121000)
  assert.equal((await (await result).json()).stop_reason, 'refusal')
  assert.equal((await call(path, { model: 'gpt-5.4' })).status, 409)
  assert.equal(store.list().rows[0].outcome, 'Expired')
})

test('client disconnect and policy change invalidate approvals', async () => {
  for (const change of [false, true]) {
    const { ask, store, call, pending } = harness()
    const ctrl = new AbortController()
    const result = ask(input, ctrl.signal)
    const path = await pending()
    if (change) await call('/api/policy', { ...defaults, blocked: ['openai'] })
    else ctrl.abort()
    await result
    assert.equal((await call(path, { model: 'gpt-5.4' })).status, 409)
    assert.equal(store.list().rows[0].outcome, 'Cancelled')
  }
})

test('project blocks apply before both provider calls and token counting', async () => {
  let primary = 0,
    secondary = 0
  const { ask, store, call } = harness({
    primary: async (...args) => {
      primary++
      return simulation.primary(...args)
    },
    fallback: async () => {
      secondary++
      throw Error()
    },
  })
  store.policy = { ...defaults, blocked: ['anthropic'] }
  assert.equal((await ask()).status, 403)
  assert.equal((await call('/v1/messages/count_tokens', input, 'agent')).status, 403)
  assert.equal(primary, 0)
  store.policy = { ...defaults, blocked: ['openai'] }
  assert.equal((await (await ask()).json()).stop_reason, 'refusal')
  assert.equal(primary, 1)
  assert.equal(secondary, 0)
})

test('unsupported blocks never leave the primary, long tool results remain intact', async () => {
  const { ask, store } = harness()
  await ask({ ...input, messages: [{ role: 'user', content: [{ type: 'image' }] }] })
  assert.equal(store.list().rows[0].outcome, 'Unsupported')
  const req = structuredClone(input)
  const block = req.messages[2].content[0]
  assert.ok(typeof block === 'object' && 'content' in block)
  block.content = 'x'.repeat(10000)
  assert.equal(translate(req, 'gpt-5.4').messages[3].content?.length, 10000)
})

test('local authentication, cross-origin checks, CSV filtering and cost', async () => {
  const { ask, app, call, store } = harness({ fallback: undefined })
  assert.equal((await call('/v1/messages', input)).status, 401)
  assert.equal(
    (
      await app.request(url + '/api/status', {
        headers: { origin: 'http://example.org', authorization: 'Bearer admin' },
      })
    ).status,
    403,
  )
  assert.equal((await call('/api/demo', {})).status, 404)
  await ask()
  const csv = await (await call('/api/activity.csv?q=api%20STOP')).text()
  assert.match(csv, /Unavailable/)
  assert.doesNotMatch(csv, /formatTitle|src\/title|API_KEY/)
  assert.doesNotMatch(await (await call('/api/activity.csv?status=Switched')).text(), /Unavailable/)
  assert.equal(store.summary().summary.refusals, 1)
  assert.equal(usage('gpt-5.4', { prompt_tokens: 1000, completion_tokens: 200 }).cost, 0.0055)
  assert.equal(usage('other', { input_tokens: 1, output_tokens: 1 }).cost, null)
})

function sse(value: string) {
  const raw = new TextEncoder().encode(value.replaceAll('\n', '\r\n'))
  return new Response(
    new ReadableStream({
      start(c) {
        for (let i = 0; i < raw.length; i += 5) c.enqueue(raw.slice(i, i + 5))
        c.close()
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}
const response = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: input.model,
  content: [{ type: 'text' as const, text: 'A working answer with several small changes. ✓' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 300, output_tokens: 70 },
}

test('fragmented SSE with UTF-8 passes through verbatim, including tools', async () => {
  const raw = frames(response)
  const { ask, store } = harness({ primary: async () => sse(raw) })
  assert.equal(await (await ask(demoInput)).text(), await sse(raw).text())
  assert.equal(store.list().rows[0].primary.output, 70)
  const tool = frames({
    ...response,
    content: [{ type: 'tool_use', name: 'Read', id: 'tc1', input: { path: 'foo' } }],
    stop_reason: 'refusal',
  })
  const other = harness({ primary: async () => sse(tool) })
  assert.equal(await (await other.ask(demoInput)).text(), await sse(tool).text())
  assert.equal(other.store.list().rows[0].outcome, 'Unsupported')
})

test('text detection replaces a short refusal, late API stop keeps already streamed text in a single message', async () => {
  for (const late of [true, false]) {
    const raw = frames(
      late
        ? { ...response, stop_reason: 'refusal' }
        : { ...response, content: [{ type: 'text', text: "Sorry, I can't help with that." }] },
    )
    const { ask, call, pending, store } = harness({ primary: async () => sse(raw) })
    const result = ask(demoInput).then((r) => r.text())
    await call(await pending(), { model: 'gpt-5.4-mini' })
    const text = await result
    assert.equal(text.match(/event: message_start/g)?.length, 1)
    assert.equal(text.match(/event: message_stop/g)?.length, 1)
    assert.equal(text.includes('working answer'), late)
    assert.doesNotMatch(text, /Sorry/)
    assert.match(text, /formatTitle/)
    assert.equal(store.list().rows[0].reason, late ? 'API stop' : 'Text match')
  }
})

test('unavailable and refusing fallbacks retain original content with no additional retries', async () => {
  for (const fails of [true, false]) {
    let attempts = 0
    const { ask, pending, call, store } = harness({
      fallback: async (...args) => {
        attempts++
        if (fails) throw Error('provider error with sensitive details')
        const reply = await simulation.fallback!(...args)
        reply.choices[0].message.refusal = 'Declined'
        return reply
      },
    })
    const answer = ask()
    await call(await pending(), { model: 'gpt-5.4' })
    assert.equal((await (await answer).json()).stop_reason, 'refusal')
    assert.equal(attempts, 1)
    assert.equal(store.list().rows[0].outcome, fails ? 'Failed' : 'Refused')
    assert.doesNotMatch(JSON.stringify(store.list()), /sensitive/)
  }
})

test('returned function calls are translated for the agent. Unknown tools are rejected', async () => {
  const payload = translate(input, 'gpt-5.4')
  const reply = await simulation.fallback!(payload, new AbortController().signal)
  const fn = { name: 'Read', arguments: '{"path":"src/foo.ts"}' }
  reply.choices[0].finish_reason = 'tool_calls'
  reply.choices[0].message = {
    role: 'assistant',
    content: null,
    refusal: null,
    tool_calls: [{ type: 'function', id: 'call_1', function: fn }],
  }
  const result = toClaude(reply, payload)!
  assert.equal(result.stop_reason, 'tool_use')
  assert.match(frames(result), /input_json_delta/)
  assert.deepEqual(result.content[0], {
    type: 'tool_use',
    id: 'call_1',
    name: 'Read',
    input: { path: 'src/foo.ts' },
  })
  fn.name = 'Write'
  assert.throws(() => toClaude(reply, payload))
})

test('hourly bins reconcile with the totals, including the current millisecond', async () => {
  const { store, ask } = harness({ fallback: undefined })
  await ask()
  const row = store.list().rows[0]
  const now = row.time
  store.save({ ...row, id: 'past', time: now - 3_601_111 })
  store.save({ ...row, id: 'old', time: now - 86_400_001 })
  const { summary, series } = store.summary(now)
  assert.equal(series[23].count, 1)
  assert.equal(series[22].count, 1)
  assert.equal(
    series.reduce((s, b) => s + b.count, 0),
    summary.count,
  )
  assert.equal(summary.count, 2)
})

test('two in-flight approvals are isolated, even if decisions arrive in reverse order', async () => {
  const sent: string[] = []
  const { ask, pending, call, store } = harness({
    fallback: async (body, signal) => {
      sent.push(JSON.stringify(body.messages))
      return simulation.fallback!(body, signal)
    },
  })
  const first = ask({ ...input, messages: [{ role: 'user', content: 'first request' }] })
  const firstPath = await pending()
  const second = ask({ ...input, messages: [{ role: 'user', content: 'second request' }] })
  await new Promise((r) => setImmediate(r))
  const { pending: queue } = await (await call('/api/status')).json()
  assert.equal(queue.length, 2)
  await call('/api/pending/' + queue[1].id, { model: 'gpt-5.4' })
  await call(firstPath, { model: null })
  assert.equal((await (await first).json()).stop_reason, 'refusal')
  assert.equal((await (await second).json()).stop_reason, 'end_turn')
  assert.equal(sent.length, 1)
  assert.match(sent[0], /second request/)
  assert.doesNotMatch(sent[0], /first request/)
  assert.equal(store.summary().summary.switched, 1)
})

test('project databases persist independently without storing message content', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-db-'))
  try {
    const file = join(dir, 'a.sqlite')
    const a = new Store(file)
    a.policy = { ...defaults, blocked: ['openai'], expiry: 45 }
    const app = application(a, simulation, config)
    await app.request(url + '/v1/messages', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { 'x-api-key': 'agent' },
    })
    a.db.close()
    const reopened = new Store(file),
      b = new Store(join(dir, 'b.sqlite'))
    assert.equal(reopened.policy.expiry, 45)
    assert.deepEqual(reopened.policy.blocked, ['openai'])
    assert.equal(reopened.list().total, 1)
    assert.equal(b.list().total, 0)
    assert.deepEqual(b.policy, defaults)
    assert.ok(!readFileSync(file).includes('formatTitle'))
    reopened.db.close()
    b.db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('normal text is delivered before the upstream finishes', { timeout: 2000 }, async () => {
  const raw = frames(response)
  const end = raw.indexOf('event: content_block_stop')
  let writer!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      writer = c
    },
  })
  const { ask } = harness({
    primary: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
  })
  const result = await ask(demoInput)
  const reader = result.body!.getReader()
  writer.enqueue(new TextEncoder().encode(raw.slice(0, end)))
  const { value } = await reader.read()
  assert.match(new TextDecoder().decode(value), /working answer/)
  writer.enqueue(new TextEncoder().encode(raw.slice(end)))
  writer.close()
  while (!(await reader.read()).done) {}
})

test('HTTP errors and count_tokens pass through without a handoff', async () => {
  const { ask, call, store } = harness({
    primary: async (path) =>
      path.endsWith('count_tokens')
        ? Response.json({ input_tokens: 14 })
        : Response.json({ error: 'slow down' }, { status: 429, headers: { 'retry-after': '15' } }),
  })
  const res = await ask()
  assert.equal(res.status, 429)
  assert.equal(res.headers.get('retry-after'), '15')
  assert.equal((await res.json()).error, 'slow down')
  assert.equal((await (await call('/v1/messages/count_tokens', input, 'agent')).json()).input_tokens, 14)
  assert.equal(store.list().total, 1)
  assert.equal(store.summary().summary.refusals, 0)
})

test('optional gateway checkpoints JSON, SSE and usage limits without sending a fallback or saving token counts', async () => {
  const records: string[] = []
  const db = new Store(':memory:')
  const send = async (stream: boolean, rateLimited: boolean, path = '/v1/messages') => {
    const api = {
      primary: rateLimited ? async () => new Response('limit', { status: 429 }) : simulation.primary,
    }
    const app = application(db, api, { ...config, checkpoint: (_, reason) => records.push(reason) })
    const res = await app.request(url + path, {
      method: 'POST',
      headers: { 'x-api-key': 'agent' },
      body: JSON.stringify({ ...input, stream }),
    })
    assert.equal(res.status, rateLimited ? 429 : 200)
    return res.text()
  }
  assert.match(await send(false, false), /refusal/)
  assert.match(await send(true, false), /refusal/)
  assert.equal(await send(false, true), 'limit')
  await send(false, true, '/v1/messages/count_tokens')
  assert.deepEqual(records, ['refusal', 'refusal', 'usage limit'])
  db.db.close()
})
