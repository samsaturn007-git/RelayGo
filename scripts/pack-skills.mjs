// A portable download for users who only need the skill. No build or npm runtime dependencies.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const name = 'relay-skills-' + version
const temp = mkdtempSync(join(root, '.pack-'))
try {
  const folder = join(temp, name)
  cpSync(join(root, 'relay.mjs'), join(folder, 'relay.mjs'))
  // Use the real project installer in a disposable folder so a standalone
  // copy includes a valid receipt, with no personal paths or discovery cutoff.
  execFileSync(process.execPath, [join(root, 'relay.mjs'), 'install', 'codex', '--project'], { cwd: temp })
  const staged = join(temp, '.agents', 'skills')
  cpSync(staged, join(folder, 'skills'), { recursive: true })
  const skill = 'relay-skill-' + version + '.zip'
  execFileSync('zip', ['-qrX', join(temp, skill), 'relay'], { cwd: staged })
  renameSync(join(temp, skill), join(root, skill))
  console.log(skill)
  const guide = readFileSync(join(root, 'docs/guide.md'), 'utf8').split('## Optional Claude Code gateway')[0]
  writeFileSync(
    join(folder, 'README.md'),
    guide.replace(/ The optional \[Claude Code gateway\].*?\n/, '\n').trimEnd() + '\n',
  )
  const archive = name + '.zip'
  execFileSync('zip', ['-qrX', archive, name], { cwd: temp })
  renameSync(join(temp, archive), join(root, archive))
  console.log(archive)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
