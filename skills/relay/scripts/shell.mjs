import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'"
const checksum = (text) => createHash('sha256').update(text).digest('hex')

// A shell function lets the real client own the terminal and receive signals.
// Never interpret hook output as shell input or include a task excerpt in argv.
function block(client, base) {
  const script = quote(join(base, 'skills', 'relay', 'scripts', 'prompt.mjs'))
  const node = quote(process.execPath)
  const resume = client === 'claude' ? 'claude --resume' : 'codex resume'
  const command = client === 'claude' ? '/relay resume ' : '$relay resume '
  return [
    'if ! alias ' + client + ' >/dev/null 2>&1 && ! typeset -f ' + client + ' >/dev/null 2>&1; then',
    '  function ' + client + ' {',
    '    if [ "$#" -eq 0 ] && [ -t 0 ] && [ -t 1 ] && [ -t 2 ] && [ -x ' +
      node +
      ' ] && [ -r ' +
      script +
      ' ]; then',
    '      local relay_task_id relay_session',
    '      relay_task_id=$(' + node + ' ' + script + ' ' + client + ' --linked) || return $?',
    '      if [[ "$relay_task_id" =~ ^[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]; then',
    '        relay_session=${relay_task_id#*/}',
    '        relay_task_id=${relay_task_id%%/*}',
    '        command ' + resume + ' "$relay_session" ' + quote(command) + '"$relay_task_id"',
    '        return $?',
    '      fi',
    '      if [[ "$relay_task_id" =~ ^[0-9a-f]{12}$ ]]; then',
    '        command ' + client + " '" + command + '\'"$relay_task_id"',
    '        return $?',
    '      fi',
    '    fi',
    '    command ' + client + ' "$@"',
    '  }',
    'fi',
    '',
  ].join('\n')
}

function profile(shell) {
  if (!['zsh', 'bash'].includes(shell)) throw Error('Choose --shell zsh or --shell bash.')
  return join((shell === 'zsh' && process.env.ZDOTDIR) || homedir(), '.' + shell + 'rc')
}

export function shellMode(shell, client, base) {
  try {
    const path = profile(shell)
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info) return 'off'
    if (!info.isFile()) return 'needs review'
    const text = readFileSync(path, 'utf8')
    const start = '# >>> Relay ' + client + ' '
    if (!text.includes(start)) return 'off'
    const content = block(client, base)
    const expected = start + checksum(content) + '\n' + content + '# <<< Relay ' + client + '\n'
    if (text.includes(expected) && text.indexOf(start) === text.lastIndexOf(start)) return 'configured'
  } catch {
    // Do not echo the contents of shell startup files.
  }
  return 'needs review'
}

export function shellPlan(shell, clients, bases, enable) {
  const path = profile(shell)
  const stat = () => lstatSync(path, { throwIfNoEntry: false })
  const info = stat()
  if (info && !info.isFile()) {
    if (!enable) return () => {}
    throw Error('Expected a regular shell startup file at ' + path)
  }
  const original = info ? readFileSync(path, 'utf8') : ''
  let updated = original
  for (const client of clients) {
    const start = '# >>> Relay ' + client + ' '
    const end = '# <<< Relay ' + client + '\n'
    const offset = updated.indexOf(start)
    const content = block(client, bases[client])
    if (offset !== -1) {
      const first = updated.indexOf('\n', offset)
      const last = updated.indexOf(end, offset)
      const signature = updated.slice(offset + start.length, first)
      if (
        last < first ||
        signature !== checksum(updated.slice(first + 1, last)) ||
        updated.indexOf(start, first) !== -1
      )
        throw Error('Locally edited RelayGo block in ' + path + '. Leaving it unchanged.')
      updated = updated.slice(0, offset) + updated.slice(last + end.length)
    }
    if (enable) {
      if (updated && !updated.endsWith('\n')) updated += '\n'
      updated += start + checksum(content) + '\n' + content + end
    }
  }
  return (preview) => {
    if (updated === original) return
    if (!preview) {
      const temp = path + '.' + randomUUID() + '.tmp'
      try {
        writeFileSync(temp, updated, { flag: 'wx', mode: info?.mode ?? 0o600 })
        const now = stat()
        if ((now && !now.isFile()) || (now ? readFileSync(path, 'utf8') : '') !== original)
          throw Error('Shell settings changed. Retry installation.')
        renameSync(temp, path)
      } finally {
        rmSync(temp, { force: true })
      }
    }
    console.log((preview ? 'Preview · ' : '') + (enable ? 'Add' : 'Remove') + ' startup prompt · ' + path)
    if (!preview) console.log('Open a new ' + shell + ' terminal to apply the change.')
  }
}
