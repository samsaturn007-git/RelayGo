import { spawn, type SpawnOptions } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// Bare mode isolates the gateway from normal Claude credentials and settings.
// Only grant --add-dir access to an ephemeral copy of the bundled skill.
export function launchClaude(base: string, agent: string, args: string[] = [], options: SpawnOptions = {}) {
  const env = { ...(options.env ?? process.env) }
  for (const key of Object.keys(env)) {
    if (/^(ANTHROPIC_|OPENAI_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN)/i.test(key)) delete env[key]
  }
  env.ANTHROPIC_BASE_URL = base
  env.ANTHROPIC_API_KEY = agent
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'

  const temp = mkdtempSync(join(tmpdir(), 'relay-claude-'))
  const cleanup = () => rmSync(temp, { recursive: true, force: true })
  try {
    cpSync(join(import.meta.dirname, '..', 'skills', 'relay'), join(temp, '.claude', 'skills', 'relay'), {
      recursive: true,
    })
    const child = spawn('claude', ['--bare', '--add-dir', temp, ...args], {
      stdio: 'inherit',
      ...options,
      env,
    })
    child.once('close', cleanup)
    return child
  } catch (error) {
    cleanup()
    throw error
  }
}
