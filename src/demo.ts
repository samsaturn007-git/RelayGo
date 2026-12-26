import { randomUUID } from 'node:crypto'
import { usage } from './detect.js'
import { frames } from './translate.js'
import type { Providers } from './providers.js'
import type { Store } from './store.js'
import type { Outcome } from './model.js'

export const demoInput = {
  model: 'claude-sonnet-5-6',
  stream: true,
  max_tokens: 2048,
  system: 'Help maintain the Atlas API. Follow the project’s TypeScript conventions.',
  messages: [
    { role: 'user', content: 'Add a regression test for the empty label in formatTitle.' },
    {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'call_demo', name: 'Read', input: { path: 'src/title.ts' } }],
    },
    {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'call_demo',
          content: "export const formatTitle = (s: string) => s.trim() || 'Untitled'",
        },
      ],
    },
  ],
  tools: [
    {
      name: 'Read',
      description: 'Read a local file',
      input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  ],
}

// No credentials or network transport are used by either provider in demo mode.
export const simulation: Providers = {
  async primary(path, raw) {
    if (path.includes('count_tokens')) return Response.json({ input_tokens: 180 })
    const { model, stream } = JSON.parse(raw)
    const reply = {
      id: 'msg_fixture',
      model,
      role: 'assistant',
      type: 'message',
      stop_reason: 'refusal',
      stop_sequence: null,
      usage: { input_tokens: 180, output_tokens: 10 },
      content: [{ type: 'text' as const, text: "I'm sorry, I can't help with that request." }],
    }
    return stream
      ? new Response(frames(reply), { headers: { 'content-type': 'text/event-stream' } })
      : Response.json(reply)
  },
  async fallback(payload) {
    return {
      id: 'chatcmpl_demo',
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: payload.model,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          logprobs: null,
          message: {
            role: 'assistant',
            refusal: null,
            content:
              "it('uses a default title for whitespace', () => {\n  expect(formatTitle('   ')).toBe('Untitled')\n})",
          },
        },
      ],
      usage: { prompt_tokens: 196, completion_tokens: 35, total_tokens: 231 },
    }
  },
}

export function seed(store: Store) {
  let rand = 314
  const random = () => (rand = (rand * 16807) % 2147483647) / 2147483647
  const now = Date.now()
  const recent: Outcome[] = [
    'Switched',
    'Passed',
    'Declined',
    'Passed',
    'Switched',
    'Passed',
    'Passed',
    'Expired',
  ]
  for (let i = 0; i < 24; i++) {
    const count = Math.floor(14 + (1 + Math.sin(i * 0.66)) * 18 + random() * 27)
    for (let j = 0; j < count; j++) {
      const first = i === 0 && j < recent.length
      const time =
        now -
        i * 3600000 -
        (first ? [34, 122, 253, 373, 518, 677, 710, 849][j] * 1000 : 900000 + Math.floor(random() * 2699000))
      const outcome = first
        ? recent[j]
        : random() < 0.092
          ? random() < 0.8
            ? 'Switched'
            : 'Declined'
          : 'Passed'
      const reason =
        outcome === 'Passed' ? null : (first ? j === 2 : random() < 0.36) ? 'Text match' : 'API stop'
      const model = (first ? j === 2 || j === 4 : random() < 0.25) ? 'claude-opus-5-6' : 'claude-sonnet-5-6'
      const target = outcome === 'Switched' ? (first && j === 4 ? 'gpt-5.4' : 'gpt-5.4-mini') : null
      const primary = usage(model, {
        input_tokens: Math.floor(200 + random() * 4800),
        output_tokens: Math.floor(10 + random() * (reason ? 50 : 1200)),
      })
      const fallback = target
        ? usage(target, { prompt_tokens: primary.input, completion_tokens: Math.floor(40 + random() * 1150) })
        : null
      store.save({
        id: randomUUID(),
        time,
        reason,
        model,
        target,
        primary,
        fallback,
        outcome,
        detail: 'Simulated request',
      })
    }
  }
}
