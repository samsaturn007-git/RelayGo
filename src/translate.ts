import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
  ChatCompletionMessageFunctionToolCall,
} from 'openai/resources/chat/completions'
import { detect } from './detect.js'

export type Payload = ChatCompletionCreateParamsNonStreaming
const text = z.object({ type: z.literal('text'), text: z.string() })
const plain = z.union([z.string(), z.array(text).transform((blocks) => blocks.map((t) => t.text).join('\n'))])
const object = z.record(z.string(), z.unknown())
const name = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const toolUse = z.object({ type: z.literal('tool_use'), name, id: z.string(), input: object })
const result = z.object({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  content: plain.default(''),
  is_error: z.boolean().optional(),
})
const message = z.object({
  role: z.enum(['assistant', 'user']),
  content: z.union([
    z.string(),
    z.array(
      z.discriminatedUnion('type', [
        text,
        toolUse,
        result,
        z.object({ type: z.enum(['thinking', 'redacted_thinking']) }),
      ]),
    ),
  ]),
})
const request = z.object({
  system: plain.optional(),
  messages: z.array(z.union([message, z.object({ role: z.literal('system'), content: plain })])).min(1),
  max_tokens: z.number().int().positive(),
  tools: z
    .array(
      z.object({
        type: z.literal('custom').optional(),
        name,
        description: z.string().optional(),
        input_schema: object,
      }),
    )
    .optional(),
  tool_choice: z
    .object({
      type: z.enum(['auto', 'none', 'any', 'tool']),
      name: name.optional(),
      disable_parallel_tool_use: z.boolean().optional(),
    })
    .optional(),
  output_config: z.object({ format: z.never().optional() }).optional(),
  mcp_servers: z.never().optional(),
  container: z.never().optional(),
  output_format: z.never().optional(),
})

// Only translate supported structures. Never turn tool data into system instructions.
export function translate(body: unknown, model: string): Payload {
  const input = request.parse(body)
  const messages: ChatCompletionMessageParam[] = []
  if (input.system) messages.push({ role: 'system', content: input.system })
  const pending = new Set<string>()
  for (const m of input.messages) {
    if (m.role === 'system') {
      if (m.content) messages.push({ role: 'system', content: m.content })
      continue
    }
    if (typeof m.content === 'string') {
      if (pending.size) throw Error('Missing tool result')
      messages.push({ role: m.role, content: m.content })
      continue
    }
    const parts: string[] = []
    const calls: ChatCompletionMessageFunctionToolCall[] = []
    for (const block of m.content) {
      if (block.type === 'text') parts.push(block.text)
      if (block.type === 'tool_use') {
        if (m.role !== 'assistant' || pending.has(block.id)) throw Error('Invalid tool use')
        pending.add(block.id)
        calls.push({
          type: 'function',
          id: block.id,
          function: { name: block.name, arguments: JSON.stringify(block.input) },
        })
      }
      if (block.type === 'tool_result') {
        if (m.role !== 'user' || !pending.delete(block.tool_use_id)) throw Error('Unpaired tool result')
        messages.push({
          role: 'tool',
          tool_call_id: block.tool_use_id,
          content: (block.is_error ? '[tool error]\n' : '') + block.content,
        })
      }
    }
    if (m.role === 'assistant' && (parts.length || calls.length)) {
      messages.push({
        role: m.role,
        content: parts.join('\n') || null,
        ...(calls.length ? { tool_calls: calls } : {}),
      })
    }
    if (m.role === 'user' && parts.length) {
      if (pending.size) throw Error('Incomplete tool results')
      messages.push({ role: m.role, content: parts.join('\n') })
    }
  }
  if (pending.size) throw Error('Unresolved tool calls')

  const out: Payload = {
    model,
    messages,
    store: false,
    stream: false,
    max_completion_tokens: input.max_tokens,
  }
  if (input.tools?.length) {
    out.tools = input.tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.input_schema },
    }))
    const choice = input.tool_choice
    if (choice?.type === 'tool')
      out.tool_choice = { type: 'function', function: { name: name.parse(choice.name) } }
    else if (choice) out.tool_choice = choice.type === 'any' ? 'required' : choice.type
    if (choice?.disable_parallel_tool_use) out.parallel_tool_calls = false
  }
  return out
}

export type Block =
  { type: 'text'; text: string } | { type: 'tool_use'; name: string; id: string; input: unknown }

export function toClaude(reply: ChatCompletion, sent: Payload) {
  const choice = reply.choices[0]
  const m = choice.message
  if (
    m.refusal ||
    detect(
      choice.finish_reason === 'stop' ? 'end_turn' : choice.finish_reason,
      m.content ?? '',
      !!m.tool_calls?.length,
    )
  )
    return null
  const content: Block[] = []
  if (m.content) content.push({ type: 'text', text: m.content })
  if (sent.parallel_tool_calls === false && (m.tool_calls?.length ?? 0) > 1)
    throw Error('Unexpected parallel tools')
  const ids = new Set<string>()
  for (const call of m.tool_calls ?? []) {
    if (
      call.type !== 'function' ||
      choice.finish_reason !== 'tool_calls' ||
      !call.id ||
      ids.has(call.id) ||
      sent.tool_choice === 'none' ||
      (typeof sent.tool_choice === 'object' &&
        sent.tool_choice.type === 'function' &&
        sent.tool_choice.function.name !== call.function.name) ||
      !sent.tools?.some((t) => t.type === 'function' && t.function.name === call.function.name)
    )
      throw Error('Invalid tool call')
    ids.add(call.id)
    content.push({
      type: 'tool_use',
      name: call.function.name,
      id: call.id,
      input: object.parse(JSON.parse(call.function.arguments)),
    })
  }
  if (!content.length) throw Error('Empty completion')
  return {
    id: 'msg_' + randomUUID().replaceAll('-', ''),
    type: 'message',
    model: sent.model,
    role: 'assistant',
    content,
    stop_reason: ids.size ? 'tool_use' : choice.finish_reason === 'length' ? 'max_tokens' : 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: reply.usage?.prompt_tokens ?? 0,
      output_tokens: reply.usage?.completion_tokens ?? 0,
    },
  }
}
export type Answer = NonNullable<ReturnType<typeof toClaude>>

export function event(type: string, data: object = {}) {
  return 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n'
}

export function frames(answer: Answer, offset: number | null = null) {
  let output = ''
  const { stop_reason, usage, content } = answer
  if (offset === null) {
    output += event('message_start', {
      message: { ...answer, stop_reason: null, content: [], usage: { ...usage, output_tokens: 0 } },
    })
  }
  const blocks: Block[] =
    offset === null
      ? content
      : [{ type: 'text', text: '\n\n[Continued by ' + answer.model + ']\n\n' }, ...content]
  blocks.forEach((b, i) => {
    const index = (offset ?? 0) + i
    const content_block = b.type === 'text' ? { type: 'text', text: '' } : { ...b, input: {} }
    const delta =
      b.type === 'text'
        ? { type: 'text_delta', text: b.text }
        : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) }
    output +=
      event('content_block_start', { index, content_block }) +
      event('content_block_delta', { index, delta }) +
      event('content_block_stop', { index })
  })
  return (
    output +
    event('message_delta', { delta: { stop_reason, stop_sequence: null }, usage }) +
    event('message_stop')
  )
}
