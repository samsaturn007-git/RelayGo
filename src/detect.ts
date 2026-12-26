import type { Usage } from './model.js'
export { detect } from '../skills/relay/scripts/detect.mjs'

// Standard rates per million tokens. Keep unknown rates distinct from free usage.
const rates: Record<string, [number, number, number]> = {
  'claude-sonnet-5-6': [2, 10, 0.1],
  'claude-opus-5-6': [4, 20, 0.2],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-opus-5-5': [4, 20, 0.2],
  'gpt-5.4-mini': [0.75, 4.5, 0.075],
  'gpt-5.4': [2.5, 15, 0.25],
}
interface TokenCounts {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  cache_creation?: { ephemeral_1h_input_tokens?: number }
  prompt_tokens?: number
  completion_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number }
}
export function usage(model: string, data: TokenCounts = {}): Usage {
  const cached = data.prompt_tokens_details?.cached_tokens ?? data.cache_read_input_tokens ?? 0
  const write = data.cache_creation_input_tokens ?? 0
  const longWrite = data.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const fresh = data.input_tokens ?? (data.prompt_tokens ?? cached) - cached
  const output = data.output_tokens ?? data.completion_tokens ?? 0
  const key = model.replace(/-\d{4}-?\d{2}-?\d{2}$/, '').replace(/^(claude-\w+-\d)\./, '$1-')
  const rate = Object.hasOwn(rates, key) ? rates[key] : undefined
  let cost = null
  if (rate && (data.output_tokens != null || data.completion_tokens != null)) {
    cost =
      ((fresh + 1.25 * (write - longWrite) + 2 * longWrite) * rate[0] + output * rate[1] + cached * rate[2]) /
      1e6
  }
  return { input: fresh + cached + write, output, cost }
}
