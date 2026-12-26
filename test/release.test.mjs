import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nextVersion, stamp } from '../scripts/npm-release.mjs'

test('patch numbers advance numerically, with explicit higher versions honored', () => {
  assert.equal(nextVersion('1.0.9', '1.0.0'), '1.0.10')
  assert.equal(nextVersion('1.0.0', '1.0.0'), '1.0.1')
  assert.equal(nextVersion('1.0.9', '1.1.0'), '1.1.0')
  assert.equal(nextVersion('2.0.1', '2.0.0'), '2.0.2')
  for (const value of ['1.0.0-rc.1', 'latest', '2', '1.0.001']) {
    assert.throws(() => nextVersion(value, '1.0.0'))
    assert.throws(() => nextVersion('1.0.0', value))
  }
})

test('retries skip publication, changed skills and installer code trigger new releases', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'relaygo-release-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const base = join(temp, 'base')
  execFileSync(process.execPath, [join(import.meta.dirname, '../scripts/stage-installer.mjs'), base])
  const info = (path) => JSON.parse(readFileSync(join(path, 'skills/relay/version.json')))
  const first = join(temp, 'first')
  cpSync(base, first, { recursive: true })
  const initial = info(base)
  const version = stamp(first, initial)
  const published = info(first)
  assert.equal(published.version, version)
  assert.equal(JSON.parse(readFileSync(join(first, 'package.json'))).version, version)
  assert.match(published.source, /^[a-f0-9]{64}$/)
  assert.equal(stamp(base, published), undefined)
  assert.deepEqual(info(base), initial)
  for (const path of [
    'scripts/one-command.mjs',
    'skills/relay/SKILL.md',
    'skills/relay/scripts/updates.mjs',
  ]) {
    const dir = join(temp, path.split('/').at(-1))
    cpSync(base, dir, { recursive: true })
    appendFileSync(join(dir, path), '\n')
    assert.equal(stamp(dir, published), nextVersion(version, initial.version))
    assert.notEqual(info(dir).source, published.source)
  }
})
