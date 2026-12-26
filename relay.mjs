#!/usr/bin/env node
import { existsSync } from 'node:fs'

// Keep the installer and handoffs usable from a fresh checkout with just Node.
const standalone = !existsSync(new URL('./package.json', import.meta.url))
const help = `RelayGo · coding handoffs for Claude Code and Codex

  relay-failover setup [--shell zsh|bash] [--no-auto-update] [--dry-run]   Both clients with history, sync and launch prompts
  relay-failover install   <claude|codex|both> [--history] [--sync] [--context | --autosave | --no-autosave] [--project] [--shell zsh|bash] [--dry-run]
  relay-failover uninstall <claude|codex|both> [--project] [--dry-run]
  relay-failover updates [status|on|off|check]
  relay-failover doctor [--project]
  relay-failover status
  relay-failover save --goal "..." [--done "..."] [--checks "..."] [--next "..."]
  relay-failover save --stdin
  relay-failover list
  relay-failover chat [id | --list]
  relay-failover history
  relay-failover preview <id>
  relay-failover import <id>
  relay-failover resume [id]
  relay-failover resume <id> --page N
  relay-failover forget <id>

Install defaults to your user account. --project installs in the current directory.
--autosave registers client hooks to checkpoint a short prompt excerpt and Git state locally.
--context enables autosave with local conversation history, plans, checks and voluntary switches.
--sync includes --context and shares updates on your next message in a linked chat.
--history adds startup discovery of older local conversations and includes --context.
Add --shell zsh or --shell bash to offer continuation and reopen linked chats before launch.
Use --json for handoff commands. From a checkout replace relay-failover with node relay.mjs.`

const gateway = `Optional Claude Code gateway (install the package or run npm ci and npm run build)
  relay-failover demo   [--port 4317]   Offline console with sample turns
  relay-failover start  [--port 4318] [--autosave]   Print a private console link and launch instructions
  relay-failover claude [--port 4318] [--autosave]   Start the gateway and Claude Code together`

const [command] = process.argv.slice(2)
try {
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('Use Node.js 24 or newer.')
  if (
    process.argv.slice(2).some((arg) => ['-h', '--help'].includes(arg)) ||
    command === 'help' ||
    (!command && standalone)
  ) {
    console.log(
      standalone
        ? help.replaceAll('relay-failover', 'node relay.mjs').split(' From a checkout')[0]
        : help + '\n\n' + gateway,
    )
  } else if (
    [
      'setup',
      'install',
      'uninstall',
      'doctor',
      'updates',
      'status',
      'save',
      'list',
      'chat',
      'resume',
      'forget',
      'history',
      'preview',
      'import',
    ].includes(command)
  ) {
    await import('./skills/relay/scripts/relay.mjs')
  } else if ([undefined, 'start', 'demo', 'claude', '--port'].includes(command)) {
    if (standalone) throw Error('The gateway requires the full RelayGo package. See node relay.mjs --help.')
    await import('./dist/cli.js').catch((error) => {
      if (error.code === 'ERR_MODULE_NOT_FOUND') {
        throw Error('Build the gateway with npm ci and npm run build, or use --help for standalone commands.')
      }
      throw error
    })
  } else {
    throw Error('Unknown command. Run relay-failover --help.')
  }
} catch (error) {
  console.error('RelayGo · ' + error.message)
  process.exitCode = 1
}
