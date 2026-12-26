import { randomBytes } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { directory } from './workspace.mjs'

export const idPattern = /^[0-9a-f]{12}$/
const fields = ['goal', 'done', 'checks', 'next']
export const credential =
  /#key=|\brelay-[a-f0-9]{32,}|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w-]{12,}|-----BEGIN [\w ]*PRIVATE KEY|\b(?:api[_-]?key|[\w-]+_api_key|password|token|secret)\s*[:=]|\bbearer\s+\S+/i
export function notes(input) {
  if (!input || typeof input !== 'object' || Object.keys(input).some((key) => !fields.includes(key))) {
    throw Error('Use only goal, done, checks and next as fields.')
  }
  const result = {}
  for (const key of fields) {
    const value = input[key] ?? ''
    if (typeof value !== 'string' || value.length > 1500 || /[\x00-\x08\x0b-\x1f\x7f]/.test(value))
      throw Error('Use plain text up to 1,500 characters for ' + key + '.')
    if (credential.test(value)) throw Error('Remove possible credentials from ' + key + ' before saving.')
    if (value.trim()) result[key] = value.trim()
  }
  if (!result.goal) throw Error('Supply a short task goal with --goal or --stdin.')
  return result
}

export const file = (id) => join(directory, id + '.json')
export function read(id) {
  const info = lstatSync(file(id), { throwIfNoEntry: false })
  if (!info) throw Error('No handoff with that ID in this checkout.')
  try {
    if (!info.isFile() || info.size > 1024 * 1024) throw Error()
    const data = JSON.parse(readFileSync(file(id), 'utf8'))
    if (data.version !== 1 || data.id !== id || !Number.isFinite(Date.parse(data.time))) throw Error()
    data.notes = notes(data.notes)
    return data
  } catch {
    throw Error('Cannot read handoff ' + id + '. Inspect the local copy in ' + directory + '.')
  }
}

export function history() {
  if (!lstatSync(directory, { throwIfNoEntry: false })) return []
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json') && idPattern.test(name.slice(0, -5)))
    .flatMap((name) => {
      try {
        const item = read(name.slice(0, -5))
        if (
          (item.auto?.reason === 'unfinished' && Date.now() - Date.parse(item.time) > 86400000) ||
          (item.auto?.reason === 'conversation' && Date.now() - Date.parse(item.time) > 7 * 86400000)
        ) {
          unlinkSync(file(item.id))
          return []
        }
        return [item]
      } catch (error) {
        console.error(error.message)
        return []
      }
    })
    .sort((a, b) => b.time.localeCompare(a.time))
}

export function save(summary, git, auto, id = randomBytes(6).toString('hex')) {
  const data = { version: 1, id, time: new Date().toISOString(), notes: notes(summary), git, auto }
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const path = file(id)
  const temp = path + '.' + randomBytes(6).toString('hex') + '.tmp'
  writeFileSync(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
  try {
    if (lstatSync(path, { throwIfNoEntry: false })) {
      if (!auto?.key || read(id).auto?.key !== auto.key) throw Error('Handoff ID already exists.')
    }
    renameSync(temp, path)
  } catch (error) {
    unlinkSync(temp)
    throw error
  }
  return data
}
