import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import type { ChatCompletion } from 'openai/resources/chat/completions'
import type { Payload } from './translate.js'

export interface Providers {
  primary(path: string, raw: string, headers: Headers, signal: AbortSignal): Promise<Response>
  fallback?: (body: Payload, signal: AbortSignal) => Promise<ChatCompletion>
}

export function providers(key: string, fallbackKey?: string, transport?: typeof fetch): Providers {
  const options = {
    maxRetries: 0,
    timeout: 300_000,
    logLevel: 'off' as const,
    fetchOptions: { redirect: 'error' as const },
    fetch: transport,
  }
  const primary = new Anthropic({
    ...options,
    apiKey: key,
    authToken: null,
    baseURL: 'https://api.anthropic.com',
  })
  const secondary = fallbackKey
    ? new OpenAI({ ...options, apiKey: fallbackKey, baseURL: 'https://api.openai.com/v1' })
    : null
  return {
    async primary(path, raw, headers, signal) {
      const pass = new Headers({ 'content-type': 'application/json' })
      for (const key of [
        'anthropic-version',
        'anthropic-beta',
        'user-agent',
        'x-app',
        'x-claude-code-session-id',
      ]) {
        if (headers.has(key)) pass.set(key, headers.get(key)!)
      }
      try {
        return await primary.post(path, { body: raw, headers: pass, signal }).asResponse()
      } catch (e) {
        if (!(e instanceof Anthropic.APIError && e.status)) throw e
        return Response.json(
          e.error ?? { type: 'error', error: { type: 'api_error', message: 'Anthropic request failed' } },
          { status: e.status, headers: e.headers },
        )
      }
    },
    fallback: secondary ? (body, signal) => secondary.chat.completions.create(body, { signal }) : undefined,
  }
}
