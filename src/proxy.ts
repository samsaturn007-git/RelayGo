import { randomUUID } from 'node:crypto'
import { detect, usage } from './detect.js'
import { liveStream } from './stream.js'
import type { Approvals } from './approvals.js'
import type { Turn } from './model.js'

export function problem(message: string, status: number) {
  return Response.json(
    { type: 'error', error: { type: status === 401 ? 'authentication_error' : 'api_error', message } },
    { status },
  )
}

export async function proxy(req: Request, approvals: Approvals) {
  const store = approvals.store
  const raw = await req.text()
  let body
  try {
    body = JSON.parse(raw)
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/.test(body.model) ||
      typeof body.model !== 'string' ||
      !Array.isArray(body.messages)
    )
      throw Error()
  } catch {
    return problem('Expected a Messages request', 400)
  }
  const url = new URL(req.url)
  const count = url.pathname.endsWith('/count_tokens')
  const turn: Turn = {
    id: randomUUID(),
    time: Date.now(),
    model: body.model,
    reason: null,
    target: null,
    outcome: 'Passed',
    primary: usage(body.model),
    fallback: null,
    detail: '',
  }
  if (store.policy.blocked.includes('anthropic')) {
    turn.outcome = 'Blocked'
    turn.detail = 'Anthropic blocked by project'
    turn.primary.cost = 0
    if (!count) store.save(turn)
    return problem(turn.detail, 403)
  }
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, req.signal])
  try {
    const path = (count ? '/v1/messages/count_tokens' : '/v1/messages') + url.search
    const upstream = await approvals.providers.primary(path, raw, req.headers, signal)
    const headers = new Headers()
    for (const key of ['content-type', 'request-id', 'retry-after', 'anthropic-version']) {
      if (upstream.headers.has(key)) headers.set(key, upstream.headers.get(key)!)
    }
    const init = { status: upstream.status, headers }
    if (!upstream.ok || count) {
      if (!count) {
        if (upstream.status === 429) approvals.capture(body, 'usage limit')
        turn.outcome = 'Failed'
        turn.detail = 'Primary HTTP ' + upstream.status
        store.save(turn)
      }
      return new Response(upstream.body, init)
    }
    if (headers.get('content-type')?.includes('text/event-stream') && upstream.body) {
      return new Response(liveStream(upstream.body, body, turn, approvals, controller, signal), init)
    }
    const bytes = await upstream.text()
    const reply = JSON.parse(bytes)
    const blocks = reply.content ?? []
    const tools = blocks.some(
      (b: { type: string }) => !['text', 'thinking', 'redacted_thinking'].includes(b.type),
    )
    const text = blocks.map((b: { text?: string }) => b.text ?? '').join('')
    turn.primary = usage(body.model, reply.usage)
    turn.reason = detect(reply.stop_reason, text, tools)
    if (turn.reason) approvals.capture(body, 'refusal')
    if (turn.reason && !tools) {
      const answer = await approvals.handoff(turn, body, signal)
      if (answer) return Response.json(answer)
    } else {
      if (turn.reason) {
        turn.outcome = 'Unsupported'
        turn.detail = 'Cannot replay after tool output'
      }
      store.save(turn)
    }
    return new Response(bytes, init)
  } catch {
    turn.outcome = signal.aborted ? 'Cancelled' : 'Failed'
    turn.detail = 'Primary request interrupted'
    if (!count) store.save(turn)
    return problem('Primary request interrupted', 502)
  }
}
