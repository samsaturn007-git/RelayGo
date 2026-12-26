import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { advanceThread, hash, linkedSession, nativeId, profile } from './threads.mjs'
import { progress } from './context.mjs'
import { decode } from './transcripts.mjs'
import { file, idPattern, read, save } from './storage.mjs'
import { currentRef, directory, sameRef, workspace } from './workspace.mjs'

const stat = (path) => lstatSync(path, { throwIfNoEntry: false })
const revision = (info) => [info.dev, info.ino, info.size, info.ctimeMs, info.mtimeMs]
const limit = 2 * 1024 * 1024

export function historyCutoff() {
  try {
    const receipt = readFileSync(new URL('../.relay-install', import.meta.url), 'utf8')
    return Number(receipt.match(/\nhistory-before (\d{13})\n$/)?.[1]) || 0
  } catch {
    return 0
  }
}

function* entries(folder, depth, client, archived = false, match) {
  let names
  try {
    if (!stat(folder)?.isDirectory()) return
    names = readdirSync(folder, { withFileTypes: true })
  } catch {
    return
  }
  for (const name of names) {
    const path = join(folder, name.name)
    if (name.isDirectory() && depth > 0) {
      yield* entries(path, depth - 1, client, archived, match)
    } else if (name.isFile() && name.name.endsWith('.jsonl') && !name.name.startsWith('agent-')) {
      if (match && !match(name.name)) continue
      try {
        const info = stat(path)
        if (!info?.isFile() || info.nlink !== 1 || !info.size) continue
        const key = hash('local transcript', directory, client, path, revision(info))
        yield { client, path, info, key, id: key.slice(0, 12), archived }
      } catch {
        /* Concurrent rotation or unreadable file. */
      }
    }
  }
}

function* files(archived, deadline = Infinity) {
  const claude = profile('claude')
  const codex = profile('codex')
  for (const [base, folder, client, depth] of [
    [claude, 'projects', 'claude', 1],
    [codex, 'sessions', 'codex', 3],
    [codex, 'archived_sessions', 'codex', 3],
  ]) {
    if (!archived && folder === 'archived_sessions') continue
    try {
      if (!stat(base)?.isDirectory()) continue
      for (const entry of entries(join(base, folder), depth, client, folder === 'archived_sessions')) {
        if (Date.now() > deadline) return
        yield entry
      }
    } catch {
      /* An inaccessible client profile must not hide the other one. */
    }
  }
}

// Read whole UTF-8 records in bounded chunks. A large tool output or a partial
// last write should not hide earlier messages. Stop at the first unrelated cwd.
function* records(fd, size, deadline) {
  const buffer = Buffer.allocUnsafe(65536)
  let chunks = [],
    length = 0
  function parse(data) {
    try {
      return JSON.parse(data.toString('utf8'))
    } catch {
      return null
    }
  }
  for (let pos = 0; pos < size;) {
    if (Date.now() > deadline) throw Error('Discovery timed out.')
    const n = readSync(fd, buffer, 0, Math.min(buffer.length, size - pos), pos)
    if (!n) throw Error('Transcript changed.')
    pos += n
    let start = 0
    while (start < n) {
      const next = buffer.subarray(0, n).indexOf(10, start)
      const part = buffer.subarray(start, next < 0 ? n : next)
      length += part.length
      if (next < 0) {
        if (length <= limit) chunks.push(Buffer.from(part))
        break
      }
      if (length > limit) yield null
      else if (length) yield parse(chunks.length ? Buffer.concat([...chunks, part], length) : part)
      chunks = []
      length = 0
      start = next + 1
    }
  }
  if (length) yield length > limit ? null : parse(Buffer.concat(chunks, length))
}

function load(entry, deadline = Infinity) {
  const { path, info, client } = entry
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const unchanged = () => {
      const current = fstatSync(fd)
      return (
        current.isFile() && current.nlink === 1 && revision(current).every((v, i) => v === revision(info)[i])
      )
    }
    if (!unchanged()) return
    const context = decode(client, records(fd, info.size, deadline), info.mtime.toISOString())
    if (context && unchanged()) return context
  } finally {
    closeSync(fd)
  }
}

function compatible(origin, ref) {
  if (!origin.branch) return true
  if (!ref) return false
  if (['HEAD', '(detached)'].includes(origin.branch))
    return Boolean(origin.head && !ref.branch && ref.head === origin.head)
  return origin.branch.replace(/^refs\/heads\//, '') === ref.branch
}

function summary(entry, context, ref) {
  const { time, branch } = context.origin
  const goal = context.turns[0].user.replace(/[\p{C}\s]+/gu, ' ').slice(0, 220)
  return {
    id: entry.id,
    client: entry.client,
    time,
    branch,
    goal,
    turns: context.turns.length,
    archived: entry.archived,
    compatible: compatible(context.origin, ref),
  }
}

export function conversations({ before = Infinity, automatic = false } = {}) {
  const ref = currentRef()
  const deadline = automatic ? Date.now() + 1200 : Infinity
  const items = []
  const candidates = Array.from(files(!automatic, deadline))
    .filter((entry) => entry.info.mtimeMs <= before)
    .sort((a, b) => b.info.mtimeMs - a.info.mtimeMs)
  for (const entry of candidates) {
    if (Date.now() > deadline) break
    try {
      const context = load(entry, deadline)?.context
      if (!context) continue
      const item = summary(entry, context, ref)
      if (automatic && (!item.compatible || stat(file(item.id)))) continue
      items.push(item)
      if (automatic && items.length === 6) break
    } catch {
      /* Skip one unsupported session without exposing its contents. */
    }
  }
  return items.sort((a, b) => b.time.localeCompare(a.time))
}

export function selectConversation(id, persist = false, before = Infinity) {
  if (!idPattern.test(id)) throw Error('Use a conversation ID from history.')
  const entry = files(before === Infinity).find((e) => e.id === id && e.info.mtimeMs <= before)
  let result
  try {
    if (entry) result = load(entry)
  } catch {
    /* Report a generic error below. */
  }
  const { context, session } = result ?? {}
  if (!context)
    throw Error('Conversation unavailable or changed. Check history again in the original project.')
  const git = workspace()
  const item = summary(entry, context, git)
  if (!item.compatible) throw Error('Switch to the original branch before opening this conversation.')
  const plan = progress(context)
  const notes = {
    goal: item.goal,
    done: plan.done,
    next: plan.next ?? 'Review the latest request, agent replies and current files before continuing.',
  }
  const auto = { client: item.client, reason: 'imported', key: entry.key, context }
  if (!persist) return { id, time: item.time, git, notes, auto }
  if (stat(file(id))) {
    const existing = read(id)
    if (
      existing.auto?.reason !== 'imported' ||
      existing.auto.key !== entry.key ||
      !sameRef(existing.git, git)
    )
      throw Error('This conversation ID is already in use on another checkpoint or branch.')
    return existing
  }
  const original = !entry.archived && session && nativeId(item.client, basename(entry.path)) === session
  auto.thread = advanceThread(null, id, git, context, item.client, original ? session : undefined)
  return save(notes, git, auto, id)
}

// Inspect only names and file metadata for this client. Never read message
// bodies, search archives, or guess based on the newest file in a project.
export function resumeSession(client, id) {
  if (!['claude', 'codex'].includes(client) || !idPattern.test(id)) return
  const item = read(id)
  if (!sameRef(item.git, currentRef())) throw Error('Branch changed.')
  const link = linkedSession(item, client)
  if (!link) return
  const base = profile(client)
  const claude = client === 'claude'
  const match = (name) => {
    const uuid = nativeId(client, name)
    return uuid && hash(client, uuid) === link.session
  }
  if (stat(base)?.isDirectory()) {
    const folder = join(base, claude ? 'projects' : 'sessions')
    for (const entry of entries(folder, claude ? 1 : 3, client, false, match))
      return nativeId(client, basename(entry.path))
  }
  console.error('RelayGo could not find the linked chat. Continuing the saved conversation in a new chat.')
}
