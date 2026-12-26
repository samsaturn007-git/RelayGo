// Build a public GitHub/npm distribution in a NEW directory. Nothing is published
// here. Keep this allowlist independent of other workspace files and builds.
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const { version, engines, license } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (JSON.parse(readFileSync(join(root, 'skills/relay/version.json'))).version !== version)
  throw Error('Skill and installer versions must match.')
const files = [
  'scripts/one-command.mjs',
  'skills/relay/SKILL.md',
  'skills/relay/version.json',
  'skills/relay/agents/openai.yaml',
  'skills/relay/references/configuration.md',
  ...[
    'autosave.d.mts',
    'autosave.mjs',
    'context.mjs',
    'detect.d.mts',
    'detect.mjs',
    'history.mjs',
    'hook.mjs',
    'hooks.mjs',
    'install.mjs',
    'prompt.mjs',
    'relay.mjs',
    'shell.mjs',
    'startup.d.mts',
    'startup.mjs',
    'storage.mjs',
    'threads.mjs',
    'transcripts.mjs',
    'update-state.mjs',
    'updates.mjs',
    'release.mjs',
    'workspace.mjs',
  ].map((name) => 'skills/relay/scripts/' + name),
]
if (process.argv.length !== 3) throw Error('Supply one new destination directory.')
const dest = resolve(process.argv[2])
mkdirSync(dest)
for (const path of [...files, 'docs/quick-install.md']) {
  const from = join(root, path)
  if (!lstatSync(from).isFile() || realpathSync(from) !== from)
    throw Error('Expected a regular release file: ' + path)
  const to = join(dest, path === 'docs/quick-install.md' ? 'README.md' : path)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
}
chmodSync(join(dest, 'scripts/one-command.mjs'), 0o755)
writeFileSync(
  join(dest, 'package.json'),
  JSON.stringify(
    {
      name: 'relaygo',
      version,
      description: 'Continue coding across Claude Code and Codex with one shared local conversation.',
      repository: { type: 'git', url: 'git+https://github.com/samsaturn007-git/RelayGo.git' },
      homepage: 'https://github.com/samsaturn007-git/RelayGo#readme',
      bugs: { url: 'https://github.com/samsaturn007-git/RelayGo/issues' },
      keywords: ['claude-code', 'codex', 'handoff', 'session', 'developer-tools'],
      publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
      license,
      type: 'module',
      engines,
      bin: { relaygo: 'scripts/one-command.mjs' },
      files: ['scripts/one-command.mjs', 'skills/relay'],
    },
    null,
    2,
  ) + '\n',
)
console.log('Staged RelayGo ' + version + ' · ' + dest)
