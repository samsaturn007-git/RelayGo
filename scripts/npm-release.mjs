// The public installer is assembled in runner temp. Keep version bumps out of
// main so the workflow never needs repository write access or a bot commit.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { fingerprint } from '../skills/relay/scripts/install.mjs'
import { latest, newer, stable, stage } from '../skills/relay/scripts/release.mjs'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
function summary(line) {
  console.log(line)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n')
}

export function nextVersion(current, floor) {
  if (!stable(current) || !stable(floor)) throw Error('Expected stable versions.')
  if (newer(floor, current)) return floor
  const next = current.replace(/\d+$/, (patch) => String(Number(patch) + 1))
  if (!stable(next)) throw Error('Choose a higher release series.')
  return next
}

// Hash the distribution before stamping it. A retry of the same source or a
// change outside the installer produces the same hash even after a patch bump.
export function stamp(dir, previous) {
  const manifestPath = join(dir, 'package.json')
  const infoPath = join(dir, 'skills/relay/version.json')
  const manifest = read(manifestPath)
  const info = read(infoPath)
  if (manifest.name !== 'relaygo' || manifest.version !== info.version || info.format !== 1)
    throw Error('Unexpected installer metadata.')
  const source = fingerprint(dir).split(' ')[1].trim()
  if (previous.source === source) return
  const version = nextVersion(previous.version, info.version)
  write(manifestPath, { ...manifest, version })
  write(infoPath, { ...info, version, source })
  return version
}

async function prepare(root) {
  mkdirSync(root)
  const dist = join(root, 'package')
  execFileSync(process.execPath, [join(import.meta.dirname, 'stage-installer.mjs'), dist])
  const signal = AbortSignal.timeout(30_000)
  const current = await latest(signal)
  const previous = join(root, 'previous')
  // Trust the fingerprint only after verifying the npm signature and bytes.
  await stage(current, previous, signal)
  const version = stamp(dist, read(join(previous, 'version.json')))
  if (version) summary('Testing relaygo@' + version + ' for publication.')
  else summary('Installer unchanged since relaygo@' + current.version + '. No publication needed.')
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, 'publish=' + Boolean(version) + '\n')
}

async function verify(root) {
  const { version } = read(join(root, 'package/package.json'))
  const integrity =
    'sha512-' +
    createHash('sha512')
      .update(readFileSync(join(root, 'verified.tgz')))
      .digest('base64')
  // npm accepts publishes asynchronously. Hold the concurrency slot until the
  // signed latest endpoint serves this archive or the job clearly fails.
  const end = Date.now() + 20 * 60_000
  while (Date.now() < end) {
    const release = await latest(AbortSignal.timeout(15_000)).catch(() => null)
    if (release?.version === version) {
      if (release.integrity !== integrity)
        throw Error('Signed registry digest differs from the tested package.')
      summary(
        'Published and verified [relaygo@' +
          version +
          '](https://www.npmjs.com/package/relaygo/v/' +
          version +
          ').',
      )
      return
    }
    if (release && newer(release.version, version)) throw Error('A newer release is already on npm.')
    console.log(
      'Waiting for signed relaygo@' +
        version +
        ' on npm. Registry reports ' +
        (release?.version ?? 'unavailable') +
        '.',
    )
    await delay(15_000)
  }
  throw Error('Timed out waiting for signed relaygo@' + version + '. Check npm before retrying.')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [mode, path] = process.argv.slice(2)
  if (!path || !['prepare', 'verify'].includes(mode))
    throw Error('Use prepare or verify with a staging path.')
  if (mode === 'prepare') await prepare(resolve(path))
  else await verify(resolve(path))
}
