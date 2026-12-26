import { randomUUID } from 'node:crypto'
import { existsSync, unlinkSync } from 'node:fs'
import { detect } from './detect.mjs'
import { beginContext, finishContext, observe, progress, trimContext } from './context.mjs'
import { credential, file, history, read, save } from './storage.mjs'
import { compare, sameRef, workspace } from './workspace.mjs'
import { advanceThread, hash, previousTurn, updates } from './threads.mjs'

const omitted = 'Goal unavailable. Confirm the task with the user before editing.'
const continuation = 'Review the current diff and verify outstanding work before continuing.'
const relayCommand = /^(?:\/relay\b|(?:please\s+)?(?:use\s+)?\$relay\b|\[\$relay\]|<command-message>relay<)/i

function excerpt(prompt) {
  const line = typeof prompt === 'string' ? prompt.trim().split(/[\r\n]/, 1)[0] : ''
  if (
    !line ||
    /[\x00-\x1f\x7f]|^```|^<|https?:\/\/\S+[:?@]|[A-Za-z0-9+/=_-]{48}/.test(line) ||
    credential.test(line)
  )
    return omitted
  return line.length > 320 ? line.slice(0, 319) + '…' : line
}

function snapshot() {
  try {
    return workspace()
  } catch {
    return null
  }
}

function reason(event) {
  const failure = event.hook_event_name !== 'Stop'
  const last = String(event.last_assistant_message ?? '')
    .trim()
    .replace(/^API Error:\s*/i, '')
  const message = failure ? [event.error, event.error_details, last].filter(Boolean).join(' ') : last
  if (
    detect(event.stop_reason ?? 'end_turn', last) ||
    (failure &&
      /\b(?:refusal|content_filter|safety_violation|safeguards (?:stopped|flagged))\b/i.test(message))
  )
    return 'refusal'
  if (
    failure &&
    /\b(?:429|usage_limit_reached|rate_limit(?:_exceeded|_error)?|insufficient_quota|billing_error|quota_exceeded|too many requests|(?:rate|usage|spending) limit|exceeded your current quota|out of credits)\b/i.test(
      message,
    )
  )
    return 'usage limit'
  if (
    /^(?:(?:you['’]ve|you have|you) (?:hit|reached|exceeded) (?:your |the )?(?:(?:claude|codex|session|weekly|daily|usage|rate|plan) ){0,3}limit\b|(?:usage|rate|session|weekly|daily) limit (?:reached|exceeded)|you['’]re out of credits|request rejected \(429\))/i.test(
      last,
    )
  )
    return 'usage limit'
  return null
}

// Keep only a verification category and observed outcome. Never copy commands or output.
export function check(event) {
  if (!['Bash', 'exec_command', 'shell', 'shell_command'].includes(event.tool_name)) return
  const command = String(event.tool_input?.command ?? event.tool_input?.cmd ?? '')
  const match = command.match(
    /^(?:(?:npm|pnpm|yarn|bun|cargo|go|make)\s+(?:run\s+)?(test|check|build|lint|typecheck)\b|(?:npx\s+)?(?:vitest|jest|pytest|node\s+--test|python3?\s+-m\s+pytest)\b)/,
  )
  if (!match) return
  const result = event.tool_response
  const code =
    result?.exit_code ??
    result?.exitCode ??
    (typeof result === 'string' && result.match(/(?:^|\n)Process exited with code (\d+)\b/)?.[1])
  const failed = event.hook_event_name === 'PostToolUseFailure' || result?.is_error === true
  const outcome = failed ? 'failed' : /^\d{1,3}$/.test(String(code)) ? 'exit ' + code : 'result unknown'
  return (match[1] || 'test') + ' (' + outcome + ')'
}

export function handle(client, event, remember = false, sync = false) {
  const name = event.hook_event_name
  if (!event.session_id || event.agent_id || event.agent_type || event.is_sidechain) return
  if (
    name === 'PostModelRequest' &&
    (event.status === 'cancelled' || (event.kind && event.kind !== 'sampling'))
  )
    return
  const submitted = name === 'UserPromptSubmit'
  const turn = event.turn_id ?? event.prompt_id
  const session = hash(client, event.session_id)
  if (name === 'SessionEnd' || name === 'Interrupt') {
    const draft = history().find(
      (item) =>
        item.auto?.session === session &&
        item.auto.reason === 'unfinished' &&
        (name === 'SessionEnd' || !turn || item.auto.key === hash(session, turn)),
    )
    if (!draft || draft.auto.ended) return
    if (draft.auto.context && remember) {
      return finish(draft, event, name === 'Interrupt' ? 'interrupted' : 'unfinished')
    }
    save(draft.notes, draft.git, { ...draft.auto, ended: true }, draft.id)
    return
  }
  const key = hash(session, turn ?? randomUUID())
  const id = key.slice(0, 12)
  if (submitted) {
    if (typeof event.prompt !== 'string' || existsSync(file(id))) return
    const prompt = event.prompt.trim()
    const resume = prompt.match(/^(?:\/relay|\$relay)\s+resume(?:\s+([0-9a-f]{12}))?$/)
    if (!resume && relayCommand.test(prompt)) return
    if (resume && !resume[1] && !remember) return
    let goal = excerpt(prompt)
    const git = snapshot()
    let source
    if (resume) {
      if (resume[1] && !existsSync(file(resume[1]))) return
      source = resume[1] ? read(resume[1]) : history().find((item) => sameRef(item.git, git))
      if (!source || (!source.auto && !remember) || !sameRef(source.git, git)) return
      goal = source.notes.goal
    } else if (remember) {
      source = previousTurn(history(), client, session, git, sync)
    }
    const context = remember ? beginContext(client, prompt, source, !!resume) : undefined
    if (context && !resume) goal = excerpt(context.turns.at(-1).user)
    const thread = context && advanceThread(source, id, git, context, client, event.session_id)
    if (sync && thread?.links.claude && thread.links.codex && (resume || source?.auto?.thread?.sync))
      thread.sync = true
    const auto = { client, session, key, reason: 'unfinished', context, thread }
    save({ goal, next: continuation }, git, auto, id)
    // Pin an unqualified resume to the actual note even when it has no full
    // context. The new in-progress checkpoint would otherwise be newest.
    if (remember && resume) return source.auto?.context ? updates(source, client, session) : source
    if (sync && !resume && source && source.auto.session !== session)
      return { ...updates(source, client, session), followup: true }
    return
  }

  // Older clients can omit the prompt ID. Never borrow a different session's goal.
  const current = turn
    ? existsSync(file(id)) && read(id)
    : history().find((item) => item.auto?.session === session && item.auto.reason === 'unfinished')
  if (!current || current.auto?.session !== session || (turn && current.auto.key !== key)) return
  const { auto, notes } = current
  if (auto.reason !== 'unfinished' && !auto.retryable) return
  if (name === 'PostToolUse' || name === 'PostToolUseFailure') {
    const observed = check(event)
    if (remember && auto.context) {
      observe(auto.context, event)
      if (observed) {
        notes.checks = [...(notes.checks?.split(', ') ?? []), observed].slice(-12).join(', ')
        auto.context.turns.at(-1).checks = notes.checks
      }
      trimContext(auto.context)
      return save(notes, current.git, auto, current.id)
    }
    if (!observed) {
      if (Date.now() - Date.parse(current.time) > 60000 && auto.reason === 'unfinished')
        save(notes, current.git, auto, current.id)
      return
    }
    notes.checks = [...(notes.checks?.split(', ') ?? []), observed].slice(-4).join(', ')
    save(notes, current.git, auto, current.id)
    return
  }
  if (name === 'PostModelRequest' && event.status !== 'failed') {
    // A transient rate limit can recover within the same turn.
    if (auto.retryable && event.status === 'completed') {
      if (auto.context) {
        const latest = auto.context.turns.at(-1)
        delete latest.outcome
        delete latest.changes
        delete notes.done
      }
      save(notes, current.git, { ...auto, reason: 'unfinished', retryable: false }, current.id)
    }
    return
  }
  if (!['Stop', 'StopFailure', 'PostModelRequest'].includes(name)) return
  const why = reason(event)
  if (!why) {
    // A structured refusal can appear as an empty Stop, or send no final event.
    if (name === 'Stop' && !event.last_assistant_message?.trim()) {
      if (remember && auto.context && auto.reason === 'unfinished')
        return finish(current, event, 'unfinished')
      if (auto.reason === 'unfinished') save(notes, current.git, { ...auto, ended: true }, current.id)
      return
    }
    if (remember && auto.context)
      return finish(current, event, name === 'Stop' ? 'conversation' : 'interrupted')
    if (name !== 'PostModelRequest' || !auto.retryable) unlinkSync(file(current.id))
    return
  }
  if (auto.retryable && name === 'PostModelRequest' && auto.reason === why) return
  return finish(current, event, why)
}

function finish(current, event, why) {
  const { auto, notes } = current
  const name = event.hook_event_name
  const git = snapshot() ?? current.git
  const drift = compare(current.git, git)
  if (drift) {
    const paths = [...drift.added, ...drift.changed]
    const summary = paths.length === 1 ? '1 changed path' : paths.length + ' changed paths'
    const examples = paths
      .filter((p) => !credential.test(p))
      .slice(0, 4)
      .join(', ')
      .slice(0, 400)
    notes.done = summary + ' observed since the prompt' + (examples ? ' (' + examples + ')' : '') + '.'
    if (drift.headChanged || drift.branchChanged) notes.done += ' Git HEAD or branch changed.'
    if (drift.partial) notes.done += ' The path list is partial.'
  }
  if (auto.context) {
    finishContext(auto.context, event.last_assistant_message, notes, why)
    const plan = progress(auto.context)
    if (plan.total) {
      notes.done = plan.done ? 'Reported complete · ' + plan.done : undefined
      notes.next = plan.next ?? 'Verify the completed checklist against the latest request.'
    }
    if (why === 'unfinished') auto.ended = true
  }
  const saved = save(notes, git, { ...auto, reason: why, retryable: name === 'PostModelRequest' }, current.id)
  // Keep one rolling normal checkpoint per session and branch. An interrupted
  // or manual save stays independently resumable even after switching clients.
  if (auto.context && why === 'conversation') {
    for (const item of history()) {
      if (
        item.id !== saved.id &&
        item.auto?.reason === 'conversation' &&
        item.auto.session === auto.session &&
        item.time < saved.time &&
        sameRef(item.git, git)
      )
        unlinkSync(file(item.id))
    }
  }
  return saved
}

// Bare Claude sessions skip settings hooks. The gateway already knows a turn stopped.
export function gatewaySave(input, reason) {
  let prompt
  for (const message of [...input.messages].reverse()) {
    if (message.role !== 'user') continue
    const parts = Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }]
    prompt = parts.find(
      (p) => p?.type === 'text' && typeof p.text === 'string' && !p.text.trim().startsWith('<'),
    )?.text
    if (prompt) break
  }
  if (prompt && relayCommand.test(prompt.trim())) return
  const key = hash('gateway', input.model, input.messages)
  const id = key.slice(0, 12)
  if (existsSync(file(id)) && Date.now() - Date.parse(read(id).time) < 60000) return
  save({ goal: excerpt(prompt), next: continuation }, snapshot(), { client: 'claude', key, reason }, id)
}
