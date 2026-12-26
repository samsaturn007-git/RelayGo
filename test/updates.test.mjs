import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'

// Node's test runner isolates this file. Resolve the helper modules only after
// setting a disposable home. Even the network fixture uses the real npm packer.
const root = join(import.meta.dirname, '..')
const temp = mkdtempSync(join(tmpdir(), 'relaygo-test-'))
after(() => rmSync(temp, { recursive: true, force: true }))
const home = join(temp, 'home')
const work = join(temp, 'worktree')
const env = { PATH: process.env.PATH, SHELL: '/bin/zsh', HOME: home, USERPROFILE: home }
Object.assign(process.env, env)
for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'RELAYGO_NO_UPDATE']) delete process.env[k]
const { check } = await import('../skills/relay/scripts/updates.mjs')
const { fingerprint } = await import('../skills/relay/scripts/install.mjs')
const { status, setEnabled, stateDir } = await import('../skills/relay/scripts/update-state.mjs')
const { newer, unpack } = await import('../skills/relay/scripts/release.mjs')
const run = (...args) =>
  execFileSync(process.execPath, [join(root, 'scripts/one-command.mjs'), ...args], {
    env,
    cwd: work,
    encoding: 'utf8',
  })
const read = (path) => readFileSync(path, 'utf8')
const dist = join(temp, 'staged')
mkdirSync(work)
mkdirSync(home)
execFileSync(process.execPath, [join(root, 'scripts/stage-installer.mjs'), dist], { env })
const current = JSON.parse(read(join(dist, 'package.json'))).version
const version = current.replace(/\d+$/, (n) => String(Number(n) + 1))
for (const path of ['package.json', 'skills/relay/version.json']) {
  const file = join(dist, path)
  writeFileSync(file, JSON.stringify({ ...JSON.parse(read(file)), version }))
}
const [packed] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts'], { cwd: dist, env }))
const tarball = readFileSync(join(dist, packed.filename))
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const key = { keyid: 'fixture', der: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }
const registry = 'https://registry.npmjs.org/relaygo'
const url = registry + '/-/' + packed.filename
const sig = sign('sha256', Buffer.from('relaygo@' + version + ':' + packed.integrity), privateKey).toString(
  'base64',
)
const metadata = {
  name: 'relaygo',
  version,
  dist: { integrity: packed.integrity, tarball: url, signatures: [{ keyid: key.keyid, sig }] },
}
const skills = ['.claude', '.agents'].map((base) => join(home, base, 'skills/relay'))
const versions = () => skills.map((dir) => JSON.parse(read(join(dir, 'version.json'))).version)
const wiring = () => ['.claude/settings.json', '.codex/hooks.json', '.zshrc'].map((p) => read(join(home, p)))
const cutoffs = () => skills.map((p) => read(join(p, '.relay-install')).split('\n')[1])
let requests
beforeEach(() => {
  rmSync(home, { recursive: true, force: true })
  mkdirSync(home)
  requests = []
  globalThis.fetch = async (path, options) => {
    requests.push(path)
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.deepEqual(Object.keys(options).sort(), ['credentials', 'redirect', 'signal'])
    assert.ok(path === registry + '/latest' || path === url)
    return path === url ? new Response(tarball) : Response.json(metadata)
  }
})

test('verified npm update preserves history, shell, hook settings, notes and project copies', async () => {
  run()
  run('install', 'both', '--project')
  const before = [wiring(), cutoffs()]
  const note = join(home, '.relay-failover/handoffs/example')
  mkdirSync(join(note, '..'), { recursive: true })
  writeFileSync(note, 'private task')
  assert.deepEqual(await Promise.all([check({ key }), check({ key })]), ['updated', 'busy'])
  assert.deepEqual(versions(), [version, version])
  assert.deepEqual([wiring(), cutoffs()], before)
  assert.equal(read(note), 'private task')
  assert.equal(JSON.parse(read(join(work, '.claude/skills/relay/version.json'))).version, current)
  assert.equal(status().last.updated, 2)
  assert.equal(await check({ key }), 'recent')
  assert.deepEqual(requests, [registry + '/latest', url])
  assert.equal(await check({ force: true, key }), 'current')
  assert.equal(requests.length, 3)
  const doctor = JSON.parse(run('doctor', '--json'))
  assert.ok(doctor.clients.every((c) => c.version === version && c.history && c.hooks === 'sync'))
  run('uninstall')
  assert.equal(await check({ force: true, key }), 'no eligible personal skills')
  assert.ok(skills.every((path) => !existsSync(path)))
})

test('opt-out persists across installs, previews are read-only, emergency override skips all network', async () => {
  run('--dry-run', '--no-auto-update')
  assert.ok(!existsSync(stateDir))
  run('--no-auto-update')
  run()
  assert.equal(await check({ force: true, key }), 'disabled')
  assert.match(run('updates', 'status'), /automatic updates · off/)
  run('updates', 'on')
  process.env.RELAYGO_NO_UPDATE = '1'
  try {
    assert.equal(await check({ key }), 'disabled')
  } finally {
    delete process.env.RELAYGO_NO_UPDATE
  }
  assert.equal(requests.length, 0)
  assert.equal(await check({ key }), 'updated')
  run('updates', 'off')
  assert.equal(status().enabled, false)
})

test('skips local edits, concurrent changes and absent clients', async () => {
  run()
  const local = join(skills[0], 'SKILL.md')
  writeFileSync(local, 'private changes')
  assert.equal(await check({ key }), 'updated')
  assert.equal(read(local), 'private changes')
  assert.equal(status().last.skipped, 1)
  assert.deepEqual(versions(), [current, version])
  rmSync(skills[0], { recursive: true })
  run('install', 'codex')
  const mock = globalThis.fetch
  globalThis.fetch = (...args) => {
    if (args[0] === url) writeFileSync(join(skills[1], 'extra.txt'), 'added during update')
    return mock(...args)
  }
  assert.equal(await check({ force: true, key }), 'skipped')
  assert.ok(!existsSync(skills[0]))
  assert.equal(read(join(skills[1], 'extra.txt')), 'added during update')
})

test('forged signature, corrupted download and offline registry leave working skills intact', async () => {
  run()
  const before = skills.map(fingerprint)
  assert.equal(await check(), 'failed')
  assert.deepEqual(requests, [registry + '/latest'])
  assert.equal(await check({ key }), 'recent')
  globalThis.fetch = async (path) => (path === url ? new Response('corrupted') : Response.json(metadata))
  assert.equal(await check({ force: true, key }), 'failed')
  globalThis.fetch = async () => {
    throw Error('offline')
  }
  assert.equal(await check({ force: true, key }), 'failed')
  assert.deepEqual(skills.map(fingerprint), before)
  assert.ok(!existsSync(join(stateDir, 'checking')))
  assert.ok(!read(join(stateDir, 'status.json')).includes('offline'))
})

test('no downgrades, prereleases, links, path escapes or special entries', () => {
  assert.ok(newer('1.10.0', '1.9.0'))
  for (const candidate of ['0.9.9', '1.0.0', '1.1.0-beta.1', '1.01.0', '../2.0.0'])
    assert.ok(!newer(candidate, '1.0.0'))
  for (const mutate of [
    (buf) => buf.write('package/../bad.txt\0'),
    (buf) => buf.write('2', 156),
    (buf) => buf.write('1', 156),
    (buf) => buf.write('s', 345),
  ]) {
    const tar = gunzipSync(tarball)
    mutate(tar)
    const archive = gzipSync(tar)
    const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64')
    assert.throws(() => unpack(archive, { version, integrity }, join(temp, 'out')), /Unverified/)
    assert.ok(!existsSync(join(temp, 'out')))
  }
})

test('stale lock recovers, user can disable during download', async () => {
  run()
  const lock = join(stateDir, 'checking')
  mkdirSync(lock, { recursive: true })
  const { utimesSync } = await import('node:fs')
  utimesSync(lock, new Date(0), new Date(0))
  const mock = globalThis.fetch
  globalThis.fetch = (...args) => {
    if (args[0] === url) setEnabled(false)
    return mock(...args)
  }
  await check({ key })
  assert.deepEqual(versions(), [current, current])
  assert.equal(status().enabled, false)
  assert.ok(!existsSync(lock))
})

test('personal launcher and SessionStart schedule a detached worker without project data', async () => {
  run()
  const capture = join(home, 'worker.json')
  const probe = `import {writeFileSync} from 'node:fs'
    writeFileSync(process.env.HOME + '/worker.json', JSON.stringify({cwd:process.cwd(), env:process.env, args:process.argv.slice(2)}))`
  for (const [index, script] of ['prompt', 'hook'].entries()) {
    const dir = join(skills[index], 'scripts')
    writeFileSync(join(dir, 'updates.mjs'), probe)
    const input = JSON.stringify({ cwd: work, session_id: 'private', hook_event_name: 'SessionStart' })
    execFileSync(process.execPath, [join(dir, script + '.mjs'), index ? 'codex' : 'claude', '--sync'], {
      cwd: work,
      env: { ...env, PROVIDER_TOKEN: 'private', npm_config_registry: 'http://127.0.0.1' },
      input,
    })
    for (let i = 0; i < 100 && !existsSync(capture); i++) await new Promise((r) => setTimeout(r, 20))
    const { cwd, env: worker, args } = JSON.parse(read(capture))
    const { realpathSync } = await import('node:fs')
    assert.equal(realpathSync(cwd), realpathSync(home))
    assert.deepEqual(args, [])
    assert.equal(worker.PROVIDER_TOKEN, undefined)
    assert.equal(worker.npm_config_registry, undefined)
    assert.equal(worker.PATH, undefined)
    rmSync(capture)
  }
})
