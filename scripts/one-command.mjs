#!/usr/bin/env node
// Public npx entry point. Installing the package alone has no side effects.
// Hooks and launchers use the installed copies, never an npm cache path.
const args = process.argv.slice(2)
if (args.length === 0 || ['--dry-run', '--shell', '--no-auto-update'].includes(args[0]))
  process.argv.splice(2, 0, 'setup')
if (args[0] === 'uninstall' && (!args[1] || args[1].startsWith('--'))) process.argv.splice(3, 0, 'both')
if (args[0] === 'help') process.argv[2] = '--help'
await import('../skills/relay/scripts/relay.mjs')
