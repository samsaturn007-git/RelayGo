// Resolve the short command before the first release using this exact tarball.
// No npm account, public registry, or existing client configuration is needed.
import assert from 'node:assert/strict'
import { execFileSync, execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const root = join(import.meta.dirname, '..')
const temp = mkdtempSync(join(tmpdir(), 'relay-npx-'))
const home = join(temp, 'home')
const cwd = join(temp, 'empty')
const env = {
  PATH: process.env.PATH,
  HOME: home,
  USERPROFILE: home,
  SHELL: '/bin/zsh',
  npm_config_cache: join(temp, 'cache'),
  npm_config_yes: 'true',
  npm_config_update_notifier: 'false',
  npm_config_audit: 'false',
  npm_config_fetch_retries: '0',
  npm_config_ignore_scripts: 'true',
}
const server = createServer()
try {
  mkdirSync(cwd)
  mkdirSync(home)
  const dist = join(temp, 'package')
  execFileSync(process.execPath, [join(root, 'scripts/stage-installer.mjs'), dist], { cwd, env })
  const manifest = JSON.parse(readFileSync(join(dist, 'package.json'), 'utf8'))
  const [packed] = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--pack-destination', temp], { cwd: dist, env, encoding: 'utf8' }),
  )
  // npm pack can populate its own cache. Test a first-time download.
  env.npm_config_cache = join(temp, 'fresh-cache')
  const data = readFileSync(join(temp, packed.filename))
  const integrity = 'sha512-' + createHash('sha512').update(data).digest('base64')
  assert.equal(integrity, packed.integrity)
  assert.equal(manifest.name, 'relaygo')
  assert.ok(
    packed.files.every(
      (f) =>
        ['README.md', 'package.json', 'scripts/one-command.mjs'].includes(f.path) ||
        f.path.startsWith('skills/relay/'),
    ),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  env.npm_config_registry = url + '/'
  let served = false
  server.on('request', (req, res) => {
    if (req.url === '/relaygo') {
      const version = manifest.version
      const dist = { tarball: url + '/' + packed.filename, integrity }
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(
        JSON.stringify({
          name: 'relaygo',
          'dist-tags': { latest: version },
          versions: { [version]: { ...manifest, dist } },
        }),
      )
    }
    if (req.url === '/' + packed.filename) {
      served = true
      return res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(data)
    }
    res.writeHead(404).end()
  })
  const run = async (...args) =>
    (await promisify(execFile)('npx', ['relaygo', ...args], { env, cwd, timeout: 30000 })).stdout
  await run('--dry-run')
  assert.ok(!existsSync(join(home, '.agents')) && !existsSync(join(home, '.claude')))
  await run()
  assert.ok(served)
  assert.deepEqual(readdirSync(cwd), [])
  const report = JSON.parse(await run('doctor', '--json'))
  assert.equal(report.clients.length, 2)
  for (const client of report.clients) {
    assert.equal(client.skill, 'current')
    assert.equal(client.hooks, 'sync')
    assert.ok(client.history)
    assert.equal(client.shells.zsh, 'configured')
  }
  await run('uninstall')
  assert.ok(
    !existsSync(join(home, '.agents/skills/relay')) && !existsSync(join(home, '.claude/skills/relay')),
  )
  console.log('Verified npx relaygo, preview, both clients, doctor and uninstall · ' + integrity)
} finally {
  server.close()
  rmSync(temp, { recursive: true, force: true })
}
