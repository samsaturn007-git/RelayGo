import { lstatSync, unlinkSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { conversation, threadId } from './threads.mjs'
import { compare, currentRef, gateway, sameRef, workspace } from './workspace.mjs'
import { file, history, idPattern, read, save } from './storage.mjs'
import { contextPages, renderContext } from './context.mjs'

const help = `RelayGo · local handoffs
  setup [--shell zsh|bash] [--no-auto-update] [--dry-run]  Both clients with history, sync and launch prompts
  install <claude|codex|both> [--history] [--sync] [--context | --autosave | --no-autosave] [--project] [--shell zsh|bash] [--dry-run]
  uninstall <claude|codex|both> [--project] [--dry-run]
  updates [status|on|off|check]   Manage background updates for personal skills
  doctor [--project]     Check skill copies, hooks, history and launchers without changing settings
  status                 Inspect worktree and latest gateway outcome
  save --stdin           Read JSON with goal, done, checks and next
  save --goal "..." [--done "..."] [--checks "..."] [--next "..."]
  list                   List saved handoffs and conversation IDs in this checkout
  chat [id]              Read a shared conversation in chronological order
  chat --list            List each conversation once on this branch
  history                Find local Claude Code and Codex conversations in this checkout
  preview <id>           Inspect filtered history without saving it
  import <id>            Create a handoff from a local conversation
  resume [id]            Compare a handoff with the current worktree
  resume <id> --page N   Read a page of earlier conversation
  forget <id>            Delete one handoff
Install defaults to your user account. Use --dry-run to preview it.
--autosave keeps short interruption notes. --context adds filtered conversation memory.
--history and --sync each include --context. History offers older chats. Sync shares
updates on your next message in a linked chat. --shell asks before launch and reopens native chats.
Add --json for structured output from doctor and handoff commands.`

async function fromStdin() {
  if (process.stdin.isTTY) throw Error('Pipe a JSON object into save --stdin.')
  let text = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) {
    text += chunk
    if (Buffer.byteLength(text) > 16384) throw Error('Handoff JSON exceeds 16 KiB.')
  }
  try {
    return JSON.parse(text)
  } catch {
    throw Error('Expected JSON with a goal and optional done, checks and next strings.')
  }
}

async function run() {
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('Use Node.js 24 or newer.')
  const [action, ...argsForSetup] = process.argv.slice(2)
  if (['setup', 'install', 'uninstall', 'doctor', 'updates'].includes(action)) {
    if (argsForSetup.some((arg) => ['-h', '--help'].includes(arg))) return console.log(help)
    if (action === 'updates') return (await import('./updates.mjs')).command(argsForSetup)
    const { manage, doctor, setup } = await import('./install.mjs')
    if (action === 'setup') return setup(argsForSetup)
    if (action === 'doctor') return doctor(argsForSetup)
    return manage(action, argsForSetup)
  }
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      stdin: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      goal: { type: 'string' },
      done: { type: 'string' },
      checks: { type: 'string' },
      next: { type: 'string' },
      page: { type: 'string' },
      list: { type: 'boolean' },
    },
  })
  const [command, id] = positionals
  if (!command || values.help) return console.log(help)
  if (
    !['status', 'save', 'list', 'chat', 'resume', 'forget', 'history', 'preview', 'import'].includes(command)
  )
    throw Error(help)
  if (
    positionals.length > 2 ||
    (id !== undefined &&
      (!['chat', 'resume', 'forget', 'preview', 'import'].includes(command) || !idPattern.test(id))) ||
    (['forget', 'preview', 'import'].includes(command) && !id)
  ) {
    throw Error('Choose a 12-character ID from history or list for the requested command.')
  }
  const { json, stdin, page, list, help: _, ...args } = values
  if (list && (command !== 'chat' || id)) throw Error('Use chat --list to see conversations.')
  if (page !== undefined && (!['resume', 'preview'].includes(command) || !id || !/^[1-9]\d{0,4}$/.test(page)))
    throw Error('Use resume ID --page N or preview ID --page N with a positive page number.')
  if (command !== 'save' && (stdin || Object.keys(args).length)) throw Error('Note fields are for save only.')
  if (stdin && Object.keys(args).length) throw Error('Choose either --stdin or note flags.')
  const output = (data, text) => console.log(json ? JSON.stringify(data, null, 2) : text)
  if (page !== undefined) {
    const record = command === 'preview' ? (await import('./history.mjs')).selectConversation(id) : read(id)
    const context = record.auto?.context
    if (!context) throw Error('This checkpoint has no recorded conversation.')
    const pages = contextPages(context)
    const text = pages[Number(page) - 1]
    if (text === undefined) throw Error('The conversation has ' + pages.length + ' pages.')
    return output(
      { id, page: Number(page), pages: pages.length, text },
      'Historical context · ' + id + ' · page ' + page + ' of ' + pages.length + '\n' + text,
    )
  }
  if (['history', 'preview', 'import'].includes(command)) {
    const { conversations, selectConversation } = await import('./history.mjs')
    if (command === 'history') {
      const items = conversations()
      const rows = items.map((item) =>
        [
          item.id,
          item.time,
          item.client,
          item.branch ?? 'branch unknown',
          !item.compatible ? 'switch branch' : '',
          item.archived ? 'archived' : '',
          item.goal,
        ]
          .filter(Boolean)
          .join(' · '),
      )
      return output(
        items,
        rows.length
          ? rows.join('\n') + '\nUse preview ID to review a conversation or import ID to save a handoff.'
          : 'No supported local conversations found in this checkout.',
      )
    }
    const item = selectConversation(id, command === 'import')
    if (command === 'preview')
      return output(item, ['Preview · ' + id, ...renderContext(item, 'preview')].join('\n'))
    return output(
      { id, client: item.auto.client, turns: item.auto.context.turns.length },
      'Imported local handoff ' +
        id +
        '.\nClaude Code   /relay resume ' +
        id +
        '\nCodex         $relay resume ' +
        id,
    )
  }
  if (command === 'forget') {
    if (!lstatSync(file(id), { throwIfNoEntry: false })?.isFile())
      throw Error('No handoff with that ID in this checkout.')
    unlinkSync(file(id))
    return output({ forgotten: id }, 'Removed handoff ' + id + '.')
  }
  if (command === 'save') {
    const git = workspace()
    const saved = save(stdin ? await fromStdin() : args, git)
    return output(
      { id: saved.id, time: saved.time, git: !!git },
      [
        'Saved local handoff ' + saved.id + (git ? '' : ' (directory only, Git unavailable)'),
        'Claude Code   /relay resume ' + saved.id,
        'Codex         $relay resume ' + saved.id,
      ].join('\n'),
    )
  }
  if (command === 'chat') {
    const ref = currentRef()
    const items = history().filter((item) => item.auto?.context && sameRef(item.git, ref))
    const chats = new Map()
    for (const item of items) {
      const thread = threadId(item)
      if (!chats.has(thread)) chats.set(thread, item)
    }
    if (list) {
      const rows = Array.from(chats, ([id, item]) => ({
        id,
        time: item.time,
        checkpoint: item.id,
        goal: item.auto.context.turns[0]?.user?.split('\n')[0].slice(0, 120) || item.notes.goal,
      }))
      return output(
        rows,
        rows.map((row) => [row.id, row.time, row.goal].join(' · ')).join('\n') ||
          'No conversations on this branch.',
      )
    }
    const selected = id ? items.find((item) => item.id === id || threadId(item) === id) : items[0]
    if (!selected)
      throw Error('No matching conversation on this branch. Use chat --list to see available chats.')
    const chat = conversation(chats.get(threadId(selected)))
    const labels = { user: 'You', claude: 'Claude Code', codex: 'Codex', relay: 'RelayGo' }
    const lines = ['RelayGo · conversation ' + chat.id + ' · checkpoint ' + chat.checkpoint]
    if (chat.partial) lines.push('Some imported records could not be read.')
    if (chat.dropped) lines.push(chat.dropped + ' middle turns omitted by the storage limit.')
    for (const { role, text } of chat.messages) lines.push(labels[role] + '\n' + text)
    return output(chat, lines.join('\n\n'))
  }
  if (command === 'list') {
    const items = history().map(({ id, time, notes, git, auto }) => ({
      thread: auto?.context ? threadId({ id, auto }) : undefined,
      id,
      time,
      branch: git?.branch ?? null,
      goal: notes.goal,
      source: auto && auto.client + ' · ' + auto.reason,
    }))
    return output(
      items,
      items
        .map((r) =>
          [r.id, r.time, r.branch, r.source, r.thread && 'chat ' + r.thread, r.goal]
            .filter(Boolean)
            .join(' · '),
        )
        .join('\n') || 'No handoffs in this checkout.',
    )
  }
  const git = workspace()
  const latest = await gateway()
  const lines = []
  let saved = null
  if (command === 'resume') {
    saved = id ? read(id) : (history().find((item) => sameRef(item.git, git)) ?? null)
    if (!saved)
      lines.push(
        'No handoff for this branch. Use list to check other branches or recover from the current files.',
      )
    else {
      lines.push('Handoff ' + saved.id + ' · ' + saved.time + ' · ' + ref(saved.git))
      if (saved.auto) {
        lines.push('Autosave · ' + saved.auto.client + ' · ' + saved.auto.reason)
        if (saved.auto.reason === 'unfinished')
          lines.push('No final outcome recorded. Check whether the original session is still working.')
      }
      if (saved.auto?.context) {
        lines.push('Task  ' + saved.notes.goal, ...renderContext(saved))
      } else {
        for (const [key, value] of Object.entries(saved.notes))
          lines.push(key[0].toUpperCase() + key.slice(1) + '  ' + value)
      }
    }
  }
  const drift = saved && compare(saved.git, git)
  if (drift) {
    if (drift.branchChanged || drift.headChanged)
      lines.push('Warning · branch or HEAD changed. Recheck the scope before editing.')
    if (drift.added.length) lines.push('New in Git status  ' + drift.added.join(', '))
    if (drift.changed.length) lines.push('Changed again  ' + drift.changed.join(', '))
    if (drift.noLongerListed.length) lines.push('No longer listed  ' + drift.noLongerListed.join(', '))
    if (drift.partial) lines.push('Partial path comparison. Check Git for other changes.')
  }
  lines.push('Current  ' + ref(git))
  if (git) {
    for (const p of git.paths) lines.push('  ' + p.status + ' ' + p.path)
    if (git.skipped) lines.push('  ' + git.skipped + ' sensitive or excess paths omitted')
    if (git.installed) lines.push('  ' + git.installed + ' untracked RelayGo installation files omitted')
    if (!git.paths.length && !git.skipped && !git.installed) lines.push('  Clean worktree')
  }
  if (latest)
    lines.push(
      latest.error ??
        ['Last gateway turn', latest.time, latest.model, latest.reason, latest.outcome, latest.target]
          .filter(Boolean)
          .join(' · '),
    )
  output({ saved, git, drift, gateway: latest }, lines.join('\n'))
}

function ref(git) {
  if (!git) return 'Directory only · Git unavailable'
  return (git.branch ?? 'Detached') + ' · ' + (git.head?.slice(0, 12) ?? 'no commit yet')
}

try {
  await run()
} catch (error) {
  console.error('RelayGo · ' + error.message)
  process.exitCode = 1
}
