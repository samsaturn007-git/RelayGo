import type { Prompt, Turn, Outcome, Policy } from './model.js'
import { translate, toClaude, type Answer, type Payload } from './translate.js'
import { usage } from './detect.js'
import type { Providers } from './providers.js'
import type { Store } from './store.js'

interface Waiting {
  prompt: Prompt
  body: Payload
  finish: (status: Outcome, model?: string) => void
}
export type Checkpoint = (request: unknown, reason: 'refusal' | 'usage limit') => void

export class Approvals {
  waiting = new Map<string, Waiting>()
  store: Store
  providers: Providers
  constructor(
    store: Store,
    providers: Providers,
    private checkpoint?: Checkpoint,
  ) {
    this.store = store
    this.providers = providers
  }

  capture(request: unknown, reason: 'refusal' | 'usage limit') {
    try {
      this.checkpoint?.(request, reason)
    } catch {
      // A disk or Git error must not change the original response or approval flow.
      console.error('RelayGo could not save the local handoff.')
    }
  }

  update(policy: Policy) {
    this.store.policy = policy
    // Never retain an old approval prompt under new rules.
    for (const entry of this.waiting.values()) entry.finish('Cancelled')
  }

  preview(id: string, model: string) {
    const entry = this.waiting.get(id)
    if (!entry || Date.now() >= entry.prompt.expires || !entry.prompt.choices.includes(model)) return null
    return { ...entry.body, model }
  }

  decide(id: string, model: string | null) {
    const entry = this.waiting.get(id)
    if (!entry) return false
    if (Date.now() >= entry.prompt.expires) {
      entry.finish('Expired')
      return false
    }
    if (model === null) entry.finish('Declined')
    else {
      const policy = this.store.policy
      if (
        !entry.prompt.choices.includes(model) ||
        !policy.order.includes(model) ||
        policy.blocked.includes('openai')
      )
        return false
      entry.finish('Approved', model)
    }
    return true
  }

  async handoff(turn: Turn, original: unknown, signal: AbortSignal): Promise<Answer | null> {
    const set = (outcome: Outcome, detail: string) => {
      Object.assign(turn, { outcome, detail })
      this.store.save(turn)
      return null
    }
    const policy = this.store.policy
    if (signal.aborted) return set('Cancelled', 'Client disconnected')
    if (policy.blocked.includes('openai')) return set('Blocked', 'OpenAI blocked by project')
    if (!policy.order.length || !this.providers.fallback) return set('Unavailable', 'No configured fallback')
    if (this.waiting.size >= 8) return set('Unavailable', 'Approval queue full')

    let body: Payload
    try {
      body = translate(original, policy.order[0])
    } catch {
      return set('Unsupported', 'Context cannot be transferred faithfully')
    }
    const prompt: Prompt = {
      id: turn.id,
      reason: turn.reason!,
      model: turn.model,
      choices: policy.order,
      expires: Date.now() + policy.expiry * 1000,
      messages: body.messages.length,
      tools: body.tools?.length ?? 0,
      bytes: Buffer.byteLength(JSON.stringify(body)),
    }
    set('Pending', 'Waiting for one-time approval')
    const model = await new Promise<string | undefined>((resolve) => {
      const abort = () => finish('Cancelled')
      const timer = setTimeout(() => finish('Expired'), policy.expiry * 1000)
      const finish = (status: Outcome, target?: string) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        this.waiting.delete(turn.id)
        turn.target = target ?? null
        set(status, target ? 'One-time approval granted' : 'Original response retained')
        resolve(target)
      }
      signal.addEventListener('abort', abort, { once: true })
      this.waiting.set(turn.id, { prompt, body, finish })
    })
    if (!model) return null
    const latest = this.store.policy
    if (signal.aborted || latest.blocked.includes('openai') || !latest.order.includes(model)) {
      return set('Cancelled', 'Handoff cancelled before transfer')
    }
    try {
      const sent = { ...body, model }
      const reply = await this.providers.fallback(sent, signal)
      turn.fallback = usage(model, reply.usage)
      const answer = toClaude(reply, sent)
      if (!answer) return set('Refused', 'Fallback refused. Original response retained')
      set('Switched', 'One-time handoff completed')
      return answer
    } catch {
      return signal.aborted
        ? set('Cancelled', 'Client disconnected during handoff')
        : set('Failed', 'Fallback failed. Original response retained')
    }
  }
}
