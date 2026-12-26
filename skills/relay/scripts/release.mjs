import { createHash, verify } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const registry = 'https://registry.npmjs.org/relaygo'
const limit = 4 * 1024 * 1024
// https://registry.npmjs.org/-/npm/v1/keys. A key rotation needs a reviewed
// installer release. Never take a verification key from downloaded metadata.
const npmKey = {
  keyid: 'SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U',
  der: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEY6Ya7W++7aUPzvMTrezH6Ycx3c+HOKYCcNGybJZSCJq/fd7Qa8uuAKtdIkUQtQiEKERhAmE5lMMJhP8OkDOa2g==',
}

function validate(condition) {
  if (!condition) throw Error('Unverified or incompatible RelayGo release.')
}

export function stable(version) {
  return typeof version === 'string' && /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version)
}

export function newer(version, local) {
  if (!stable(version) || !stable(local)) return false
  const parts = local.split('.').map(Number)
  return (
    version
      .split('.')
      .map((n, i) => Number(n) - parts[i])
      .find(Boolean) > 0
  )
}

async function download(url, max, signal) {
  const response = await fetch(url, { signal, redirect: 'error', credentials: 'omit' })
  validate(response.ok)
  let size = 0
  const chunks = []
  for await (const chunk of response.body) {
    size += chunk.length
    validate(size <= max)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function latest(signal, key = npmKey) {
  const meta = JSON.parse(await download(registry + '/latest', 256 * 1024, signal))
  const { name, version, dist } = meta
  validate(name === 'relaygo' && stable(version))
  const url = registry + '/-/relaygo-' + version + '.tgz'
  validate(dist.tarball === url && /^sha512-[A-Za-z0-9+/]{86}==$/.test(dist.integrity))
  const message = Buffer.from('relaygo@' + version + ':' + dist.integrity)
  const publicKey = { key: Buffer.from(key.der, 'base64'), format: 'der', type: 'spki' }
  validate(
    dist.signatures.some(
      ({ keyid, sig }) =>
        keyid === key.keyid && verify('sha256', message, publicKey, Buffer.from(sig, 'base64')),
    ),
  )
  return { version, url, integrity: dist.integrity }
}

// npm's release contains only short, regular ustar files. Reject other tar
// features (including links, path extensions and prefixes) instead of invoking
// tar, npm install, or any lifecycle code from the download.
export function unpack(archive, release, target) {
  validate('sha512-' + createHash('sha512').update(archive).digest('base64') === release.integrity)
  const tar = gunzipSync(archive, { maxOutputLength: limit })
  const files = new Map()
  const seen = new Set()
  let offset = 0
  while (offset + 512 <= tar.length && tar[offset]) {
    const header = tar.subarray(offset, offset + 512)
    const field = (start, end) => header.toString('utf8', start, end).split('\0')[0]
    validate(field(257, 263) === 'ustar' && !header[345] && header[156] === 48)
    const name = field(0, 100)
    validate(/^package\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(name))
    validate(!seen.has(name.toLowerCase()) && seen.size < 128)
    seen.add(name.toLowerCase())
    const size = field(124, 136).trim()
    validate(/^[0-7]+$/.test(size))
    const length = parseInt(size, 8)
    offset += 512
    validate(offset + length <= tar.length)
    files.set(name, tar.subarray(offset, offset + length))
    offset += Math.ceil(length / 512) * 512
  }
  validate(tar.length >= offset + 1024 && tar.subarray(offset).every((byte) => byte === 0))
  const manifest = JSON.parse(files.get('package/package.json'))
  const prefix = 'package/skills/relay/'
  const info = JSON.parse(files.get(prefix + 'version.json'))
  validate(
    manifest.name === 'relaygo' &&
      manifest.version === release.version &&
      manifest.engines.node === '>=24.0.0' &&
      info.format === 1 &&
      info.version === release.version,
  )
  for (const path of [
    'SKILL.md',
    'agents/openai.yaml',
    'references/configuration.md',
    ...[
      'autosave',
      'context',
      'detect',
      'history',
      'hook',
      'hooks',
      'install',
      'prompt',
      'relay',
      'release',
      'shell',
      'startup',
      'storage',
      'threads',
      'transcripts',
      'update-state',
      'updates',
      'workspace',
    ].map((name) => 'scripts/' + name + '.mjs'),
  ]) {
    validate(files.get(prefix + path)?.length > 0)
  }
  for (const [name, data] of files) {
    if (!name.startsWith(prefix)) continue
    const path = name.slice(prefix.length)
    validate(
      /^(?:SKILL\.md|version\.json|agents\/openai\.yaml|references\/[a-z-]+\.md|scripts\/[a-z-]+\.(?:mjs|d\.mts))$/.test(
        path,
      ),
    )
    const file = join(target, path)
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
  }
}

export async function stage(release, target, signal) {
  unpack(await download(release.url, limit, signal), release, target)
}
