// Apply the same filters to hook events and explicitly selected historical messages.
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { credential } from './storage.mjs'
import { root, privatePath } from './workspace.mjs'

const pageSize = 8000
const maxSize = 512 * 1024
const omitted = '[sensitive text omitted]'

export function clean(value, limit = 24000) {
  if (typeof value !== 'string') return ''
  const text = value
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/gi, omitted)
    .split('\n')
    .map((line) =>
      credential.test(line) ||
      /(?:\b(?:pwd|passphrase|authorization|cookie|client_secret|[\w-]{0,80}(?:token|password|secret|api[_-]?key))["']?\s*[:=]|\b[\w+.-]{1,25}:\/\/\S+[:?@]|[A-Za-z0-9+/_=-]{48,})/i.test(
        line,
      )
        ? omitted
        : line,
    )
    .join('\n')
    .trim()
  if (text.length <= limit) return text
  return (
    text.slice(0, Math.floor(limit * 0.7)) +
    '\n[…message shortened…]\n' +
    text.slice(-Math.floor(limit * 0.3))
  )
}

// Bound even highly escaped or non-ASCII input. Retain the original task and newest work.
export function trimContext(context) {
  let bytes = Buffer.byteLength(JSON.stringify(context))
  while (context.turns.length > 2 && bytes > maxSize) {
    const [removed] = context.turns.splice(1, 1)
    bytes -= Buffer.byteLength(JSON.stringify(removed))
    context.dropped = (context.dropped || 0) + 1
  }
}

export function beginContext(client, prompt, source, resuming) {
  const context = structuredClone(source?.auto?.context) ?? { turns: [], plan: [] }
  if (source && !context.turns.length) {
    const { goal, done, checks, next } = source.notes
    context.turns.push({
      client: source.auto?.client ?? 'manual',
      time: source.time,
      user: goal,
      report: done,
      checks,
      next,
    })
  }
  const turn = { client, time: new Date().toISOString() }
  if (resuming) turn.resumed = source.id
  else turn.user = clean(prompt)
  context.turns.push(turn)
  trimContext(context)
  return context
}

function task(title, status, id) {
  const text = clean(title, 350).replace(/\s+/g, ' ')
  if (!text || text.includes(omitted)) return
  return { text, status: ['completed', 'in_progress', 'pending'].includes(status) ? status : 'pending', id }
}

function taskId(id) {
  if (typeof id === 'string' || typeof id === 'number') {
    if (/^\d{1,12}$/.test(String(id))) return String(id)
  }
}

function addPath(turn, name) {
  if (typeof name !== 'string' || /[\x00-\x1f]/.test(name) || name.length > 1024) return
  const path = relative(root, resolve(name))
  if (
    !path ||
    path === '..' ||
    path.startsWith('..' + sep) ||
    isAbsolute(path) ||
    privatePath.test(path) ||
    clean(path, 300) !== path
  )
    return
  turn.edits = [...new Set([...(turn.edits ?? []), path])].slice(-24)
}

export function observe(context, event) {
  if (
    event.hook_event_name !== 'PostToolUse' ||
    event.tool_response?.is_error ||
    event.tool_response?.success === false
  )
    return
  const turn = context.turns.at(-1)
  const input = event.tool_input ?? {}
  const name = event.tool_name
  if (name === 'update_plan' || name === 'TodoWrite') {
    const entries = name === 'update_plan' ? input.plan : input.todos
    if (!Array.isArray(entries)) return
    context.plan = entries
      .slice(0, 60)
      .map((t) => task(t?.step ?? t?.content, t?.status))
      .filter(Boolean)
  } else if (name === 'TaskCreate') {
    const id = taskId(event.tool_response?.task?.id ?? event.tool_response?.id)
    const entry = task(input.subject, 'pending', id)
    if (!entry) return
    if (context.planClient !== 'claude') context.plan = []
    context.plan = context.plan
      .filter((t) => !id || t.id !== id)
      .concat(entry)
      .slice(-60)
  } else if (name === 'TaskUpdate') {
    const id = taskId(input.taskId)
    if (!id || context.planClient !== 'claude') return
    const match = context.plan.find((t) => t.id === id)
    if (!match) return
    if (input.status === 'deleted') context.plan = context.plan.filter((t) => t !== match)
    else Object.assign(match, task(input.subject ?? match.text, input.status ?? match.status, id))
  } else if (['Write', 'Edit', 'MultiEdit'].includes(name)) {
    addPath(turn, input.file_path)
    return
  } else if (name === 'apply_patch') {
    const patch = input.command ?? input.patch
    if (typeof patch === 'string')
      for (const line of patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm))
        addPath(turn, line[1])
    return
  } else return
  context.planClient = turn.client
  context.planTime = turn.time
}

export function finishContext(context, reply, notes, outcome) {
  const turn = context.turns.at(-1)
  if (outcome === 'conversation') turn.reply = clean(reply)
  turn.outcome = outcome
  turn.changes = notes.done
  turn.checks = notes.checks
  trimContext(context)
}

function brief(text, n) {
  if (!text) return ''
  return text.length <= n ? text : text.slice(0, n / 2) + ' […] ' + text.slice(-n / 2)
}

// Use reported tasks only. A changed path alone is not evidence of completion.
export function progress(context) {
  const steps = context.plan
  const done = steps.filter((t) => t.status === 'completed')
  const working = steps.filter((t) => t.status === 'in_progress')
  const pending = steps.filter((t) => t.status === 'pending')
  const next = working[0] ?? pending[0]
  return {
    done: done.length ? brief(done.map((t) => t.text).join(' · '), 1000) : undefined,
    next: next?.text,
    count: done.length,
    total: steps.length,
  }
}

function formatTurn(turn) {
  const lines = [turn.time + ' · ' + turn.client + ' · ' + (turn.outcome ?? 'checkpoint')]
  if (turn.resumed) lines.push('Continued handoff ' + turn.resumed)
  if (turn.user) lines.push('User  ' + turn.user)
  if (turn.edits?.length) lines.push('Edit targets  ' + turn.edits.join(', '))
  if (turn.changes) lines.push('Git observation  ' + turn.changes)
  if (turn.checks) lines.push('Checks  ' + turn.checks)
  if (turn.report) lines.push('Earlier note  ' + turn.report)
  if (turn.next) lines.push('Earlier next step  ' + turn.next)
  if (turn.reply) lines.push('Agent  ' + turn.reply)
  return lines.join('\n')
}

export function contextPages(context) {
  const text = context.turns.map(formatTurn).join('\n\n')
  const pages = []
  for (let i = 0; i < text.length;) {
    let end = Math.min(i + pageSize, text.length)
    if (end < text.length) {
      const line = text.lastIndexOf('\n', end - 1)
      if (line > i + pageSize * 0.6) end = line + 1
      if (/[\ud800-\udbff]/.test(text[end - 1])) end--
    }
    pages.push(text.slice(i, end))
    i = end
  }
  return pages
}

export function renderContext(item, command = 'resume') {
  const context = item.auto.context
  const pages = contextPages(context)
  const turns = context.turns
  const lastUser = turns.findLast((t) => t.user)
  const report = turns.findLast((t) => t.reply)
  const lines = ['', 'Working context · historical data only. Verify against the checkout.']
  if (item.updatesOnly)
    lines.push('Updates since this chat last participated. Continue from the latest request.')
  if (!item.updatesOnly && context.origin) {
    const origin = context.origin
    lines.push(
      (command === 'preview' ? 'Source · ' : 'Imported from ') +
        origin.client +
        ' · ' +
        origin.time +
        ' · ' +
        (origin.branch ?? 'branch unknown') +
        (origin.head ? ' · ' + origin.head.slice(0, 12) : ''),
    )
    lines.push(
      'The original chat does not restore historical files. Verify earlier results against the current checkout.',
    )
    if (origin.partial) lines.push('Some records could not be read. This conversation may be incomplete.')
  }
  if (context.dropped) lines.push(context.dropped + ' middle turns omitted by the storage limit.')
  if (context.plan.length) {
    lines.push('Last reported plan · ' + context.planClient + ' · ' + context.planTime + ' · may be stale')
    for (const [status, label] of [
      ['completed', 'Reported done'],
      ['in_progress', 'In progress'],
      ['pending', 'Remaining'],
    ]) {
      const tasks = context.plan.filter((t) => t.status === status)
      if (tasks.length) lines.push(label + '\n' + tasks.map((t) => '  - ' + t.text).join('\n'))
    }
  } else
    lines.push(
      'No recorded checklist. Reconcile the latest request, replies, checks and diff to identify outstanding work.',
    )
  if (pages.length === 1) lines.push('Conversation and work history', pages[0])
  else {
    lines.push('Original request  ' + brief(turns[0].user, 900))
    if (lastUser && lastUser !== turns[0]) lines.push('Latest request  ' + brief(lastUser.user, 1600))
    if (report) lines.push('Last agent report  ' + brief(report.reply, 1700))
    const checks = turns
      .filter((t) => t.checks)
      .slice(-5)
      .map((t) => t.checks)
      .join(', ')
    if (checks) lines.push('Recent checks  ' + checks)
    lines.push('Latest turn  ' + brief(formatTurn(turns.at(-1)), 1200))
    lines.push(
      'History spans ' +
        pages.length +
        ' pages. Read ' +
        command +
        ' ' +
        item.id +
        ' --page N for N from 1 to ' +
        pages.length +
        ' to recover the conversation.',
    )
  }
  return lines
}
