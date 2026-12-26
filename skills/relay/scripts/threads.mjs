// A thread travels with its checkpoints. The native session UUID stays in the
// client's profile. Match its fingerprint only after a user accepts a switch.
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { resolve, join } from 'node:path'
import { contextPages } from './context.mjs'
import { directory, sameRef } from './workspace.mjs'
import { idPattern } from './storage.mjs'

export const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const profile = (client) =>
  resolve(
    (client === 'claude' ? process.env.CLAUDE_CONFIG_DIR : process.env.CODEX_HOME) ||
      join(homedir(), '.' + client),
  )
const scope = (client, git) =>
  hash(client, profile(client), directory, git?.branch, git?.branch ? null : git?.head)

export function nativeId(client, filename) {
  const stem =
    client === 'claude' ? filename : filename.replace(/^rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-/, '')
  if ((client === 'codex' && stem === filename) || !stem.endsWith('.jsonl')) return
  const id = stem.slice(0, -6)
  if (uuid.test(id)) return id
}

export function threadId(item) {
  const id = item.auto?.thread?.id
  return idPattern.test(id) ? id : hash('thread', item.id).slice(0, 12)
}

export function linkedSession(item, client) {
  const link = item.auto?.thread?.links?.[client]
  if (link && link.scope === scope(client, item.git)) return link
}

// Look at each thread's newest copy first. An outdated link must not reconnect
// a chat which was replaced, or share a message written with sync disabled.
export function previousTurn(items, client, session, git, sync) {
  const seen = new Set()
  for (const item of items) {
    const { auto } = item
    if (!auto?.context || !sameRef(item.git, git)) continue
    const id = threadId(item)
    const link = linkedSession(item, client)
    if (auto.session === session) {
      if (auto.thread?.links?.[client] && link?.session !== session) continue
      if (!seen.has(id)) return item
      // An unlinked window continued its local copy. Leave the newer shared
      // conversation intact and start a separate timeline for this window.
      return {
        ...item,
        auto: { ...auto, thread: { id: hash('split', id, item.id).slice(0, 12), links: {} } },
      }
    }
    if (seen.has(id)) continue
    seen.add(id)
    if (
      sync &&
      auto.thread?.sync &&
      auto.client !== client &&
      (auto.reason !== 'unfinished' || auto.ended) &&
      link?.session === session &&
      linkedSession(item, auto.client)?.session === auto.session
    )
      return item
  }
}

// Extend only the selected checkpoint, never a different conversation that
// happens to share its working directory. Also recognize pre-link checkpoints.
export function advanceThread(source, id, git, context, client, sessionId) {
  const links = { ...source?.auto?.thread?.links }
  if (source?.auto?.context && !source.auto.thread && source.auto.session) {
    const prior = source.auto.client
    links[prior] = { session: source.auto.session, scope: scope(prior, source.git) }
  }
  if (typeof sessionId === 'string' && uuid.test(sessionId)) {
    links[client] = { session: hash(client, sessionId), scope: scope(client, git), turn: id }
    context.turns.at(-1).id = id
  } else delete links[client]
  return { id: threadId(source ?? { id }), links }
}

// Shorten the hook message only. The saved context and its page numbers always
// refer to the complete retained conversation, including earlier client turns.
export function updates(source, client, session) {
  const link = linkedSession(source, client)
  if (link?.session !== session || !link.turn) return source
  const context = source.auto.context
  const seen = context.turns.findIndex((turn) => turn.id === link.turn)
  if (seen < 0 || seen === context.turns.length - 1 || (seen === 0 && context.dropped)) return source
  const turns = context.turns.slice(seen + 1)
  if (contextPages({ turns }).length > 1) return source
  return { ...source, updatesOnly: true, auto: { ...source.auto, context: { ...context, turns } } }
}

export function conversation(item) {
  const { turns, dropped = 0, origin } = item.auto.context
  const messages = []
  for (const turn of turns) {
    const { time, client, user, reply, outcome } = turn
    if (user) messages.push({ role: 'user', time, text: user })
    if (reply) messages.push({ role: client, time, text: reply })
    if (outcome && !['conversation', 'historical'].includes(outcome))
      messages.push({ role: 'relay', time, text: client + ' · ' + outcome })
  }
  return { id: threadId(item), checkpoint: item.id, dropped, partial: !!origin?.partial, messages }
}
