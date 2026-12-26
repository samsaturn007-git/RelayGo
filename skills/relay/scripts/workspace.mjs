import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'

const home = join(homedir(), '.relay-failover')
const key = (dir) => createHash('sha256').update(dir).digest('hex')
const cwd = realpathSync(process.cwd())

function git(dir, ...args) {
  const result = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 8000,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (result.error && result.error.code !== 'ENOENT')
    throw Error('Git inspection failed or exceeded its limit.')
  return result.status === 0 ? result.stdout.replace(/\r?\n$/, '') : null
}

const top = git(cwd, 'rev-parse', '--show-toplevel')
export const root = top ? realpathSync(top) : cwd
export const directory = join(home, 'handoffs', key(root))

// Match the recorded directory, never the lossy project name used in a filename.
export function belongsHere(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) return false
  try {
    const location = realpathSync(path)
    if (location === root) return true
    const child = relative(root, location)
    if (!top || isAbsolute(child) || child.split(sep)[0] === '..' || !lstatSync(location).isDirectory())
      return false
    let dir = root
    for (const part of child.split(sep)) {
      dir = join(dir, part)
      if (part === '.git' || lstatSync(join(dir, '.git'), { throwIfNoEntry: false })) return false
    }
    return true
  } catch {
    return false
  }
}

// Keep path metadata only. Do not collect a diff, read the transcript or follow symlinks.
export const privatePath =
  /(^|\/)(\.env($|\.)|\.ssh\/|\.aws\/|\.npmrc$|\.netrc$|id_(rsa|ed25519)|credentials?\b|secrets?\b)|\.(p12|pfx|pem|key)$/i
const skillPath = /^(.*?\.(?:agents|claude)\/skills\/relay)\//

export function currentRef() {
  if (!top) return null
  const branch = git(root, 'symbolic-ref', '--quiet', '--short', 'HEAD')
  const head = git(root, 'rev-parse', '--verify', 'HEAD')
  return { branch, head }
}

export function sameRef(saved, current) {
  if (!saved || !current) return saved === current
  return saved.branch === current.branch && (current.branch !== null || saved.head === current.head)
}

export function workspace() {
  const ref = currentRef()
  if (!ref) return null
  const status = git(root, 'status', '--porcelain=v1', '--no-renames', '--untracked-files=all', '-z')
  if (status === null) throw Error('Unable to inspect this Git worktree.')
  const paths = []
  let skipped = 0
  let installed = 0
  for (const row of status.split('\0')) {
    if (!row) continue
    const path = row.slice(3)
    // Project installation should not fill the handoff with our own new files.
    const skill = row.startsWith('??') && path.match(skillPath)
    if (skill && existsSync(join(root, skill[1], '.relay-install'))) {
      installed++
      continue
    }
    if (
      paths.length === 60 ||
      privatePath.test(path) ||
      /[\x00-\x1f\x7f]/.test(path) ||
      Buffer.byteLength(JSON.stringify(path)) > 1024
    ) {
      skipped++
      continue
    }
    const info = lstatSync(join(root, path), { throwIfNoEntry: false })
    paths.push({ path, status: row.slice(0, 2), size: info?.size, mtime: info?.mtimeMs })
  }
  return { ...ref, paths, skipped, installed }
}

export function compare(before, after) {
  if (!before || !after) return null
  const previous = new Map(before.paths.map((p) => [p.path, p]))
  const added = [],
    changed = []
  for (const entry of after.paths) {
    const old = previous.get(entry.path)
    if (!old) added.push(entry.path)
    else if (old.status !== entry.status || old.mtime !== entry.mtime || old.size !== entry.size)
      changed.push(entry.path)
    previous.delete(entry.path)
  }
  return {
    branchChanged: before.branch !== after.branch,
    headChanged: before.head !== after.head,
    added,
    changed,
    noLongerListed: [...previous.keys()],
    partial: Boolean(before.skipped || after.skipped),
  }
}

// The original gateway uses its exact launch directory, which may be below the Git root.
export async function gateway() {
  for (const dir of new Set([cwd, root])) {
    const file = join(home, key(dir) + '.sqlite')
    if (!existsSync(file)) continue
    let db
    try {
      const { DatabaseSync } = await import('node:sqlite')
      db = new DatabaseSync(file, { readOnly: true })
      const turn = db
        .prepare(
          'SELECT time, model, reason, outcome, target FROM turns ORDER BY time DESC, rowid DESC LIMIT 1',
        )
        .get()
      if (!turn) continue
      return { ...turn, time: new Date(Number(turn.time)).toISOString() }
    } catch {
      return { error: 'Gateway history unavailable' }
    } finally {
      db?.close()
    }
  }
  return null
}
