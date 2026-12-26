// Decode only public conversation text and structured plans. Different versions
// of Codex can log a single message as both a response item and a UI event.
import { clean, observe, trimContext } from './context.mjs'
import { belongsHere } from './workspace.mjs'
import { check } from './autosave.mjs'

function visible(value, user) {
  const parts = Array.isArray(value)
    ? value
        .filter((p) => ['text', 'Text', user ? 'input_text' : 'output_text'].includes(p?.type))
        .map((p) => p.text)
    : [value]
  const text = parts
    .filter((s) => typeof s === 'string')
    .map((s) => {
      if (user && /^# Context from my IDE:/i.test(s)) s = s.split(/## My request for Codex:\s*/i)[1] ?? ''
      return s.replace(/<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/gi, '').trim()
    })
    .filter(
      (s) =>
        !/^<(?:environment_context|permissions instructions|instructions|user_instructions|developer_instructions|command-|local-command-|system|turn_aborted|skill\b|app-context|skills_instructions|subagent_notification|collaboration_mode|ide_opened_file|ide_selection|task-notification|user_shell_command)|^# AGENTS\.md instructions|^This session is being continued from a previous conversation|^\[Request interrupted by user|^(?:\/relay|\$relay)\b/i.test(
          s,
        ),
    )
  return clean(text.join('\n'))
}

function date(value) {
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return new Date(value).toISOString()
}

export function decode(client, records, fallback) {
  const context = { turns: [], plan: [] }
  let session,
    cwd,
    branch,
    head,
    time,
    partial = false
  const seen = new Set()
  const checkDirectory = (path) => {
    if (path === cwd && cwd) return true
    if (!belongsHere(path)) return false
    cwd = path
    return true
  }
  const say = (user, text, stamp) => {
    if (!text) return
    if (user) {
      context.turns.push({ client, time: stamp ?? fallback, user: text, outcome: 'historical' })
      if (context.turns.length % 16 === 0) trimContext(context)
    } else {
      const turn = context.turns.at(-1)
      if (!turn) return
      turn.reply = turn.reply ? clean(turn.reply + '\n\n' + text) : text
    }
    time = stamp ?? time
  }
  const plan = (name, input, result) => {
    if (!context.turns.length || !input) return
    observe(context, {
      hook_event_name: 'PostToolUse',
      tool_name: name,
      tool_input: input,
      tool_response: result,
    })
  }
  // Prefer explicit UI events for each role within a turn. They omit implicit
  // user-role inputs such as client setup and repository instructions.
  let frame = []
  function flush() {
    const explicitUser = frame.some((m) => m.user && m.ui)
    const explicitReply = frame.some((m) => !m.user && m.ui)
    const delivered = new Set()
    for (const msg of frame) {
      if (msg.ui !== (msg.user ? explicitUser : explicitReply)) continue
      const key = msg.user + ' ' + msg.text
      if (delivered.has(key)) continue
      delivered.add(key)
      say(msg.user, msg.text, msg.stamp)
    }
    frame = []
  }
  const collect = (user, content, stamp, ui) => {
    const text = visible(content, user)
    if (!text) return
    if (user && frame.some((m) => m.user && m.ui === ui) && frame.some((m) => !m.user)) flush()
    frame.push({ user, text, stamp, ui })
    if (frame.length >= 64) flush()
  }
  // Pair calls with outcomes by ID. Keep a short allowlist in memory until
  // the result arrives. The raw command, patch and output never enter a note.
  const pending = new Map()
  function call(id, name, input) {
    if (name === 'update_plan' || name === 'TodoWrite' || name === 'TaskUpdate') return plan(name, input)
    if (!id || !input || !context.turns.length) return
    let fields
    if (name === 'TaskCreate') fields = { subject: input.subject }
    else if (['Edit', 'MultiEdit', 'Write'].includes(name)) fields = { file_path: input.file_path }
    else if (['Bash', 'exec_command', 'shell', 'shell_command'].includes(name)) {
      fields = { command: String(input.command ?? input.cmd ?? '').slice(0, 256) }
    } else return
    if (pending.size >= 100) pending.delete(pending.keys().next().value)
    pending.set(id, { name, fields, turn: context.turns.at(-1) })
  }
  function result(id, output, failed = false) {
    const prior = pending.get(id)
    if (!prior) return
    pending.delete(id)
    const { turn, name, fields } = prior
    const outcome = check({
      tool_name: name,
      tool_input: fields,
      tool_response: output,
      hook_event_name: failed ? 'PostToolUseFailure' : 'PostToolUse',
    })
    if (outcome) turn.checks = [...(turn.checks?.split(', ') ?? []), outcome].slice(-12).join(', ')
    else if (!failed && turn === context.turns.at(-1)) plan(name, fields, output)
  }
  for (const row of records) {
    if (!row) {
      partial = true
      continue
    }
    const stamp = date(row.timestamp)
    if (client === 'claude') {
      if (
        !['user', 'assistant'].includes(row.type) ||
        row.isSidechain ||
        row.isMeta ||
        row.isCompactSummary ||
        row.isApiErrorMessage ||
        row.agentId ||
        !row.message ||
        (row.message.role && row.message.role !== row.type)
      )
        continue
      if (row.cwd !== undefined && !checkDirectory(row.cwd)) return
      if (!cwd) continue
      if (session && row.sessionId && row.sessionId !== session) return
      session ??= row.sessionId
      if (row.gitBranch) branch = row.gitBranch
      if (row.uuid && seen.has(row.uuid)) continue
      if (row.uuid) seen.add(row.uuid)
      const user = row.type === 'user'
      const content = row.message.content
      say(user, visible(content, user), stamp)
      if (Array.isArray(content))
        for (const part of content) {
          if (!user && part?.type === 'tool_use') call(part.id, part.name, part.input)
          if (user && part?.type === 'tool_result') result(part.tool_use_id, row.toolUseResult, part.is_error)
        }
      continue
    }
    const p = row.payload
    if (!p || typeof p !== 'object') continue
    if (row.type === 'session_meta') {
      if (
        !checkDirectory(p.cwd) ||
        (session && p.id && session !== p.id) ||
        p.source?.subagent ||
        p.source === 'subagent' ||
        p.parent_thread_id ||
        p.agent_role
      )
        return
      session ??= p.id
      branch = p.git?.branch ?? branch
      head = p.git?.commit_hash ?? p.git?.commitHash ?? head
      continue
    }
    if (row.type === 'turn_context') {
      if (p.cwd !== undefined && !checkDirectory(p.cwd)) return
      continue
    }
    if (!cwd) continue
    const phase = p.phase ?? p.item?.phase
    if (phase && !['commentary', 'final_answer', 'final'].includes(phase)) continue
    if (row.type === 'event_msg') {
      if (['task_started', 'task_complete', 'turn_started', 'turn_complete'].includes(p.type)) {
        flush()
        if (p.type === 'task_complete' && p.last_agent_message && !context.turns.at(-1)?.reply)
          say(false, visible(p.last_agent_message, false), stamp)
      } else if (p.type === 'user_message' || p.type === 'agent_message')
        collect(p.type === 'user_message', p.message, stamp, true)
      else if (
        p.type === 'item_completed' &&
        ['UserMessage', 'AgentMessage', 'user_message', 'agent_message'].includes(p.item?.type)
      )
        collect(/^user/i.test(p.item.type), p.item.content, stamp, true)
      else if (p.type === 'plan_update' && Array.isArray(p.plan)) {
        flush()
        plan('update_plan', p)
      }
    } else if (row.type === 'response_item') {
      if (p.type === 'message' && ['user', 'assistant'].includes(p.role))
        collect(p.role === 'user', p.content, stamp, false)
      if (
        p.type === 'function_call' &&
        ['update_plan', 'exec_command', 'shell', 'shell_command'].includes(p.name)
      ) {
        flush()
        try {
          call(p.call_id, p.name, typeof p.arguments === 'string' ? JSON.parse(p.arguments) : p.arguments)
        } catch {
          partial = true
        }
      }
      if (p.type === 'function_call_output') result(p.call_id, p.output)
    }
  }
  flush()
  if (!cwd || !context.turns.length) return
  if (branch && (typeof branch !== 'string' || clean(branch, 255) !== branch || /[\p{C}\s]/u.test(branch)))
    return
  if (typeof head !== 'string' || !/^[0-9a-f]{40,64}$/i.test(head)) head = undefined
  context.origin = { client, time: time ?? fallback, branch: branch || null, head, partial }
  trimContext(context)
  return { context, session }
}
