// Shared by the launcher, hooks and installer. Read-only until a check or a
// settings change. Keep preferences separate from replaceable skill files.
import { spawn } from 'node:child_process'
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

export const stateDir = join(homedir(), '.relay-failover', 'updates')
const disabled = join(stateDir, 'disabled')
const result = join(stateDir, 'status.json')
const stat = (path) => lstatSync(path, { throwIfNoEntry: false })

export function ensureDir() {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  if (!stat(stateDir).isDirectory()) throw Error('Expected a regular RelayGo updates directory.')
}

export function setEnabled(enabled) {
  ensureDir()
  if (enabled) rmSync(disabled, { force: true })
  else if (!stat(disabled)) writeFileSync(disabled, '', { flag: 'wx', mode: 0o600 })
}

export function record(data) {
  const tmp = join(stateDir, randomUUID())
  try {
    writeFileSync(tmp, JSON.stringify({ ...data, time: Date.now() }) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(tmp, result)
  } finally {
    rmSync(tmp, { force: true })
  }
}

export function status() {
  const paused = process.env.RELAYGO_NO_UPDATE === '1'
  const enabled = !stat(disabled)
  let last = null
  try {
    const info = stat(result)
    if (info?.isFile() && info.size <= 4096) last = JSON.parse(readFileSync(result, 'utf8'))
  } catch {
    // An incomplete state file should not block recovery.
  }
  return { enabled, paused, last }
}

export function due() {
  const { enabled, paused, last } = status()
  const age = Date.now() - last?.time
  return enabled && !paused && !(age >= 0 && age < 6 * 60 * 60 * 1000)
}

// The foreground path never waits for the network, consults npm config or
// forwards client credentials, the working directory or the hook payload.
export function schedule() {
  if (!due()) return
  const source = resolve(import.meta.dirname, '..')
  if (!stat(join(source, '.relay-install'))?.isFile()) return
  const home = homedir()
  const custom = process.env.CLAUDE_CONFIG_DIR
  if (custom && !isAbsolute(custom)) return
  const bases = [custom || join(home, '.claude'), join(home, '.agents')]
  if (
    !bases.some((base) => {
      try {
        const dir = join(base, 'skills', 'relay')
        return stat(dir)?.isDirectory() && realpathSync(dir) === source
      } catch {
        return false
      }
    })
  )
    return
  const env = { HOME: home, USERPROFILE: home }
  if (custom) env.CLAUDE_CONFIG_DIR = custom
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  const child = spawn(process.execPath, [join(import.meta.dirname, 'updates.mjs')], {
    cwd: home,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env,
  })
  child.on('error', () => {}).unref()
}
