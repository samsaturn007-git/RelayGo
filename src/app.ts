import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { serveStatic } from '@hono/node-server/serve-static'
import { z } from 'zod'
import { Approvals, type Checkpoint } from './approvals.js'
import { policySchema, type Snapshot } from './model.js'
import { demoInput } from './demo.js'
import { problem, proxy } from './proxy.js'
import type { Providers } from './providers.js'
import type { Store } from './store.js'

export interface Config {
  demo: boolean
  project: string
  port: number
  agent: string
  admin: string
  web?: string
  checkpoint?: Checkpoint
}

export function application(store: Store, providers: Providers, config: Config) {
  const app = new Hono()
  const approvals = new Approvals(store, providers, config.demo ? undefined : config.checkpoint)
  const { demo, project, port, agent, admin } = config
  app.onError(() => problem('Local request failed', 500))
  app.use('*', async (c, next) => {
    const url = new URL(c.req.url)
    const origin = c.req.header('origin')
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      Number(url.port) !== port ||
      (origin && origin !== url.origin) ||
      c.req.header('sec-fetch-site') === 'cross-site'
    ) {
      return problem('Loopback requests only', 403)
    }
    c.header('Cache-Control', 'no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    await next()
  })
  app.use('*', bodyLimit({ maxSize: 16 * 1024 * 1024, onError: () => problem('Payload too large', 413) }))
  app.use('/v1/*', async (c, next) => {
    if (c.req.header('x-api-key') !== agent && c.req.header('authorization') !== 'Bearer ' + agent)
      return problem('Invalid proxy credential', 401)
    await next()
  })
  app.post('/v1/messages', (c) => proxy(c.req.raw, approvals))
  app.post('/v1/messages/count_tokens', (c) => proxy(c.req.raw, approvals))
  app.use('/api/*', async (c, next) => {
    if (!demo && c.req.header('authorization') !== 'Bearer ' + admin)
      return problem('Open the console link from the terminal', 401)
    if (c.req.method !== 'GET' && c.req.header('content-type') !== 'application/json')
      return problem('JSON required', 415)
    await next()
  })
  app.get('/api/status', (c) => {
    const { q = '', status = '', page = '', limit = '' } = c.req.query()
    const size = limit === '6' ? 6 : 20
    const data: Snapshot = {
      demo,
      project,
      policy: store.policy,
      ready: !!providers.fallback,
      primary: store.lastModel ?? 'Claude Code',
      pending: [...approvals.waiting.values()].map((w) => w.prompt),
      ...store.summary(),
      ...store.list(q, status, Math.max(0, parseInt(page) || 0) * size, size),
    }
    return c.json(data)
  })
  app.get('/api/activity.csv', (c) => {
    const { q = '', status = '' } = c.req.query()
    const lines = store.csv(q, status)
    const encoder = new TextEncoder()
    return new Response(
      new ReadableStream({
        pull(ctrl) {
          const line = lines.next()
          if (line.done) ctrl.close()
          else ctrl.enqueue(encoder.encode(line.value))
        },
        cancel() {
          lines.return()
        },
      }),
      {
        headers: {
          'Content-Type': 'text/csv; charset=UTF-8',
          'Content-Disposition': 'attachment; filename="relay-activity.csv"',
        },
      },
    )
  })
  app.put('/api/policy', async (c) => {
    const result = policySchema.safeParse(await c.req.json().catch(() => null))
    if (!result.success) return problem('Invalid project policy', 400)
    approvals.update(result.data)
    return c.json(result.data)
  })
  app.get('/api/pending/:id', (c) => {
    const body = approvals.preview(c.req.param('id'), c.req.query('model') ?? '')
    return body ? c.json(body) : problem('No matching approval', 404)
  })
  app.post('/api/pending/:id', async (c) => {
    const input = z
      .strictObject({ model: z.string().nullable() })
      .safeParse(await c.req.json().catch(() => undefined))
    if (!input.success) return problem('Choose a listed model or decline', 400)
    return approvals.decide(c.req.param('id'), input.data.model)
      ? c.json({ ok: true })
      : problem('Approval unavailable', 409)
  })
  if (demo)
    app.post('/api/demo', (c) => {
      const req = new Request(new URL('/v1/messages', c.req.url), {
        method: 'POST',
        body: JSON.stringify(demoInput),
        signal: c.req.raw.signal,
      })
      return proxy(req, approvals)
    })
  if (config.web) app.get('*', serveStatic({ root: config.web }))
  return app
}
