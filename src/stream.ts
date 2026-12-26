import { detect, usage } from './detect.js'
import type { Turn } from './model.js'
import type { Approvals } from './approvals.js'
import { event, frames } from './translate.js'

// Yield whole frames so an untouched stream keeps its exact SSE formatting, even
// when UTF-8, JSON or a CRLF delimiter was split across network packets.
async function* split(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder()
  let buf = ''
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true })
    let boundary
    while ((boundary = /\r?\n\r?\n/.exec(buf))) {
      const end = boundary.index + boundary[0].length
      yield buf.slice(0, end)
      buf = buf.slice(end)
    }
    if (buf.length > 8 * 1024 * 1024) throw Error('SSE event too large')
  }
  buf += decoder.decode()
  if (buf) yield buf
}

function parse(raw: string) {
  const data = raw
    .split(/\r?\n/)
    .filter((s) => s.startsWith('data:'))
    .map((s) => s.slice(5))
    .join('\n')
  if (!data || data.trim() === '[DONE]') return {}
  return JSON.parse(data)
}

// Most answers stream after a short prefix. Hold a likely refusal so that an
// approved answer can replace it instead of emitting two message_start events.
function hold(text: string) {
  return (
    text.length < 24 ||
    (text.length <= 1800 &&
      /^\s*(?:I (?:can['’]?t|cannot|won['’]t|will not|decline|refuse|apologi)|I(?:['’]m| am) (?:sorry|unable|not able)|Sorry|Unfortunately|Opus|Sonnet|Haiku|∷|●)/i.test(
        text,
      ))
  )
}

export async function* relayStream(
  body: ReadableStream<Uint8Array>,
  original: unknown,
  turn: Turn,
  approvals: Approvals,
  signal: AbortSignal,
) {
  let buffer = ''
  let committed = false
  let unsafe = false
  let nextBlock = 0
  let text = ''
  let stop = null
  let finished = false
  let info = {}
  const active = new Set<number>()
  for await (const raw of split(body)) {
    const data = parse(raw)
    if (data.type === 'message_start') {
      info = data.message.usage ?? {}
    }
    if (data.type === 'content_block_start') {
      active.add(data.index)
      nextBlock = Math.max(nextBlock, data.index + 1)
      if (data.content_block.type === 'text') text += data.content_block.text ?? ''
      else if (!['thinking', 'redacted_thinking'].includes(data.content_block.type)) unsafe = true
    }
    if (data.type === 'content_block_delta' && data.delta.type === 'text_delta' && text.length <= 1800)
      text += data.delta.text
    if (data.type === 'content_block_stop') active.delete(data.index)
    if (data.type === 'message_delta') {
      info = { ...info, ...data.usage }
      stop = data.delta.stop_reason ?? stop
    }
    if (data.type === 'message_stop') finished = true
    if (data.type === 'error') {
      if (data.error?.type === 'rate_limit_error') approvals.capture(original, 'usage limit')
      turn.outcome = 'Failed'
      turn.detail = 'Primary stream error'
    }
    buffer += raw
    if (!stop && (committed || unsafe || !hold(text) || buffer.length > 256 * 1024)) {
      yield buffer
      buffer = ''
      committed = true
    }
    if (finished) break
  }
  turn.primary = usage(turn.model, info)
  if (!finished || !stop || turn.outcome === 'Failed') {
    turn.outcome = 'Failed'
    turn.detail ||= 'Incomplete primary stream'
  } else {
    turn.reason = detect(stop, text, unsafe)
    if (turn.reason) {
      approvals.capture(original, 'refusal')
      if (unsafe || active.size > 0) {
        turn.outcome = 'Unsupported'
        turn.detail = 'Cannot replay after tool output or an unfinished block'
      } else {
        const answer = await approvals.handoff(turn, original, signal)
        yield answer ? frames(answer, committed ? nextBlock : null) : buffer
        return
      }
    }
  }
  approvals.store.save(turn)
  if (buffer) yield buffer
}

export function liveStream(
  body: ReadableStream<Uint8Array>,
  original: unknown,
  turn: Turn,
  approvals: Approvals,
  controller: AbortController,
  signal: AbortSignal,
) {
  const encoder = new TextEncoder()
  const stream = new TransformStream<Uint8Array, Uint8Array>()
  const writer = stream.writable.getWriter()
  const write = (s: string) => writer.write(encoder.encode(s))
  const heartbeat = setInterval(() => {
    if (writer.desiredSize && writer.desiredSize > 0) write(event('ping')).catch(() => controller.abort())
  }, 12000)
  writer.closed.catch(() => controller.abort())
  void (async () => {
    try {
      for await (const frame of relayStream(body, original, turn, approvals, signal)) await write(frame)
    } catch {
      if (!['Switched', 'Declined', 'Expired', 'Cancelled'].includes(turn.outcome)) {
        turn.outcome = signal.aborted ? 'Cancelled' : 'Failed'
        turn.detail = 'Stream interrupted'
        approvals.store.save(turn)
      }
      if (!controller.signal.aborted)
        await write(event('error', { error: { type: 'api_error', message: 'Stream interrupted' } })).catch(
          () => {},
        )
    } finally {
      clearInterval(heartbeat)
      await writer.close().catch(() => {})
    }
  })()
  return stream.readable
}
