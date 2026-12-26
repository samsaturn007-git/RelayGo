import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fingerprint, inspect, locations, replace } from './install.mjs'
import { latest, newer, stable, stage } from './release.mjs'
import { due, ensureDir, record, setEnabled, stateDir, status } from './update-state.mjs'

function acquire() {
  ensureDir()
  const lock = join(stateDir, 'checking')
  const info = lstatSync(lock, { throwIfNoEntry: false })
  if (info?.isDirectory() && Date.now() - info.mtimeMs > 120_000) rmdirSync(lock)
  try {
    mkdirSync(lock, { mode: 0o700 })
  } catch (error) {
    if (error.code === 'EEXIST') return
    throw error
  }
  return () => rmdirSync(lock)
}

const active = () => {
  const { enabled, paused } = status()
  return enabled && !paused
}

// Only managed, unmodified personal copies participate. A custom or missing
// client must never be created, repaired, or removed by this code.
export async function check({ force = false, key } = {}) {
  if (!active()) return 'disabled'
  if (!force && !due()) return 'recent'
  const unlock = acquire()
  if (!unlock) return 'busy'
  let temp
  try {
    if (!active() || (!force && !due())) return 'skipped'
    const plans = []
    let skipped = 0
    for (const base of new Set(Object.values(locations(false).bases))) {
      try {
        const plan = inspect(base)
        if (!plan.installed) continue
        const info = JSON.parse(readFileSync(join(plan.dest, 'version.json')))
        if (info.format === 1 && stable(info.version)) plans.push({ ...plan, version: info.version })
        else skipped++
      } catch {
        skipped++
      }
    }
    if (!plans.length) return 'no eligible personal skills'
    const signal = AbortSignal.timeout(12_000)
    const release = await latest(signal, key)
    const pending = plans.filter((plan) => newer(release.version, plan.version))
    let updated = 0
    if (pending.length) {
      temp = mkdtempSync(join(stateDir, 'release-'))
      await stage(release, temp, signal)
      const hash = fingerprint(temp)
      for (const plan of pending) {
        if (!active()) break
        const cutoff = plan.installed.match(/history-before \d{13}\n$/)?.[0] ?? ''
        try {
          replace(plan, hash + cutoff, temp)
          updated++
        } catch {
          skipped++
        }
      }
    }
    const outcome = !active() ? 'paused' : updated ? 'updated' : skipped ? 'skipped' : 'current'
    record({ outcome, version: release.version, updated, skipped })
    return outcome
  } catch {
    record({ outcome: 'failed' })
    return 'failed'
  } finally {
    try {
      if (temp) rmSync(temp, { recursive: true, force: true })
    } finally {
      unlock()
    }
  }
}

export async function command(args) {
  const [action = 'status'] = args
  if (args.length > 1 || !['status', 'on', 'off', 'check'].includes(action))
    throw Error('Use updates status, on, off or check.')
  if (action === 'on' || action === 'off') setEnabled(action === 'on')
  if (action === 'check') {
    const result = await check({ force: true })
    console.log('Update check · ' + result)
    if (result === 'failed') process.exitCode = 1
  }
  const { enabled, paused, last } = status()
  console.log(
    'RelayGo automatic updates · ' + (!enabled ? 'off' : paused ? 'paused by RELAYGO_NO_UPDATE' : 'on'),
  )
  if (last) {
    console.log(
      'Last check · ' +
        new Date(last.time).toISOString() +
        ' · ' +
        last.outcome +
        (last.version
          ? ' · npm ' + last.version + ' · ' + last.updated + ' updated · ' + last.skipped + ' skipped'
          : ''),
    )
    if (last.outcome === 'failed')
      console.log(
        'Check connectivity and try again later. Use the latest installer if verification keeps failing.',
      )
  } else console.log('No completed check yet.')
}

// Detached worker. Errors here must never prevent a client from opening.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await check().catch(() => {})
