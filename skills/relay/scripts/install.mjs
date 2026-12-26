import { createHash } from 'node:crypto'
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { hookMode, hookPlan } from './hooks.mjs'
import { shellMode, shellPlan } from './shell.mjs'

import { status, setEnabled } from './update-state.mjs'

const source = resolve(import.meta.dirname, '..')
const marker = '.relay-install'
const stat = (path) => lstatSync(path, { throwIfNoEntry: false })

// Include extra files and empty directories so an upgrade never silently drops local additions.
export function fingerprint(root) {
  const hash = createHash('sha256')
  function visit(dir) {
    for (const name of readdirSync(dir).sort()) {
      if (dir === root && name === marker) continue
      const file = join(dir, name)
      const info = lstatSync(file)
      hash.update(name + '\0')
      if (info.isDirectory()) {
        hash.update('dir\0')
        visit(file)
        hash.update('end\0')
      } else if (info.isFile()) {
        hash.update(info.size + '\0').update(readFileSync(file))
      } else {
        throw Error('Unexpected link or special file in skill at ' + file)
      }
    }
  }
  visit(root)
  return 'relay-skill-v1 ' + hash.digest('hex') + '\n'
}

export function inspect(base) {
  const parent = join(base, 'skills')
  const dest = join(parent, 'relay')
  for (const path of [base, parent, dest]) {
    const info = stat(path)
    if (info && !info.isDirectory()) throw Error('Expected a directory without symlinks at ' + path)
  }
  if (!stat(dest)) return { dest, parent }
  const receipt = join(dest, marker)
  const installed = stat(receipt)?.isFile() && readFileSync(receipt, 'utf8')
  if (!installed || installed.replace(/history-before \d{13}\n$/, '') !== fingerprint(dest)) {
    throw Error('Found an unmanaged or modified skill at ' + dest + '. Move it aside before retrying.')
  }
  return { dest, parent, installed }
}

export function replace({ dest, parent, installed }, next, from = source) {
  mkdirSync(parent, { recursive: true })
  const temp = mkdtempSync(join(parent, '.relay-'))
  const staged = join(temp, 'new')
  const backup = join(temp, 'old')
  try {
    if (next) {
      // An installed skill can configure itself or install its peer. Each
      // destination owns its receipt and original discovery cutoff.
      cpSync(from, staged, { recursive: true, filter: (path) => path !== join(from, marker) })
      if (fingerprint(staged) !== next.replace(/history-before \d{13}\n$/, ''))
        throw Error('Source changed during installation.')
      writeFileSync(join(staged, marker), next, { flag: 'wx' })
    }
    if (inspect(resolve(parent, '..')).installed !== installed)
      throw Error('Skill changed during installation.')
    if (installed) renameSync(dest, backup)
    if (next) renameSync(staged, dest)
  } catch (error) {
    if (stat(backup)) renameSync(backup, dest)
    rmSync(temp, { recursive: true, force: true })
    throw error
  }
  rmSync(temp, { recursive: true })
}

export function locations(project) {
  const root = project ? process.cwd() : homedir()
  const bases = {
    claude:
      !project && process.env.CLAUDE_CONFIG_DIR
        ? resolve(process.env.CLAUDE_CONFIG_DIR)
        : join(root, '.claude'),
    codex: join(root, '.agents'),
  }
  const settings = {
    claude: join(bases.claude, project ? 'settings.local.json' : 'settings.json'),
    codex: join(
      !project && process.env.CODEX_HOME ? resolve(process.env.CODEX_HOME) : join(root, '.codex'),
      'hooks.json',
    ),
  }
  return { bases, settings }
}

// Check wiring only. Never read transcripts, expose hook commands or claim a
// client has approved a hook or loaded a particular shell startup file.
export function doctor(args) {
  const { values } = parseArgs({ args, options: { project: { type: 'boolean' }, json: { type: 'boolean' } } })
  const { bases, settings } = locations(values.project)
  const scope = values.project ? 'project' : 'personal'
  const clients = ['claude', 'codex'].map((client) => {
    const dest = join(bases[client], 'skills', 'relay')
    let version = null
    let skill = 'missing',
      history = false
    try {
      const { installed } = inspect(bases[client])
      if (installed) {
        skill =
          installed.replace(/history-before \d{13}\n$/, '') === fingerprint(source)
            ? 'current'
            : 'different version'
        if (stat(join(dest, 'version.json'))?.isFile())
          version = JSON.parse(readFileSync(join(dest, 'version.json'))).version
        history = /history-before \d{13}\n$/.test(installed)
      }
    } catch {
      skill = 'unmanaged or modified'
    }
    const hooks = hookMode(client, dest, settings[client])
    const shells = values.project
      ? {}
      : Object.fromEntries(['zsh', 'bash'].map((sh) => [sh, shellMode(sh, client, bases[client])]))
    return { client, skill, version, hooks, history, shells }
  })
  const updates = values.project ? null : status()
  if (values.json) return console.log(JSON.stringify({ scope, clients, updates }, null, 2))
  console.log('RelayGo · ' + scope + ' configuration')
  for (const item of clients) {
    console.log(
      [
        item.client === 'claude' ? 'Claude Code' : 'Codex',
        'skill ' + item.skill + (item.version ? ' (' + item.version + ')' : ''),
        'hooks ' + item.hooks,
        'history ' + (item.history ? 'on' : 'off'),
        ...Object.entries(item.shells).map(([sh, status]) => sh + ' ' + status),
      ].join(' · '),
    )
  }
  if (updates)
    console.log(
      'Automatic updates · ' +
        (!updates.enabled ? 'off' : updates.paused ? 'paused' : 'on') +
        (updates.last ? ' · last check ' + updates.last.outcome : ''),
    )
  console.log(
    'Configuration only. Review trust in the clients and restart your terminal after shell changes.',
  )
}

function loginShell() {
  let path = process.env.SHELL
  if (!path) {
    try {
      path = userInfo().shell
    } catch {
      return
    }
  }
  if (!path) return
  const shell = basename(path).replace(/\.exe$/i, '')
  if (['bash', 'zsh'].includes(shell)) return shell
}

// Only the explicit setup command and the public installer's no-argument
// entry point select this preset. Keep existing manual installs opt-in.
export function setup(args) {
  const { values } = parseArgs({
    args,
    options: {
      shell: { type: 'string' },
      'dry-run': { type: 'boolean' },
      'no-auto-update': { type: 'boolean' },
    },
  })
  const shell = values.shell ?? loginShell()
  if (values.shell !== undefined && !['bash', 'zsh'].includes(values.shell))
    throw Error('Choose --shell zsh or --shell bash.')
  const options = ['both', '--history', '--sync']
  if (shell) options.push('--shell', shell)
  if (values['dry-run']) options.push('--dry-run')
  console.log('RelayGo · Claude Code + Codex' + (values['dry-run'] ? ' · preview' : ''))
  if (!shell)
    console.log(
      'No Bash or Zsh detected. Using in-client prompts only. To reopen native chats, run setup --shell bash or setup --shell zsh for the shell you use.',
    )
  manage('install', options)
  if (values['no-auto-update'] && !values['dry-run']) setEnabled(false)
  const updates = status()
  console.log(
    values['no-auto-update'] || !updates.enabled
      ? 'Automatic updates · off'
      : 'Automatic updates · checks npm for verified stable releases on launch, at most every six hours. Disable with npx relaygo updates off.',
  )
  if (!values['dry-run']) {
    console.log('\nNext, review RelayGo in Codex /hooks and any Claude Code hook prompts.')
    console.log(
      shell
        ? 'In a new ' +
            shell +
            ' terminal, run claude or codex in the same project. Accept the first switch to link your chats.'
        : 'In a new session in the same project, reply "yes relay" to the in-client offer to link your chats.',
    )
  }
}

export function manage(command, args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      project: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      autosave: { type: 'boolean' },
      context: { type: 'boolean' },
      sync: { type: 'boolean' },
      history: { type: 'boolean' },
      shell: { type: 'string' },
      'no-autosave': { type: 'boolean' },
    },
  })
  const [target] = positionals
  if (values.history || values.sync) values.context = true
  if (values.context) values.autosave = true
  if (values.shell && (values.project || !values.autosave))
    throw Error('Use --shell with a personal install and --autosave.')
  if ((values.autosave && values['no-autosave']) || (command === 'uninstall' && values.autosave))
    throw Error('Use install with either --autosave or --no-autosave.')
  if (positionals.length !== 1 || !['claude', 'codex', 'both'].includes(target)) {
    throw Error('Choose claude, codex or both. See relay-failover --help.')
  }
  const { bases, settings } = locations(values.project)
  const next = command === 'install' ? fingerprint(source) : undefined
  const cutoff = Date.now()
  // Check both locations for conflicts before changing either one.
  const clients = target === 'both' ? ['claude', 'codex'] : [target]
  const plans = [...new Set(clients.map((client) => bases[client]))].map(inspect)
  const configure =
    values.autosave || values['no-autosave'] || !next
      ? clients.map((client) =>
          hookPlan(
            client,
            join(bases[client], 'skills', 'relay'),
            settings[client],
            !!values.autosave,
            !!values.context,
            !!values.sync,
          ),
        )
      : []
  if (values.shell) configure.push(shellPlan(values.shell, clients, bases, true))
  if (!values.project && (!next || values['no-autosave'])) {
    for (const shell of ['zsh', 'bash']) configure.push(shellPlan(shell, clients, bases, false))
  }
  if (values.context)
    console.log(
      'Context mode saves filtered prompts, final replies, task progress and Git metadata locally. Review private content before sharing with another client.',
    )
  if (values.sync)
    console.log(
      'Sync links accepted chats. Your next message in either chat can send saved updates from the other to its provider. Start a fresh chat for unrelated work.',
    )
  if (values.history)
    console.log(
      'History discovery looks for older local Claude Code and Codex chats for the current checkout at startup. Only selected conversations are imported.',
    )
  if (!next) for (const apply of configure) apply(values['dry-run'])
  for (const plan of plans) {
    // Keep opt-in and its original cutoff with this installed copy. A plain
    // skill update preserves the preference. Selecting another mode resets it.
    const previous = plan.installed?.match(/history-before \d{13}\n$/)?.[0]
    const discovery = values.history
      ? (previous ?? 'history-before ' + cutoff + '\n')
      : !values.autosave && !values['no-autosave']
        ? previous
        : undefined
    const receipt = next && next + (discovery ?? '')
    if (receipt === plan.installed) {
      console.log((next ? 'Already installed' : 'Already absent') + ' · ' + plan.dest)
      continue
    }
    const [preview, action] = !next
      ? ['Would remove', 'Removed']
      : plan.installed
        ? ['Would update', 'Updated']
        : ['Would install', 'Installed']
    if (!values['dry-run']) replace(plan, receipt)
    console.log((values['dry-run'] ? preview : action) + ' · ' + plan.dest)
  }
  if (next) for (const apply of configure) apply(values['dry-run'])
  if (next && !values['dry-run']) {
    console.log('Try in a fresh session')
    if (target !== 'codex') console.log('  Claude Code   /relay status')
    if (target !== 'claude') console.log('  Codex         $relay status')
  }
}
