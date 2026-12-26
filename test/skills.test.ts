import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../src/store.ts'
import { seed } from '../src/demo.ts'

const entry = join(import.meta.dirname, '..', 'relay.mjs')
function fixture(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'relay test ')))
  const work = join(home, 'work')
  mkdirSync(work)
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const env = {
    RELAYGO_NO_UPDATE: '1',
    PATH: process.env.PATH,
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_NOSYSTEM: '1',
  }
  function run(args: string[], { cwd = work, cli = entry, input = '', fail = false } = {}) {
    const r = spawnSync(process.execPath, [cli, ...args], {
      cwd,
      env,
      encoding: 'utf8',
      input,
      timeout: 10000,
    })
    assert.equal(r.status, fail ? 1 : 0, r.stderr || r.stdout || String(r.error))
    return fail ? r.stderr : r.stdout
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: work, env, encoding: 'utf8' })
  const init = () => {
    git('init', '-q', '-b', 'main')
    writeFileSync(join(work, 'index.ts'), 'export const label = "Unknown"')
    git('add', 'index.ts')
    git('-c', 'user.email=test@example.org', '-c', 'user.name=RelayGo', 'commit', '-qm', 'initial')
  }
  const claude = join(home, '.claude', 'skills', 'relay')
  const codex = join(home, '.agents', 'skills', 'relay')
  return { home, work, env, run, git, init, claude, codex }
}

test('installer supports dry runs, private and project scopes, repeat installs and scoped removal', (t) => {
  const { run, home, work, claude, codex, init } = fixture(t)
  run(['install', 'both', '--dry-run'])
  assert.deepEqual(readdirSync(home), ['work'])
  run(['install', 'both'])
  run(['install', 'both'])
  for (const dir of [claude, codex]) assert.ok(existsSync(join(dir, 'SKILL.md')))
  init()
  run(['install', 'codex', '--project'])
  const project = join(work, '.agents/skills/relay/scripts/relay.mjs')
  assert.ok(existsSync(project))
  const snapshot = JSON.parse(run(['status', '--json'], { cli: project }))
  assert.deepEqual(snapshot.git.paths, [])
  assert.ok(snapshot.git.installed > 0)
  assert.ok(!existsSync(join(work, '.claude')))
  run(['uninstall', 'claude'])
  assert.ok(!existsSync(claude) && existsSync(codex))
  run(['uninstall', 'both'])
  assert.ok(!existsSync(codex) && existsSync(project))
  run(['uninstall', 'codex', '--project'])
  assert.ok(!existsSync(project))
})

test('installer preflights both clients and keeps other skills, local edits and links intact', (t) => {
  const { run, work, claude, codex } = fixture(t)
  run(['install', 'codex'])
  const file = join(codex, 'SKILL.md')
  writeFileSync(file, 'my skill')
  for (const action of ['install', 'uninstall']) {
    run([action, 'both'], { fail: true })
    assert.equal(readFileSync(file, 'utf8'), 'my skill')
    assert.ok(!existsSync(claude))
  }
  symlinkSync(work, join(work, '.claude'), 'dir')
  run(['install', 'claude', '--project'], { fail: true })
  assert.ok(!existsSync(join(work, 'skills')))
})

test('Claude and Codex share a handoff across subdirectories and flag changed, new and removed paths', (t) => {
  const { work, home, run, init, git, claude, codex } = fixture(t)
  init()
  run(['install', 'both'])
  const subdir = join(work, 'nested')
  mkdirSync(subdir)
  writeFileSync(join(subdir, 'case with spaces.ts'), 'PRIVATE_CONTENT')
  writeFileSync(join(subdir, 'old.ts'), 'old')
  writeFileSync(join(work, 'index.ts'), 'work in progress')
  git('add', 'index.ts')
  writeFileSync(join(work, '.env.local'), 'SECRET_VALUE')
  writeFileSync(join(work, 'private.pem'), 'PRIVATE_KEY')
  const before = git('status', '--porcelain')
  const summary = {
    goal: 'Handle blank labels',
    done: 'Added a failing test',
    checks: 'npm test failed',
    next: 'Fix the default',
  }
  const save = JSON.parse(
    run(['save', '--stdin', '--json'], {
      cli: join(claude, 'scripts/relay.mjs'),
      cwd: subdir,
      input: JSON.stringify(summary),
    }),
  )
  assert.equal(git('status', '--porcelain'), before)
  assert.equal(save.git, true)
  const base = join(home, '.relay-failover', 'handoffs')
  const path = join(base, readdirSync(base)[0], save.id + '.json')
  assert.doesNotMatch(
    readFileSync(path, 'utf8'),
    /private.pem|\.env|PRIVATE_CONTENT|SECRET_VALUE|PRIVATE_KEY|work in progress/,
  )
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600)
  rmSync(join(subdir, 'old.ts'))
  writeFileSync(join(subdir, 'case with spaces.ts'), 'new content')
  writeFileSync(join(work, 'new.ts'), 'export {}')
  const result = JSON.parse(run(['resume', '--json'], { cli: join(codex, 'scripts/relay.mjs') }))
  assert.deepEqual(result.saved.notes, summary)
  assert.equal(result.saved.id, save.id)
  assert.equal(result.git.skipped, 2)
  assert.equal(result.git.paths.find((p: { path: string }) => p.path === 'index.ts').status, 'M ')
  assert.deepEqual(result.drift.changed, ['nested/case with spaces.ts'])
  assert.deepEqual(result.drift.added, ['new.ts'])
  assert.deepEqual(result.drift.noLongerListed, ['nested/old.ts'])
  assert.equal(result.drift.partial, true)
  run(['uninstall', 'both'])
  assert.equal(JSON.parse(run(['list', '--json']))[0].id, save.id)
  run(['forget', save.id])
  assert.deepEqual(JSON.parse(run(['list', '--json'])), [])
  run(['resume', save.id], { fail: true })
})

test('default resume is branch-aware, explicit IDs report divergence, other worktrees stay isolated', (t) => {
  const { home, run, init, git } = fixture(t)
  init()
  const a = JSON.parse(run(['save', '--goal', 'first', '--json']))
  git('switch', '-qc', 'feature')
  assert.equal(JSON.parse(run(['resume', '--json'])).saved, null)
  git(
    '-c',
    'user.email=test@example.org',
    '-c',
    'user.name=RelayGo',
    'commit',
    '--allow-empty',
    '-qm',
    'change',
  )
  const result = JSON.parse(run(['resume', a.id, '--json']))
  assert.ok(result.drift.branchChanged && result.drift.headChanged)
  run(['save', '--goal', 'second'])
  git('switch', '-q', 'main')
  assert.equal(JSON.parse(run(['resume', '--json'])).saved.id, a.id)
  const other = join(home, 'other')
  git('worktree', 'add', '--quiet', '--detach', other)
  assert.deepEqual(JSON.parse(run(['list', '--json'], { cwd: other })), [])
  run(['forget', a.id], { cwd: other, fail: true })
  assert.equal(JSON.parse(run(['list', '--json'])).length, 2)
})

test('recovery works with no prior saves or Git, and bad notes and unsafe IDs fail without disclosing inputs', (t) => {
  const { home, run } = fixture(t)
  const fresh = JSON.parse(run(['resume', '--json']))
  assert.equal(fresh.saved, null)
  assert.equal(fresh.git, null)
  for (const input of [
    'invalid secret note',
    '{"goal":"x","log":"secret"}',
    '{"goal":"  "}',
    JSON.stringify({ goal: 'x'.repeat(1501) }),
    JSON.stringify({ goal: 'console http://127.0.0.1:4318/#key=private' }),
    JSON.stringify({ goal: 'sk-examplesecretvalue12345' }),
    JSON.stringify({ goal: 'OPENAI_API_KEY=secret' }),
  ]) {
    const error = run(['save', '--stdin'], { input, fail: true })
    assert.doesNotMatch(error, /secret|#key|127\.0\.0\.1/i)
  }
  for (const id of ['../other', '*', 'a'.repeat(13)]) run(['forget', id], { fail: true })
  assert.ok(!existsSync(join(home, '.relay-failover')))
  run(['save', '--goal', 'standalone'])
  assert.equal(JSON.parse(run(['resume', '--json'])).saved.notes.goal, 'standalone')
})

test('status reads only the last gateway outcome, including from below the checkout root', (t) => {
  const { home, work, run, init } = fixture(t)
  init()
  const dir = join(home, '.relay-failover')
  mkdirSync(dir)
  const file = join(dir, createHash('sha256').update(work).digest('hex') + '.sqlite')
  const db = new Store(file)
  seed(db)
  const last = db.list().rows[0]
  db.db.close()
  const sub = join(work, 'src')
  mkdirSync(sub)
  const status = JSON.parse(run(['status', '--json'], { cwd: sub }))
  assert.deepEqual(status.gateway, {
    time: new Date(last.time).toISOString(),
    model: last.model,
    outcome: last.outcome,
    target: last.target,
    reason: last.reason,
  })
  assert.deepEqual(readdirSync(dir), [file.slice(dir.length + 1)])
})

function autoFixture(t: TestContext, mode = '--autosave') {
  const f = fixture(t)
  f.init()
  f.run(['install', 'both', mode])
  const config = (client: string) =>
    join(f.home, client === 'claude' ? '.claude/settings.json' : '.codex/hooks.json')
  const dispatch = (client: string, event: string, extra: object = {}) => {
    const groups = JSON.parse(readFileSync(config(client), 'utf8')).hooks[event]
    const hook = (
      groups.find((g: { matcher?: string }) => g.matcher === (extra as { tool_name?: string }).tool_name) ??
      groups.at(-1)
    ).hooks[0]
    const input = JSON.stringify({
      hook_event_name: event,
      session_id: 's1',
      cwd: f.work,
      ...(client === 'claude' ? { prompt_id: 'a' } : { turn_id: 'b' }),
      ...extra,
    })
    // The registered shell command runs in a different directory from the event.
    const result = spawnSync(hook.command, {
      shell: true,
      cwd: f.home,
      env: f.env,
      encoding: 'utf8',
      input,
      timeout: 10000,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, '')
    return JSON.parse(result.stdout)
  }
  const emit = (client: string, event: string, extra: object = {}) =>
    assert.deepEqual(dispatch(client, event, extra), {})
  const start = (client: string, session_id: string, extra: object = {}) =>
    dispatch(client, 'SessionStart', { source: 'startup', session_id, ...extra })
  const resume = (dir: string) =>
    JSON.parse(f.run(['resume', '--json'], { cli: join(dir, 'scripts/relay.mjs') }))
  const list = () => JSON.parse(f.run(['list', '--json']))
  return { ...f, emit, dispatch, start, resume, list, config }
}

test('startup offers only an interruption in the same worktree and branch, then accepts just that ID', (t) => {
  const { emit, dispatch, start, list, work, run, git, home } = autoFixture(t)
  const sub = join(work, 'nested')
  mkdirSync(sub)
  run(['save', '--goal', 'A manual save'])
  assert.deepEqual(start('codex', 'manual'), {})
  emit('claude', 'UserPromptSubmit', { prompt: 'Private title test' })
  assert.deepEqual(start('codex', 'active'), {})
  emit('claude', 'StopFailure', { error: 'rate_limit' })
  const id = list()[0].id
  git('switch', '-qc', 'other')
  assert.deepEqual(start('codex', 'wrong-branch'), {})
  git('switch', '-q', 'main')
  assert.deepEqual(start('codex', 'wrong-project', { cwd: home }), {})
  assert.deepEqual(start('codex', 'resume', { source: 'resume' }), {})
  assert.deepEqual(start('codex', 'agent', { agent_id: 'sub' }), {})
  assert.deepEqual(start('claude', 's1'), {})
  const offer = start('codex', 'new', { cwd: sub })
  assert.deepEqual(Object.keys(offer), ['systemMessage'])
  assert.match(offer.systemMessage, /Claude Code.*usage limit.*yes relay.*no relay/i)
  assert.doesNotMatch(offer.systemMessage, /Private title test/)
  assert.deepEqual(start('codex', 'new'), {})
  const answer = dispatch('codex', 'UserPromptSubmit', { session_id: 'new', prompt: 'Yes Relay', cwd: sub })
  assert.equal(answer.hookSpecificOutput.hookEventName, 'UserPromptSubmit')
  assert.ok(answer.hookSpecificOutput.additionalContext.includes('resume ' + id))
  assert.doesNotMatch(JSON.stringify(answer), /Private title test/)
  assert.equal(list()[0].goal, 'Private title test')
  emit('codex', 'Stop', { session_id: 'new', last_assistant_message: 'Complete.' })
  assert.deepEqual(start('claude', 'launch-again'), {})
  assert.equal(list().length, 2)
})

test('declining a startup offer keeps the note and dismisses it in both clients', (t) => {
  const { emit, dispatch, start, list, run } = autoFixture(t)
  emit('codex', 'UserPromptSubmit', { prompt: 'Fix spacing' })
  emit('codex', 'Stop', { last_assistant_message: 'I cannot help with that.' })
  const id = list()[0].id
  assert.match(start('claude', 'a').systemMessage, /Codex.*refusal/)
  assert.ok(start('codex', 'b').systemMessage)
  const decline = dispatch('claude', 'UserPromptSubmit', { session_id: 'a', prompt: 'no relay' })
  assert.equal(decline.decision, 'block')
  assert.ok(!decline.hookSpecificOutput)
  const stale = dispatch('codex', 'UserPromptSubmit', { session_id: 'b', prompt: 'yes relay' })
  assert.equal(stale.decision, 'block')
  assert.ok(!stale.hookSpecificOutput)
  assert.deepEqual(start('claude', 'later'), {})
  assert.equal(JSON.parse(run(['resume', id, '--json'])).saved.notes.goal, 'Fix spacing')
  assert.equal(list().length, 1)
  emit('claude', 'UserPromptSubmit', { session_id: 'next', prompt: 'Repair the next issue' })
  emit('claude', 'SessionEnd', { session_id: 'next' })
  assert.match(start('codex', 'later').systemMessage, /unfinished/)
})

test('plain replies are ordinary prompts and a changed or missing task cannot be silently substituted', (t) => {
  const { emit, dispatch, start, list, run, git } = autoFixture(t)
  emit('codex', 'UserPromptSubmit', { prompt: 'Add tests' })
  emit('codex', 'Stop', { last_assistant_message: '' })
  const id = list()[0].id
  assert.match(start('claude', 'a').systemMessage, /unfinished/)
  emit('claude', 'UserPromptSubmit', { session_id: 'a', prompt: 'yes' })
  assert.equal(list()[0].goal, 'yes')
  emit('claude', 'Stop', { session_id: 'a', last_assistant_message: 'Done.' })
  git('switch', '-qc', 'other')
  assert.equal(
    dispatch('claude', 'UserPromptSubmit', { session_id: 'a', prompt: 'yes relay' }).decision,
    'block',
  )
  git('switch', '-q', 'main')
  assert.ok(start('claude', 'b').systemMessage)
  run(['forget', id])
  run(['save', '--goal', 'A different task'])
  assert.equal(
    dispatch('claude', 'UserPromptSubmit', { session_id: 'b', prompt: 'yes relay' }).decision,
    'block',
  )
  assert.equal(list().length, 1)
})

test('a second interruption preserves the original goal when switching back', (t) => {
  const { emit, start, list } = autoFixture(t)
  emit('claude', 'UserPromptSubmit', { prompt: 'Finish formatter tests' })
  emit('claude', 'StopFailure', { error: 'rate_limit' })
  const id = list()[0].id
  emit('codex', 'UserPromptSubmit', { prompt: '$relay resume ' + id })
  emit('codex', 'PostModelRequest', { status: 'failed', error: 'rate_limit_exceeded' })
  assert.match(start('claude', 'new').systemMessage, /Codex.*usage limit/)
  assert.equal(list()[0].goal, 'Finish formatter tests')
  assert.notEqual(list()[0].id, id)
})

test('shell prompts require explicit opt-in and preserve other configuration on upgrade and removal', (t) => {
  const { home, env, run, claude } = fixture(t)
  const original = '# existing setup\nexport MY_PATH=/somewhere\n'
  for (const shell of ['zsh', 'bash']) {
    const path = join(home, '.' + shell + 'rc')
    writeFileSync(path, original)
    const args = ['install', 'both', '--autosave', '--shell', shell]
    run([...args, '--project'], { fail: true })
    run([...args, '--dry-run'])
    assert.equal(readFileSync(path, 'utf8'), original)
    run(args)
    const installed = readFileSync(path, 'utf8')
    assert.ok(installed.startsWith(original))
    assert.equal(installed.match(/# >>> Relay/g)?.length, 2)
    run(args)
    assert.equal(readFileSync(path, 'utf8'), installed)
    const syntax = spawnSync(shell, ['-n', path], { env, encoding: 'utf8' })
    if (!syntax.error) assert.equal(syntax.status, 0, syntax.stderr)
    const edited = installed.replace('function claude', 'function customized')
    writeFileSync(path, edited)
    run(['uninstall', 'both'], { fail: true })
    assert.equal(readFileSync(path, 'utf8'), edited)
    assert.ok(existsSync(join(claude, 'SKILL.md')))
    writeFileSync(path, installed)
    run(['install', 'claude', '--no-autosave'])
    assert.doesNotMatch(readFileSync(path, 'utf8'), /function claude/)
    assert.match(readFileSync(path, 'utf8'), /function codex/)
    run(['uninstall', 'both'])
    assert.equal(readFileSync(path, 'utf8'), original)
  }
})

for (const shell of ['bash', 'zsh']) {
  test(
    shell + ' asks once at launch, passes only the chosen ID and leaves explicit commands alone',
    async (t) => {
      const { env, home, work, run, emit, dispatch, list } = autoFixture(t)
      if (
        !['darwin', 'linux'].includes(process.platform) ||
        spawnSync(shell, ['-c', 'true'], { env }).error ||
        spawnSync('script', ['--version'], { env, cwd: work }).error
      )
        return t.skip('Requires the shell and a script utility for a pseudo-terminal')
      const bin = join(home, 'bin')
      mkdirSync(bin)
      for (const client of ['claude', 'codex'])
        writeFileSync(join(bin, client), '#!/bin/sh\necho "' + client + ' got $# args [$*]"\n', {
          mode: 0o700,
        })
      run(['install', 'both', '--autosave', '--shell', shell])
      const cmd = 'source ~/.' + shell + 'rc; codex --version; codex; claude; claude --version'
      const launch = (answer: string) =>
        new Promise<string>((resolve, reject) => {
          const args =
            process.platform === 'darwin'
              ? ['-q', '/dev/null', shell, '-c', cmd]
              : ['-qec', shell + " -c '" + cmd + "'", '/dev/null']
          // macOS script accepts a pipe on stdin, but not a Node socket pair.
          const child = execFile(
            'sh',
            ['-c', 'cat | script "$@"', 'sh', ...args],
            {
              env: { ...env, PATH: bin + ':' + env.PATH },
              cwd: work,
              timeout: 8000,
              encoding: 'utf8',
            },
            (err, out) => (err ? reject(err) : resolve(out)),
          )
          let screen = ''
          child.stdout!.on('data', (chunk) => {
            screen += chunk
            if (screen.includes('claude got 1 args [--version]')) child.stdin!.end()
            if (screen.includes('[y/N]')) {
              screen = ''
              child.stdin!.write(answer + '\r')
            }
          })
        })
      emit('claude', 'UserPromptSubmit', { prompt: 'Fix title trimming' })
      emit('claude', 'StopFailure', { error: 'rate_limit' })
      const id = list()[0].id
      const accepted = await launch('y')
      assert.equal(accepted.match(/Continue this task/g)?.length, 1)
      assert.ok(accepted.includes('codex got 1 args [$relay resume ' + id + ']'))
      assert.ok(accepted.includes('claude got 0 args []'))
      assert.ok(accepted.includes('codex got 1 args [--version]'))
      emit('codex', 'UserPromptSubmit', { prompt: 'Implement tabs' })
      emit('codex', 'Stop', { last_assistant_message: 'I cannot help with that.' })
      const declined = await launch('')
      assert.equal(declined.match(/Continue this task/g)?.length, 1)
      assert.doesNotMatch(declined, /resume/)
      assert.ok(declined.includes('codex got 0 args []'))
      assert.equal(list().length, 2)
      // Upgrade the same shell block and exercise both native resume forms.
      run(['install', 'both', '--context', '--shell', shell])
      const a = randomUUID()
      const b = randomUUID()
      const claude = { session_id: a, prompt_id: 'first' }
      const codex = { session_id: b, turn_id: 'second' }
      const original = transcript(home, 'claude', a, [{}])
      const rollout = 'rollout-2025-08-15T04-00-00-' + b
      transcript(home, 'codex', rollout, [{}])
      emit('claude', 'UserPromptSubmit', { ...claude, prompt: 'Write regression tests' })
      emit('claude', 'Stop', { ...claude, last_assistant_message: 'First result' })
      const first = list()[0]
      const initial = await launch('y')
      assert.ok(initial.includes('codex got 1 args [$relay resume ' + first.id + ']'), initial)
      dispatch('codex', 'UserPromptSubmit', { ...codex, prompt: '$relay resume ' + first.id })
      emit('codex', 'Stop', { ...codex, last_assistant_message: 'Second result' })
      const second = list()[0]
      const back = await launch('yes')
      assert.ok(back.includes('claude got 3 args [--resume ' + a + ' /relay resume ' + second.id + ']'), back)
      const third = { session_id: a, prompt_id: 'third' }
      dispatch('claude', 'UserPromptSubmit', { ...third, prompt: '/relay resume ' + second.id })
      emit('claude', 'Stop', { ...third, last_assistant_message: 'Third result' })
      const again = await launch('y')
      assert.ok(
        again.includes('codex got 3 args [resume ' + b + ' $relay resume ' + list()[0].id + ']'),
        again,
      )
      assert.equal(list()[0].thread, first.thread)
      rmSync(original)
      transcript(home, 'claude', randomUUID(), [{}])
      dispatch('codex', 'UserPromptSubmit', {
        ...codex,
        turn_id: 'fourth',
        prompt: '$relay resume ' + list()[0].id,
      })
      emit('codex', 'Stop', { ...codex, turn_id: 'fourth', last_assistant_message: 'Fourth result' })
      const gone = await launch('y')
      assert.match(gone, /could not find the linked chat/)
      assert.ok(gone.includes('claude got 1 args [/relay resume ' + list()[0].id + ']'), gone)
    },
  )
}

test('Claude rate limit preserves progress for Codex and excludes raw tool inputs and results', (t) => {
  const { emit, resume, codex, list, work, home } = autoFixture(t)
  emit('claude', 'UserPromptSubmit', { prompt: 'Fix the blank title case\nDo not copy this line' })
  writeFileSync(join(work, 'index.ts'), 'private source text')
  emit('claude', 'PostToolUseFailure', {
    tool_name: 'Bash',
    tool_input: { command: 'npm test -- sensitive-argument' },
    tool_response: { stderr: 'private log' },
  })
  emit('claude', 'StopFailure', { error: 'rate_limit', error_details: 'private error' })
  emit('codex', 'UserPromptSubmit', { prompt: '$relay resume' })
  const { saved } = resume(codex)
  assert.equal(saved.auto.reason, 'usage limit')
  assert.equal(saved.auto.client, 'claude')
  assert.equal(saved.notes.goal, 'Fix the blank title case')
  assert.match(saved.notes.checks, /test.*failed/)
  assert.equal(saved.git.paths[0].path, 'index.ts')
  const root = join(home, '.relay-failover', 'handoffs')
  const content = readFileSync(join(root, readdirSync(root)[0], saved.id + '.json'), 'utf8')
  assert.doesNotMatch(content, /private|sensitive-argument|Do not copy|npm test/)
  emit('codex', 'Stop', { last_assistant_message: 'Complete.' })
  assert.equal(list().length, 1)
})

test('Codex model failures deduplicate and a successful retry leaves the prior manual save intact', (t) => {
  const { emit, resume, claude, list, run } = autoFixture(t)
  run(['save', '--goal', 'Manual note'])
  emit('codex', 'UserPromptSubmit', { prompt: 'Add tests for tabs' })
  const error = { status: 'failed', error: 'You’ve hit your usage limit. Try again later.' }
  emit('codex', 'PostModelRequest', error)
  emit('codex', 'PostModelRequest', error)
  assert.equal(list().length, 2)
  assert.equal(resume(claude).saved.auto.reason, 'usage limit')
  emit('codex', 'PostModelRequest', { status: 'completed' })
  emit('codex', 'Stop', { last_assistant_message: 'Tests pass. The test covers rate limit errors.' })
  assert.equal(list().length, 1)
  assert.equal(resume(claude).saved.notes.goal, 'Manual note')
})

test('both clients preserve refusals, keep concurrent sessions isolated and ignore unrelated replies', (t) => {
  const { emit, resume, claude, codex, list } = autoFixture(t)
  for (const client of ['claude', 'codex']) {
    emit(client, 'UserPromptSubmit', { prompt: 'Implement a formatter in ' + client })
    emit(client, 'UserPromptSubmit', { session_id: 's2', prompt: 'Unrelated task' })
    emit(client, 'Stop', {
      session_id: 's2',
      last_assistant_message: 'I cannot help until you share the path.',
    })
    emit(client, 'Stop', { last_assistant_message: "I'm sorry, I can’t help with that request." })
    const { saved } = resume(client === 'codex' ? claude : codex)
    assert.equal(saved.auto.reason, 'refusal')
    assert.equal(saved.notes.goal, 'Implement a formatter in ' + client)
  }
  assert.equal(list().length, 2)
})

test('abrupt stops remain resumable, skip credentials and expire only unfinished saves', (t) => {
  const { emit, resume, codex, home, run, list, work } = autoFixture(t)
  run(['save', '--goal', 'Earlier manual note'])
  emit('claude', 'UserPromptSubmit', { prompt: 'Use OPENAI_API_KEY=secret-value to test' })
  writeFileSync(join(work, 'partial.txt'), 'changed')
  emit('codex', 'UserPromptSubmit', { prompt: '$relay resume' })
  const { saved, drift } = resume(codex)
  assert.equal(saved.auto.reason, 'unfinished')
  assert.doesNotMatch(JSON.stringify(saved), /secret-value/)
  assert.deepEqual(drift.added, ['partial.txt'])
  const root = join(home, '.relay-failover', 'handoffs')
  const record = join(root, readdirSync(root)[0], saved.id + '.json')
  writeFileSync(record, JSON.stringify({ ...saved, time: new Date(0).toISOString() }))
  assert.equal(list().length, 1)
  assert.ok(!existsSync(record))
  assert.equal(resume(codex).saved.notes.goal, 'Earlier manual note')
})

test('autosave settings merge idempotently and uninstall preserves unrelated hook groups', (t) => {
  const { home, run } = fixture(t)
  const dir = join(home, '.claude')
  mkdirSync(dir)
  const path = join(dir, 'settings.json')
  const original = {
    other: true,
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo already-here' }] }] },
  }
  writeFileSync(path, JSON.stringify(original))
  run(['install', 'both', '--autosave', '--dry-run'])
  assert.equal(readFileSync(path, 'utf8'), JSON.stringify(original))
  run(['install', 'both', '--autosave'])
  run(['install', 'both', '--autosave'])
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).hooks.Stop.length, 2)
  run(['install', 'claude', '--no-autosave'])
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), original)
  run(['uninstall', 'both'])
  assert.deepEqual(JSON.parse(readFileSync(join(home, '.codex/hooks.json'), 'utf8')).hooks, {})
})

test('failed settings preflight leaves both clients alone', (t) => {
  const { home, run, claude, codex } = fixture(t)
  mkdirSync(join(home, '.codex'))
  const path = join(home, '.codex', 'hooks.json')
  writeFileSync(path, 'broken config')
  run(['install', 'both', '--autosave'], { fail: true })
  assert.equal(readFileSync(path, 'utf8'), 'broken config')
  assert.ok(!existsSync(claude) && !existsSync(codex))
})

test('project autosave keeps settings inside the selected project and removes only its hooks', (t) => {
  const { work, home, run } = fixture(t)
  run(['install', 'both', '--project', '--autosave'])
  const files = ['.claude/settings.local.json', '.codex/hooks.json']
  for (const path of files) {
    const hooks = JSON.parse(readFileSync(join(work, path), 'utf8')).hooks
    assert.equal(hooks.UserPromptSubmit.length, 1)
    assert.equal(hooks.Stop.length, 1)
  }
  assert.deepEqual(readdirSync(home), ['work'])
  run(['uninstall', 'both', '--project'])
  for (const path of files) assert.deepEqual(JSON.parse(readFileSync(join(work, path), 'utf8')).hooks, {})
})

test('bare gateway saves the last user goal without copying tool or assistant data', (t) => {
  const { work, env, run } = fixture(t)
  const url = new URL('../skills/relay/scripts/autosave.mjs', import.meta.url)
  const code = `import {gatewaySave} from ${JSON.stringify(url.href)}
  const input={model:'fixture',messages:[
    {role:'user',content:'Initial request'},
    {role:'user',content:[{type:'text',text:'Check whitespace titles'}]},
    {role:'assistant',content:'private answer'},
    {role:'user',content:[{type:'tool_result',content:'private result'}]}
  ]}
  gatewaySave(input,'refusal')
  gatewaySave(input,'refusal')`
  execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: work, env })
  assert.equal(JSON.parse(run(['list', '--json'])).length, 1)
  const saved = JSON.parse(run(['resume', '--json'])).saved
  assert.equal(saved.notes.goal, 'Check whitespace titles')
  assert.equal(saved.auto.reason, 'refusal')
  assert.doesNotMatch(JSON.stringify(saved), /private|Initial request/)
})

test('context carries the conversation, decisions, checks and plan through two switches', (t) => {
  const { emit, dispatch, start, run, work, list, resume, codex, claude } = autoFixture(t, '--context')
  const prompt = 'Fix title formatting\nKeep Unicode intact and preserve the public API.'
  emit('claude', 'UserPromptSubmit', { prompt })
  writeFileSync(join(work, 'index.ts'), 'changed code')
  emit('claude', 'PostToolUse', {
    tool_name: 'Edit',
    tool_input: { file_path: join(work, 'index.ts'), new_string: 'source code' },
  })
  emit('claude', 'PostToolUse', {
    tool_name: 'TaskCreate',
    tool_input: { subject: 'Handle tabs' },
    tool_response: { task: { id: '1' } },
  })
  emit('claude', 'PostToolUse', { tool_name: 'TaskUpdate', tool_input: { taskId: '1', status: 'completed' } })
  emit('claude', 'PostToolUse', {
    tool_name: 'TaskCreate',
    tool_input: { subject: 'Check newlines' },
    tool_response: { task: { id: '2' } },
  })
  emit('claude', 'PostToolUseFailure', { tool_name: 'Bash', tool_input: { command: 'npm test -- hidden' } })
  emit('claude', 'Stop', {
    last_assistant_message: 'I fixed tabs. Decision: keep the original parser. Newlines still fail.',
  })
  assert.deepEqual(start('claude', 'same'), {})
  const question = start('codex', 'switch')
  assert.match(question.systemMessage, /Share saved context/)
  assert.doesNotMatch(JSON.stringify(question), /Unicode|parser|tabs/)
  const initial = list()[0].id
  const text = run(['resume', initial])
  assert.match(text, /Reported done\s+- Handle tabs/)
  assert.match(text, /Remaining\s+- Check newlines/)
  assert.match(text, /Edit targets +index.ts/)
  assert.match(text, /test \(failed\)/)
  assert.doesNotMatch(text, /source code|hidden/)
  const answer = dispatch('codex', 'UserPromptSubmit', { session_id: 'switch', prompt: 'yes relay' })
  assert.match(answer.hookSpecificOutput.additionalContext, /Keep Unicode intact/)
  assert.match(answer.hookSpecificOutput.additionalContext, /original parser/)
  emit('codex', 'PostToolUse', {
    session_id: 'switch',
    tool_name: 'update_plan',
    tool_input: {
      plan: [
        { step: 'Handle tabs', status: 'completed' },
        { step: 'Fix newlines', status: 'in_progress' },
        { step: 'Run all checks', status: 'pending' },
      ],
    },
  })
  emit('codex', 'Stop', {
    session_id: 'switch',
    last_assistant_message: 'Added a regression test for newlines.',
  })
  const next = { session_id: 'switch', turn_id: 'second' }
  emit('codex', 'UserPromptSubmit', { ...next, prompt: 'Also keep leading spaces.\nDo not change tests.' })
  emit('codex', 'PostToolUse', {
    ...next,
    tool_name: 'Bash',
    tool_input: { command: 'npm run check' },
    tool_response: { exit_code: 1 },
  })
  emit('codex', 'PostModelRequest', { ...next, status: 'failed', error: 'usage_limit_reached' })
  const second = resume(claude).saved
  assert.equal(second.auto.reason, 'usage limit')
  assert.equal(second.auto.context.turns.length, 3)
  assert.equal(second.auto.context.turns[0].user, prompt)
  assert.equal(second.auto.context.turns[1].resumed, initial)
  assert.equal(second.auto.context.turns[2].checks, 'check (exit 1)')
  assert.match(second.notes.done, /Handle tabs/)
  assert.equal(second.notes.next, 'Fix newlines')
  const reply = dispatch('claude', 'UserPromptSubmit', {
    session_id: 'back',
    prompt: '/relay resume ' + second.id,
  })
  const injected = reply.hookSpecificOutput.additionalContext
  for (const fact of [
    'Keep Unicode intact',
    'original parser',
    'regression test',
    'Do not change tests',
    'In progress',
    'Fix newlines',
    'Run all checks',
    'check (exit 1)',
  ])
    assert.ok(injected.includes(fact), fact)
  emit('claude', 'StopFailure', { session_id: 'back', error: 'rate_limit' })
  assert.equal(resume(codex).saved.auto.context.turns.length, 4)
})

test('context isolates chats and branches and preserves progress through a normal follow-up', (t) => {
  const { emit, dispatch, run, git, list, resume, claude, start } = autoFixture(t, '--context')
  emit('codex', 'UserPromptSubmit', { prompt: 'Fix search' })
  emit('codex', 'Stop', { last_assistant_message: 'Search now handles diacritics.' })
  emit('codex', 'UserPromptSubmit', { session_id: 'other', prompt: 'Unrelated project notes' })
  emit('codex', 'Stop', { session_id: 'other', last_assistant_message: 'Separate result' })
  git('switch', '-qc', 'other-branch')
  emit('codex', 'UserPromptSubmit', { turn_id: 'different', prompt: 'Private branch' })
  emit('codex', 'Stop', { turn_id: 'different', last_assistant_message: 'Separate branch result' })
  assert.doesNotMatch(run(['resume']), /diacritics|Unrelated/)
  git('switch', '-q', 'main')
  emit('codex', 'UserPromptSubmit', { turn_id: 'b2', prompt: 'Cover hyphens too' })
  emit('codex', 'Stop', { turn_id: 'b2', last_assistant_message: 'Added a hyphen test.' })
  assert.equal(list().length, 3)
  const saved = resume(claude).saved
  assert.equal(saved.auto.context.turns.length, 2)
  const text = run(['resume', saved.id])
  assert.match(text, /diacritics/)
  assert.match(text, /hyphens/)
  assert.doesNotMatch(text, /Unrelated|Private branch/)
  assert.ok(start('claude', 'receiver').systemMessage)
  assert.equal(
    dispatch('claude', 'UserPromptSubmit', { session_id: 'receiver', prompt: 'no relay' }).decision,
    'block',
  )
  assert.deepEqual(start('claude', 'receiver2'), {})
  run(['forget', saved.id])
  run(['resume', saved.id], { fail: true })
})

test('context filters secrets and excludes tool data, transcripts and error messages', (t) => {
  const { home, work, emit, run, list } = autoFixture(t, '--context')
  const transcript_path = join(home, 'transcript.jsonl')
  writeFileSync(transcript_path, 'never read this')
  emit('codex', 'UserPromptSubmit', {
    prompt: 'Use standard spacing\nPASSWORD=bad-key\nKeep the font',
    transcript_path,
  })
  emit('codex', 'PostToolUse', {
    tool_name: 'apply_patch',
    tool_input: {
      command: '*** Update File: page.ts\n+private code\n*** Add File: .env\n*** Add File: ../outside.ts',
    },
    tool_response: { text: 'private output' },
  })
  emit('codex', 'PostToolUse', {
    tool_name: 'update_plan',
    tool_input: { plan: [{ step: 'token=bad-token', status: 'completed' }] },
  })
  emit('codex', 'Stop', {
    last_assistant_message:
      'I chose blue.\n-----BEGIN PRIVATE KEY-----\nkey material\n-----END PRIVATE KEY-----\nCookie: bad-cookie\nStill need mobile.',
  })
  emit('codex', 'UserPromptSubmit', { turn_id: 'next', prompt: 'Finish mobile.' })
  emit('codex', 'PostModelRequest', {
    turn_id: 'next',
    status: 'failed',
    error: 'rate_limit',
    error_details: 'private error',
  })
  const root = join(home, '.relay-failover', 'handoffs')
  for (const { id } of list()) {
    const path = join(root, readdirSync(root)[0], id + '.json')
    const note = readFileSync(path, 'utf8')
    assert.match(note, /I chose blue/)
    assert.match(note, /Keep the font/)
    assert.match(note, /page.ts/)
    assert.doesNotMatch(
      note,
      /bad-key|bad-cookie|bad-token|key material|private (code|output|error)|outside.ts|\.env|never read this|transcript.jsonl/,
    )
    assert.equal(statSync(path).mode & 0o777, 0o600)
  }
  assert.equal(readdirSync(work).includes('transcript.jsonl'), false)
  assert.match(run(['resume']), /sensitive text omitted/)
})

test('long history is paged and preserves the original instructions and latest changes', (t) => {
  const { emit, run, list } = autoFixture(t, '--context')
  emit('claude', 'UserPromptSubmit', {
    prompt: 'Keep the old API.\n' + 'Handle all spaces. '.repeat(700) + 'Respect U+00A0.',
  })
  emit('claude', 'Stop', {
    last_assistant_message: 'Added a script. ' + 'Test details. '.repeat(400) + 'Fix the icon next.',
  })
  emit('claude', 'UserPromptSubmit', { prompt_id: 'a2', prompt: 'Fix the icon now.' })
  emit('claude', 'Interrupt', { prompt_id: 'a2' })
  const { id } = list()[0]
  const result = run(['resume', id])
  assert.match(result, /History spans \d+ pages/)
  assert.match(result, /Keep the old API/)
  assert.match(result, /Fix the icon now/)
  const page = (n: number) => JSON.parse(run(['resume', id, '--page', String(n), '--json']))
  let full = ''
  const count = page(1).pages
  for (let k = 1; k <= count; k++) full += page(k).text
  assert.match(full, /Respect U\+00A0/)
  assert.match(full, /Fix the icon next/)
  for (const bad of ['0', '-1', '2.1', String(count + 1)]) run(['resume', id, '--page', bad], { fail: true })
})

test('context can be enabled and disabled without duplicate capture or widening unrelated hooks', (t) => {
  const { config, run, emit, list } = autoFixture(t)
  const path = config('codex')
  const before = JSON.parse(readFileSync(path, 'utf8'))
  const unrelated = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo separate' }] }
  before.hooks.PostToolUse.unshift(unrelated)
  writeFileSync(path, JSON.stringify(before))
  run(['install', 'both', '--context', '--dry-run'])
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), before)
  for (let i = 0; i < 2; i++) run(['install', 'both', '--context'])
  const updated = JSON.parse(readFileSync(path, 'utf8')).hooks
  assert.equal(updated.Stop.length, 1)
  assert.ok(updated.Interrupt)
  assert.deepEqual(updated.PostToolUse[0], unrelated)
  assert.ok(updated.PostToolUse.some((g: { matcher: string }) => g.matcher === 'update_plan'))
  run(['install', 'both', '--autosave'])
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), before)
  emit('claude', 'UserPromptSubmit', { prompt: 'ordinary message' })
  emit('claude', 'Stop', { last_assistant_message: 'ordinary reply' })
  assert.equal(list().length, 0)
})

test('parallel tool hooks do not overwrite one another in the same session', async (t) => {
  const { env, work, claude, emit, resume } = autoFixture(t, '--context')
  emit('claude', 'UserPromptSubmit', { prompt: 'Plan a migration' })
  const hook = join(claude, 'scripts', 'hook.mjs')
  await Promise.all(
    Array.from(
      { length: 9 },
      (_, i) =>
        new Promise<void>((resolve, reject) => {
          const child = execFile(
            process.execPath,
            [hook, 'claude', '--context'],
            { env, cwd: work, timeout: 10000 },
            (error, out, stderr) => {
              if (error || stderr || out.trim() !== '{}') reject(error ?? Error(stderr || out))
              else resolve()
            },
          )
          child.stdin!.end(
            JSON.stringify({
              cwd: work,
              session_id: 's1',
              prompt_id: 'a',
              hook_event_name: 'PostToolUse',
              tool_name: 'TaskCreate',
              tool_input: { subject: 'Step ' + i },
              tool_response: { task: { id: String(i) } },
            }),
          )
        }),
    ),
  )
  assert.equal(new Set(resume(claude).saved.auto.context.plan.map((t: { id: string }) => t.id)).size, 9)
})

test('ordinary memory expires independently of interruptions and ignores a busy turn', (t) => {
  const { emit, start, home, run, list } = autoFixture(t, '--context')
  emit('claude', 'UserPromptSubmit', { prompt: 'Initial request' })
  emit('claude', 'Stop', { last_assistant_message: 'Changed one file.' })
  const { id } = list()[0]
  emit('claude', 'UserPromptSubmit', { prompt_id: 'second', prompt: 'Finish tests' })
  assert.deepEqual(start('codex', 'other'), {})
  emit('claude', 'StopFailure', { prompt_id: 'second', error: 'rate_limit' })
  const interrupted = list()[0].id
  const root = join(home, '.relay-failover', 'handoffs')
  for (const key of [id, interrupted]) {
    const path = join(root, readdirSync(root)[0], key + '.json')
    const record = JSON.parse(readFileSync(path, 'utf8'))
    writeFileSync(path, JSON.stringify({ ...record, time: new Date(0).toISOString() }))
  }
  assert.deepEqual(
    list().map((item: { id: string }) => item.id),
    [interrupted],
  )
  assert.match(run(['resume', interrupted]), /Initial request/)
})

test('a recovered retry preserves the original task without recording a false interruption', (t) => {
  const { emit, run, start } = autoFixture(t, '--context')
  emit('codex', 'UserPromptSubmit', { prompt: 'Preserve existing callers.\nImplement export.' })
  emit('codex', 'PostModelRequest', { status: 'failed', error: 'network disconnected' })
  emit('codex', 'PostModelRequest', { status: 'completed' })
  emit('codex', 'Stop', { last_assistant_message: 'Export works. Pending: add examples.' })
  const note = run(['resume'])
  assert.match(note, /Preserve existing callers/)
  assert.match(note, /Pending: add examples/)
  assert.doesNotMatch(note, /interrupted|network disconnected/)
  assert.match(start('claude', 'a').systemMessage, /conversation/)
})

test('rolling history keeps the first request and newest work when the storage budget is exceeded', (t) => {
  const { env, work } = fixture(t)
  const url = new URL('../skills/relay/scripts/context.mjs', import.meta.url)
  const code = `import {beginContext,finishContext,renderContext} from ${JSON.stringify(url.href)}
  import assert from 'node:assert/strict'
  let note
  for(let n=0;n<30;n++) {
    const context=beginContext('codex','Request '+n+' '+('Preserve spacing. '.repeat(1450))+'End of request '+n,note,false)
    finishContext(context,'Progress '+n+' '+('Spacing preserved. '.repeat(900)),{},'conversation')
    note={auto:{context},id:'ab1234567890'}
  }
  const {context}=note.auto
  assert.ok(Buffer.byteLength(JSON.stringify(context))<=512*1024)
  assert.ok(context.dropped>0)
  assert.match(context.turns[0].user,/Request 0 .*message shortened.*End of request 0/s)
  assert.match(context.turns.at(-1).user,/Request 29/)
  assert.match(renderContext(note).join(' '),/middle turns omitted/)`
  execFileSync(process.execPath, ['--input-type=module', '-e', code], { env, cwd: work })
})

function transcript(home: string, client: string, name: string, rows: unknown[], archived = false) {
  const folder = join(
    home,
    client === 'claude'
      ? '.claude/projects/example'
      : archived
        ? '.codex/archived_sessions'
        : '.codex/sessions/2025/08/15',
  )
  mkdirSync(folder, { recursive: true })
  const path = join(folder, name + '.jsonl')
  writeFileSync(path, rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n'))
  const date = new Date('2025-08-15T04:00:00Z')
  utimesSync(path, date, date)
  return path
}
function claudeLine(cwd: string, role: string, content: unknown, extra: object = {}) {
  return {
    type: role,
    sessionId: 'claude-old',
    timestamp: '2025-08-15T04:00:00Z',
    cwd,
    gitBranch: 'main',
    message: { role, content },
    ...extra,
  }
}
const meta = (cwd: string, extra: object = {}) => ({
  type: 'session_meta',
  payload: { id: 'codex-old', cwd, git: { branch: 'main' }, ...extra },
})
const eventRow = (type: string, payload: object = {}) => ({
  type: 'event_msg',
  payload: { type, ...payload },
})
const responseRow = (type: string, payload: object = {}) => ({
  type: 'response_item',
  payload: { type, ...payload },
})

test('history and preview stay local and read-only, import keeps Claude messages, task state and checks', (t) => {
  const { home, work, init, run } = fixture(t)
  init()
  const sub = join(work, 'src')
  mkdirSync(sub)
  const file = transcript(home, 'claude', 'session', [
    { type: 'api-request-blob', message: { role: 'user', content: 'private prompt blob' } },
    claudeLine(sub, 'user', 'Fix tabs\nKeep the public API.\nPASSWORD=private-key'),
    claudeLine(sub, 'assistant', [
      { type: 'thinking', thinking: 'private reasoning' },
      { type: 'text', text: 'I chose a small patch.' },
      { type: 'tool_use', name: 'Bash', id: 'b1', input: { command: 'npm test -- private flag' } },
    ]),
    claudeLine(sub, 'user', [
      { type: 'tool_result', tool_use_id: 'b1', content: 'private results', is_error: true },
    ]),
    claudeLine(sub, 'user', 'private internal', { isMeta: true }),
    claudeLine(sub, 'assistant', [
      {
        type: 'tool_use',
        name: 'TodoWrite',
        input: {
          todos: [
            { content: 'Write test', status: 'completed' },
            { content: 'Fix parser', status: 'in_progress' },
          ],
        },
      },
    ]),
    claudeLine(sub, 'user', 'Also preserve newlines.'),
    claudeLine(sub, 'assistant', 'Still need to fix the parser.'),
    claudeLine(sub, 'assistant', 'private side task', { isSidechain: true }),
    '{"partial":',
  ])
  const original = readFileSync(file)
  const items = JSON.parse(run(['history', '--json']))
  assert.equal(items.length, 1)
  const { id } = items[0]
  assert.equal(items[0].turns, 2)
  assert.match(run(['preview', id]), /incomplete/)
  assert.match(run(['preview', id]), /In progress\s+- Fix parser/)
  assert.ok(!existsSync(join(home, '.relay-failover')))
  const imported = JSON.parse(run(['import', id, '--json']))
  assert.equal(imported.id, id)
  const { saved } = JSON.parse(run(['resume', id, '--json'], { cwd: sub }))
  assert.equal(saved.auto.reason, 'imported')
  assert.equal(saved.auto.context.turns[0].checks, 'test (failed)')
  assert.match(saved.auto.context.turns[0].user, /Keep the public API/)
  assert.equal(saved.auto.context.turns[1].user, 'Also preserve newlines.')
  assert.match(saved.notes.done, /Write test/)
  assert.equal(saved.notes.next, 'Fix parser')
  assert.doesNotMatch(JSON.stringify(saved), /private|thinking|tool_result|npm test/)
  run(['import', id])
  assert.deepEqual(JSON.parse(run(['resume', id, '--json'])).saved, saved)
  assert.equal(JSON.parse(run(['list', '--json'])).length, 1)
  run(['forget', id])
  assert.deepEqual(readFileSync(file), original)
  assert.equal(JSON.parse(run(['history', '--json']))[0].id, id)
})

test('old and current Codex transcripts retain public messages once, excluding synthetic inputs and tool results', (t) => {
  const { home, work, init, run } = fixture(t)
  init()
  transcript(home, 'codex', 'rollout', [
    meta(work, { git: { branch: 'main', commit_hash: 'a'.repeat(40) } }),
    responseRow('message', {
      role: 'developer',
      content: [{ type: 'input_text', text: 'private developer' }],
    }),
    responseRow('message', {
      role: 'user',
      content: [{ type: 'input_text', text: '<environment_context>private setup' }],
    }),
    responseRow('message', { role: 'user', content: [{ type: 'input_text', text: 'Keep emoji' }] }),
    eventRow('item_completed', {
      item: { type: 'UserMessage', content: [{ type: 'text', text: 'Keep emoji' }] },
    }),
    responseRow('function_call', {
      name: 'update_plan',
      arguments: JSON.stringify({ plan: [{ step: 'Check emoji handling', status: 'pending' }] }),
    }),
    responseRow('function_call', {
      name: 'exec_command',
      call_id: 'exec',
      arguments: JSON.stringify({ cmd: 'npm run check -- private-argument' }),
    }),
    responseRow('function_call_output', {
      call_id: 'exec',
      output: 'Process exited with code 1\nprivate output',
    }),
    responseRow('reasoning', { summary: 'private details' }),
    responseRow('message', {
      role: 'assistant',
      phase: 'analysis',
      content: [{ type: 'output_text', text: 'private chain' }],
    }),
    eventRow('agent_message', { message: 'Added emoji test.' }),
    eventRow('item_completed', {
      item: { type: 'AgentMessage', content: [{ type: 'Text', text: 'Added emoji test.' }] },
    }),
    responseRow('message', {
      role: 'assistant',
      content: [{ type: 'output_text', text: 'Added emoji test.' }],
    }),
    eventRow('task_complete', { last_agent_message: 'Added emoji test.' }),
    eventRow('user_message', { message: 'Now fix trimming.' }),
    eventRow('agent_message', { message: 'Trimming remains.' }),
  ])
  const { id } = JSON.parse(run(['history', '--json']))[0]
  run(['import', id])
  const { saved } = JSON.parse(run(['resume', id, '--json']))
  const context = saved.auto.context
  assert.equal(context.turns.length, 2)
  assert.equal(context.turns[0].reply, 'Added emoji test.')
  assert.equal(context.turns[0].checks, 'check (exit 1)')
  assert.equal(context.turns[1].user, 'Now fix trimming.')
  assert.equal(context.plan[0].text, 'Check emoji handling')
  assert.doesNotMatch(JSON.stringify(saved), /private|output_text|exec_command/)
  transcript(
    home,
    'codex',
    'archived',
    [
      meta(work),
      responseRow('message', {
        role: 'user',
        content: [{ type: 'input_text', text: '# AGENTS.md instructions for private' }],
      }),
      responseRow('message', { role: 'user', content: [{ type: 'input_text', text: 'Old chat 👋' }] }),
      responseRow('message', { role: 'assistant', content: [{ type: 'output_text', text: 'Work so far' }] }),
    ],
    true,
  )
  const archive = JSON.parse(run(['history', '--json'])).find((a: { archived: boolean }) => a.archived)
  assert.equal(archive.goal, 'Old chat 👋')
  assert.match(run(['preview', archive.id]), /Work so far/)
})

test('history rejects foreign, mixed, unscoped and linked sessions and rechecks the branch and source revision', (t) => {
  const { work, home, init, git, run } = fixture(t)
  init()
  const other = join(home, 'work-other'),
    nested = join(work, 'submodule')
  mkdirSync(other)
  mkdirSync(nested)
  mkdirSync(join(nested, '.git'))
  const line = eventRow('user_message', { message: 'do not include' })
  for (const [index, first] of [
    meta(other),
    meta(work, { source: { subagent: {} } }),
    meta(nested),
    meta('relative-path'),
  ].entries())
    transcript(home, 'codex', 'excluded' + index, [first, line])
  transcript(home, 'codex', 'no-cwd', [line])
  transcript(home, 'codex', 'mixed', [
    meta(work),
    line,
    { type: 'turn_context', payload: { cwd: other } },
    line,
  ])
  transcript(home, 'claude', 'foreign', [claudeLine(other, 'user', 'foreign')])
  const outside = join(home, 'outside.jsonl')
  writeFileSync(outside, JSON.stringify(claudeLine(work, 'user', 'linked secret')))
  symlinkSync(outside, join(home, '.claude/projects/example/linked.jsonl'))
  assert.deepEqual(JSON.parse(run(['history', '--json'])), [])
  const path = transcript(home, 'claude', 'ok', [claudeLine(work, 'user', 'correct')])
  const { id } = JSON.parse(run(['history', '--json']))[0]
  git('switch', '-qc', 'different')
  assert.equal(JSON.parse(run(['history', '--json']))[0].compatible, false)
  run(['import', id], { fail: true })
  git('switch', '-q', 'main')
  writeFileSync(path, JSON.stringify(claudeLine(work, 'user', 'replacement task')))
  for (const invalid of [id, '../outside', '/tmp', 'xyz']) run(['import', invalid], { fail: true })
  assert.deepEqual(JSON.parse(run(['list', '--json'])), [])
})

test('native history is opt-in and selected history survives a second handoff', (t) => {
  const { work, home, start, run, dispatch, list, emit, config } = autoFixture(t, '--context')
  transcript(home, 'claude', 'previous', [
    claudeLine(work, 'user', 'Imported private goal'),
    claudeLine(work, 'assistant', 'I added the test.'),
  ])
  assert.deepEqual(start('codex', 'normal'), {})
  run(['install', 'both', '--history'])
  run(['install', 'both', '--history'])
  assert.equal(JSON.parse(readFileSync(config('codex'), 'utf8')).hooks.SessionStart.length, 1)
  const offer = start('codex', 'new')
  assert.match(offer.systemMessage, /older Claude Code/)
  assert.doesNotMatch(JSON.stringify(offer), /private goal|added the test/)
  assert.deepEqual(list(), [])
  const answer = dispatch('codex', 'UserPromptSubmit', { session_id: 'new', prompt: 'yes relay' })
  assert.match(answer.hookSpecificOutput.additionalContext, /Imported private goal/)
  assert.match(answer.hookSpecificOutput.additionalContext, /added the test/)
  emit('codex', 'Stop', { session_id: 'new', last_assistant_message: 'Fixed the parser.' })
  const saved = JSON.parse(run(['resume', '--json'])).saved
  assert.equal(saved.auto.context.origin.client, 'claude')
  assert.equal(saved.auto.context.turns.length, 2)
  assert.equal(saved.auto.context.turns[1].reply, 'Fixed the parser.')
  assert.match(start('claude', 'another').systemMessage, /Codex.*conversation/)
})

test('history skips new and archived files at startup and will not substitute a changed conversation', (t) => {
  const { work, home, start, dispatch, run, list } = autoFixture(t, '--history')
  const source = transcript(home, 'codex', 'older', [
    meta(work),
    eventRow('user_message', { message: 'private goal' }),
  ])
  transcript(home, 'codex', 'archive', [meta(work), eventRow('user_message', { message: 'archived' })], true)
  const after = new Date(Date.now() + 60000)
  utimesSync(source, after, after)
  assert.deepEqual(start('claude', 'new'), {})
  const before = new Date(10000)
  utimesSync(source, before, before)
  assert.match(start('claude', 'stale').systemMessage, /older Codex/)
  writeFileSync(
    source,
    JSON.stringify(meta(work)) + '\n' + JSON.stringify(eventRow('user_message', { message: 'replacement' })),
  )
  utimesSync(source, before, before)
  const blocked = dispatch('claude', 'UserPromptSubmit', { session_id: 'stale', prompt: 'yes relay' })
  assert.equal(blocked.decision, 'block')
  assert.ok(!blocked.hookSpecificOutput)
  assert.deepEqual(list(), [])
  run(['install', 'both', '--context'])
  assert.deepEqual(start('claude', 'off'), {})
  run(['install', 'both', '--history'])
  assert.ok(start('claude', 'decline').systemMessage)
  assert.equal(
    dispatch('claude', 'UserPromptSubmit', { session_id: 'decline', prompt: 'no relay' }).decision,
    'block',
  )
  assert.deepEqual(start('codex', 'later'), {})
  assert.deepEqual(list(), [])
  assert.equal(JSON.parse(run(['history', '--json'])).length, 2)
})

test('oversize tool records, Unicode across chunks and custom profile paths work without saving a preview', (t) => {
  const { home, work, env, init } = fixture(t)
  init()
  const profile = join(home, 'custom')
  const task = 'Goal ' + 'ordinary words '.repeat(540) + 'ending 🌲'
  transcript(profile, 'codex', 'long', [
    meta(work),
    eventRow('user_message', { message: task }),
    responseRow('function_call_output', { output: 'private '.repeat(270000) }),
    eventRow('agent_message', { message: 'Review mobile layout.' }),
  ])
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [entry, ...args], {
      cwd: work,
      env: { ...env, CODEX_HOME: join(profile, '.codex') },
      encoding: 'utf8',
    })
  const [{ id }] = JSON.parse(run('history', '--json'))
  const preview = JSON.parse(run('preview', id, '--json'))
  assert.equal(preview.auto.context.turns[0].user, task)
  assert.equal(preview.auto.context.origin.partial, true)
  assert.match(run('preview', id), /pages. Read preview/)
  assert.match(run('preview', id, '--page', '2'), /ending 🌲/)
  assert.deepEqual(JSON.parse(run('list', '--json')), [])
})

test('sync follows only the accepted pair in open windows, carrying each update once and preserving the timeline', (t) => {
  const { run, dispatch, emit, start, list, config, git } = autoFixture(t, '--sync')
  const a = randomUUID(),
    b = randomUUID()
  const user = (client: string, session_id: string, turn_id: string, prompt: string) =>
    dispatch(client, 'UserPromptSubmit', { session_id, turn_id, prompt }).hookSpecificOutput
      ?.additionalContext
  const stop = (client: string, session_id: string, turn_id: string, last_assistant_message: string) =>
    emit(client, 'Stop', { session_id, turn_id, last_assistant_message })
  assert.equal(user('claude', a, '1', 'Keep Unicode intact'), undefined)
  stop('claude', a, '1', 'First result')
  const first = list()[0]
  assert.match(start('codex', b).systemMessage, /Share saved context/)
  assert.match(user('codex', b, '2', 'yes relay'), /Keep Unicode intact/)
  stop('codex', b, '2', 'Added a test')
  assert.equal(user('codex', b, '3', 'Check newlines'), undefined)
  stop('codex', b, '3', 'Two tests passed')
  const unrelated = randomUUID()
  assert.equal(user('claude', unrelated, '4', 'Private thread'), undefined)
  stop('claude', unrelated, '4', 'Private reply')
  const update = user('claude', a, '5', 'What remains?')
  assert.match(update, /current user message/)
  assert.match(update, /Added a test.*Check newlines.*Two tests passed/s)
  assert.doesNotMatch(update, /Keep Unicode|First result|Private|What remains/)
  stop('claude', a, '5', 'Check timestamps')
  const next = user('codex', b, '6', 'Cover those too')
  assert.match(next, /What remains.*Check timestamps/s)
  assert.doesNotMatch(next, /Added a test|Two tests passed|Private/)
  emit('codex', 'PostModelRequest', {
    session_id: b,
    turn_id: '6',
    status: 'failed',
    error: 'usage_limit_reached',
  })
  const chat = JSON.parse(run(['chat', first.thread, '--json']))
  assert.equal(chat.id, first.thread)
  const chats = JSON.parse(run(['chat', '--list', '--json']))
  assert.equal(chats.length, 2)
  assert.equal(chats[0].id, first.thread)
  assert.equal(chats[0].goal, 'Keep Unicode intact')
  assert.equal(chat.checkpoint, list()[0].id)
  assert.deepEqual(
    chat.messages.map((m: { role: string; text: string }) => [m.role, m.text]),
    [
      ['user', 'Keep Unicode intact'],
      ['claude', 'First result'],
      ['codex', 'Added a test'],
      ['user', 'Check newlines'],
      ['codex', 'Two tests passed'],
      ['user', 'What remains?'],
      ['claude', 'Check timestamps'],
      ['user', 'Cover those too'],
      ['relay', 'codex · usage limit'],
    ],
  )
  assert.equal(run(['chat', chat.checkpoint]), run(['chat']))
  assert.match(run(['chat']), /You\nKeep Unicode intact\n\nClaude Code\nFirst result\n\nCodex\nAdded a test/)
  const raw = run(['resume', '--json'])
  assert.ok(!raw.includes(a) && !raw.includes(b))
  git('switch', '-qc', 'different')
  assert.match(run(['chat', first.thread], { fail: true }), /No matching/)
  assert.equal(user('claude', a, '7', 'Separate branch'), undefined)
  stop('claude', a, '7', 'No sharing')
  git('switch', '-q', 'main')
  run(['install', 'both', '--context'])
  assert.equal(user('claude', a, '8', 'Continue independently'), undefined)
  assert.notEqual(list()[0].thread, first.thread)
  assert.equal(JSON.parse(run(['chat', first.thread, '--json'])).checkpoint, chat.checkpoint)
  for (const client of ['claude', 'codex']) {
    const hooks = JSON.parse(readFileSync(config(client), 'utf8')).hooks
    assert.equal(hooks.UserPromptSubmit.length, 1)
    assert.doesNotMatch(JSON.stringify(hooks), /--sync/)
  }
})

test('native links reject archives, mismatched IDs, links to other profiles and changed branches', (t) => {
  const { run, home, work, env, git } = autoFixture(t, '--history')
  const script = new URL('../skills/relay/scripts/history.mjs', import.meta.url)
  const id = randomUUID()
  const filename = 'rollout-2025-08-15T04-00-00-' + id
  const rows = [meta(work, { id }), eventRow('user_message', { message: 'Preserve the API' })]
  const lookup = (checkpoint: string, custom = {}) =>
    spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        'import {resumeSession} from ' +
          JSON.stringify(script.href) +
          '; console.log(resumeSession("codex",process.argv[1])??"")',
        checkpoint,
      ],
      { env: { ...env, ...custom }, cwd: work, encoding: 'utf8' },
    )
  const archive = transcript(home, 'codex', filename, rows, true)
  const pick = () => JSON.parse(run(['import', JSON.parse(run(['history', '--json']))[0].id, '--json'])).id
  const archived = pick()
  rmSync(archive)
  const mismatch = transcript(home, 'codex', filename, [meta(work, { id: randomUUID() }), ...rows.slice(1)])
  const wrong = pick()
  rmSync(mismatch)
  const regular = transcript(home, 'codex', filename, rows)
  const selected = pick()
  assert.equal(lookup(selected).stdout.trim(), id)
  assert.equal(lookup(archived).stdout.trim(), '')
  assert.equal(lookup(wrong).stdout.trim(), '')
  const other = join(home, 'other-profile')
  const elsewhere = transcript(other, 'codex', filename, rows)
  assert.equal(lookup(selected, { CODEX_HOME: join(other, '.codex') }).stdout.trim(), '')
  rmSync(regular)
  symlinkSync(elsewhere, regular)
  assert.match(lookup(selected).stderr, /could not find the linked chat/)
  git('switch', '-qc', 'other')
  assert.match(lookup(selected).stderr, /Branch changed/)
})

test('an installed skill sets up its peer, preserves independent discovery cutoffs and can remove both', (t) => {
  const { run, home, work, claude, codex } = fixture(t)
  const a = join(claude, 'scripts/relay.mjs')
  const b = join(codex, 'scripts/relay.mjs')
  const full = ['install', 'both', '--history', '--sync', '--shell', 'zsh']
  const doctor = (cli: string) => JSON.parse(run(['doctor', '--json'], { cli })).clients
  run(['install', 'codex', '--history'])
  const original = readFileSync(join(codex, '.relay-install'), 'utf8')
  const files = readdirSync(home, { recursive: true })
  run([...full, '--dry-run'], { cli: b })
  assert.deepEqual(readdirSync(home, { recursive: true }), files)
  assert.equal(doctor(b)[0].skill, 'missing')
  run(full, { cli: b })
  assert.equal(readFileSync(join(codex, '.relay-install'), 'utf8'), original)
  assert.notEqual(readFileSync(join(claude, '.relay-install'), 'utf8'), original)
  for (const profile of doctor(a)) {
    assert.equal(profile.skill, 'current')
    assert.equal(profile.hooks, 'sync')
    assert.equal(profile.history, true)
    assert.deepEqual(profile.shells, { zsh: 'configured', bash: 'off' })
  }
  run(['install', 'both', '--context'], { cli: a })
  assert.equal(doctor(b)[0].hooks, 'context')
  assert.equal(doctor(b)[1].history, false)
  run(['install', 'both', '--project', '--autosave'], { cli: a })
  const local = JSON.parse(run(['doctor', '--project', '--json'], { cli: b }))
  assert.equal(local.scope, 'project')
  assert.equal(local.clients[1].hooks, 'autosave')
  assert.deepEqual(local.clients[1].shells, {})
  assert.equal(doctor(a)[1].hooks, 'context')
  run(['uninstall', 'both'], { cli: a })
  assert.ok(!existsSync(claude) && !existsSync(codex))
  const project = join(work, '.agents', 'skills', 'relay', 'scripts', 'relay.mjs')
  assert.equal(doctor(project)[1].skill, 'missing')
  run(['uninstall', 'both', '--project'], { cli: project })
  assert.equal(existsSync(project), false)
})

test('doctor reports incomplete or changed configuration without disclosing values or modifying files', (t) => {
  const { home, run, work } = fixture(t)
  assert.equal(JSON.parse(run(['doctor', '--json'])).clients[0].hooks, 'off')
  assert.deepEqual(readdirSync(home), ['work'])
  run(['install', 'both', '--context', '--shell', 'bash'])
  const settings = join(home, '.claude/settings.json')
  const hooks = JSON.parse(readFileSync(settings, 'utf8'))
  delete hooks.hooks.Stop
  hooks.env = { OTHER: 'neverprintthis' }
  const incomplete = JSON.stringify(hooks)
  writeFileSync(settings, incomplete)
  const rc = join(home, '.bashrc')
  const modified = readFileSync(rc, 'utf8').replace('function codex', 'function neverprintthis')
  writeFileSync(rc, modified)
  writeFileSync(join(home, '.codex/hooks.json'), '{invalid:neverprintthis')
  transcript(home, 'claude', 'prior', [claudeLine(work, 'user', 'neverprintthis')])
  const before = readdirSync(home, { recursive: true })
  for (const args of [['doctor'], ['doctor', '--json']]) assert.doesNotMatch(run(args), /neverprintthis/)
  const report = JSON.parse(run(['doctor', '--json']))
  assert.equal(report.clients[0].hooks, 'needs review')
  assert.equal(report.clients[0].shells.bash, 'configured')
  assert.equal(report.clients[1].hooks, 'needs review')
  assert.equal(report.clients[1].shells.bash, 'needs review')
  assert.equal(readFileSync(settings, 'utf8'), incomplete)
  assert.equal(readFileSync(rc, 'utf8'), modified)
  assert.deepEqual(readdirSync(home, { recursive: true }), before)
})

test('a bare skill resume keeps the selected manual note ID when the receiving turn checkpoints itself', (t) => {
  const { run, list, dispatch } = autoFixture(t, '--sync')
  const { id } = JSON.parse(run(['save', '--goal', 'Keep original task', '--json']))
  const response = dispatch('codex', 'UserPromptSubmit', { prompt: '$relay resume' })
  assert.notEqual(list()[0].id, id)
  assert.ok(response.hookSpecificOutput.additionalContext.includes('resume ' + id))
  assert.doesNotMatch(JSON.stringify(response), /Keep original task/)
})

test('the public installer ships only the allowlisted skill and enables both clients from any directory', (t) => {
  const { home, work, env } = fixture(t)
  const dist = join(home, 'Public installer')
  const stage = join(import.meta.dirname, '..', 'scripts', 'stage-installer.mjs')
  execFileSync(process.execPath, [stage, dist], { cwd: work, env })
  assert.deepEqual(readdirSync(dist).sort(), ['README.md', 'package.json', 'scripts', 'skills'])
  assert.deepEqual(readdirSync(join(dist, 'scripts')), ['one-command.mjs'])
  assert.deepEqual(
    readdirSync(join(dist, 'skills/relay'), { recursive: true }).sort(),
    readdirSync(join(import.meta.dirname, '../skills/relay'), { recursive: true }).sort(),
  )
  const pkg = JSON.parse(readFileSync(join(dist, 'package.json'), 'utf8'))
  assert.equal(pkg.scripts, undefined)
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.name, 'relaygo')
  assert.equal(pkg.publishConfig.access, 'public')
  assert.deepEqual(Object.keys(pkg.bin), [pkg.name])
  assert.equal(pkg.private, undefined)
  const installer = join(dist, pkg.bin[pkg.name])
  const launch = (args: string[], shell: string) =>
    execFileSync(process.execPath, [installer, ...args], {
      cwd: work,
      env: { ...env, SHELL: '/bin/' + shell },
      encoding: 'utf8',
    })
  const before = readdirSync(home)
  assert.match(launch(['--dry-run'], 'bash'), /Would install/)
  assert.match(launch(['--help'], 'zsh'), /setup/)
  assert.deepEqual(readdirSync(home), before)
  for (const shell of ['bash', 'zsh']) {
    launch([], shell)
    const rc = join(home, '.' + shell + 'rc')
    const initial = readFileSync(rc, 'utf8')
    assert.ok(!initial.includes(dist))
    launch([], shell)
    assert.equal(readFileSync(rc, 'utf8'), initial)
    const result = JSON.parse(launch(['doctor', '--json'], shell))
    assert.equal(result.clients.length, 2)
    for (const client of result.clients) {
      assert.equal(client.skill, 'current')
      assert.equal(client.history, true)
      assert.equal(client.hooks, 'sync')
      assert.equal(client.shells[shell], 'configured')
    }
    launch(['uninstall'], shell)
    assert.equal(readFileSync(rc, 'utf8'), '')
    assert.deepEqual(readdirSync(work), [])
  }
  assert.match(launch([], 'fish'), /in-client prompts only/)
  const result = JSON.parse(launch(['doctor', '--json'], 'fish'))
  assert.equal(result.clients[0].hooks, 'sync')
  assert.equal(result.clients[1].history, true)
  assert.deepEqual(result.clients[0].shells, { zsh: 'off', bash: 'off' })
  launch(['--shell', 'bash'], 'fish')
  assert.equal(JSON.parse(launch(['doctor', '--json'], 'fish')).clients[0].shells.bash, 'configured')
  rmSync(dist, { recursive: true })
  const local = join(home, '.agents/skills/relay/scripts/relay.mjs')
  assert.match(
    execFileSync(process.execPath, [local, 'doctor'], { cwd: work, env, encoding: 'utf8' }),
    /hooks sync/,
  )
})
