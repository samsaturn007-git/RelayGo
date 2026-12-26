import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const events = {
  claude: [
    'SessionStart',
    'UserPromptSubmit',
    'PostToolUse',
    'PostToolUseFailure',
    'Stop',
    'StopFailure',
    'Interrupt',
    'SessionEnd',
  ],
  codex: [
    'SessionStart',
    'UserPromptSubmit',
    'PostToolUse',
    'PostModelRequest',
    'Stop',
    'Interrupt',
    'SessionEnd',
  ],
}
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function quote(path) {
  if (process.platform === 'win32') {
    if (/[%!"\r\n]/.test(path)) throw Error('Unsupported hook installation path.')
    return '"' + path + '"'
  }
  return "'" + path.replaceAll("'", "'\\''") + "'"
}

function readSettings(client, path) {
  const parent = lstatSync(dirname(path), { throwIfNoEntry: false })
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if ((parent && !parent.isDirectory()) || (stat && !stat.isFile()))
    throw Error('Refusing to edit a linked or special settings path at ' + path)
  const original = stat ? readFileSync(path, 'utf8') : undefined
  let config
  try {
    config = original === undefined ? {} : JSON.parse(original)
    if (!object(config) || ('hooks' in config && !object(config.hooks))) throw Error()
    for (const name of events[client]) {
      const groups = config.hooks?.[name]
      if (groups !== undefined && (!Array.isArray(groups) || groups.some((g) => !Array.isArray(g?.hooks))))
        throw Error()
    }
  } catch {
    throw Error('Expected valid JSON hook settings. Leaving ' + path + ' unchanged.')
  }
  return { config, original, stat }
}

// Compare with the same templates the installer uses, without applying any
// plan. Missing handlers or old paths should not be reported as fully enabled.
export function hookMode(client, dest, path) {
  try {
    const settings = readSettings(client, path)
    for (const mode of ['off', 'autosave', 'context', 'sync']) {
      const { changed } = plan(
        client,
        dest,
        path,
        mode !== 'off',
        ['context', 'sync'].includes(mode),
        mode === 'sync',
        { ...settings, config: structuredClone(settings.config) },
      )
      if (!changed) return mode
    }
  } catch {
    // Do not print settings or parser errors which may contain credentials.
  }
  return 'needs review'
}

// Preflight the complete settings change before installing either skill.
export function hookPlan(client, dest, path, enable, context, sync) {
  return plan(client, dest, path, enable, context, sync, readSettings(client, path)).apply
}

function plan(client, dest, path, enable, context, sync, settings) {
  const script = join(dest, 'scripts', 'hook.mjs')
  const args = ' ' + quote(script) + ' ' + client
  const command = quote(process.execPath) + args + (sync ? ' --sync' : context ? ' --context' : '')
  const { config, original, stat } = settings
  const hooks = (config.hooks ??= {})
  let changed = false
  for (const name of events[client]) {
    const groups = hooks[name] ?? []
    const ours = (handler) => {
      if (handler?.type !== 'command' || typeof handler.command !== 'string') return false
      if (handler.command === command) return true
      const base = handler.command.replace(/ --(?:context|sync)$/, '')
      if (!base.endsWith(args)) return false
      const executable = base.slice(0, -args.length)
      if (executable === quote(process.execPath)) return true
      return /^'\/[^']*\/node'$/.test(executable) || /^"[a-z]:\\[^"]*\\node\.exe"$/i.test(executable)
    }
    // Remove only RelayGo handlers when switching modes. Never widen another hook's matcher.
    const merged = groups.flatMap((group) => {
      if (!group.hooks.some(ours)) return [group]
      const keep = group.hooks.filter((handler) => !ours(handler))
      return keep.length ? [{ ...group, hooks: keep }] : []
    })
    if (enable && (context || name !== 'Interrupt')) {
      const matcher =
        name === 'SessionStart'
          ? 'startup'
          : name === 'PostToolUse' && context
            ? client === 'claude'
              ? 'Bash|TodoWrite|TaskCreate|TaskUpdate|Edit|Write|MultiEdit'
              : 'Bash|update_plan|apply_patch'
            : name.startsWith('PostToolUse')
              ? 'Bash'
              : undefined
      for (const match of matcher?.split('|') ?? [undefined]) {
        merged.push({
          ...(match ? { matcher: match } : {}),
          hooks: [{ type: 'command', command, timeout: ['Interrupt', 'SessionEnd'].includes(name) ? 3 : 10 }],
        })
      }
    }
    if (JSON.stringify(groups) !== JSON.stringify(merged)) {
      if (merged.length) hooks[name] = merged
      else delete hooks[name]
      changed = true
    }
  }
  const apply = (preview) => {
    if (changed && !preview) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      const temp = path + '.' + randomUUID() + '.tmp'
      try {
        writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: stat?.mode ?? 0o600 })
        const now = lstatSync(path, { throwIfNoEntry: false })
        if ((now && !now.isFile()) || (now && readFileSync(path, 'utf8')) !== original)
          throw Error('Settings changed during installation. Retry to merge with the latest file.')
        renameSync(temp, path)
      } finally {
        rmSync(temp, { force: true })
      }
    }
    if (changed || enable)
      console.log((preview ? 'Preview · ' : '') + (enable ? 'Autosave on' : 'Autosave off') + ' · ' + path)
    if (enable && !preview && client === 'codex')
      console.log('In Codex, open /hooks and review the RelayGo hooks before using autosave.')
  }
  return { changed, apply }
}
