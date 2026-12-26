import { z } from 'zod'

export const policySchema = z.strictObject({
  order: z
    .array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/))
    .max(8)
    .refine((list) => new Set(list).size === list.length, 'Duplicate model'),
  blocked: z.array(z.enum(['anthropic', 'openai'])).max(2),
  expiry: z.int().min(15).max(600),
})
export type Policy = z.infer<typeof policySchema>
export const defaults: Policy = { order: ['gpt-5.4-mini', 'gpt-5.4'], blocked: [], expiry: 120 }
export type Reason = 'API stop' | 'Text match'
export type Outcome =
  | 'Passed'
  | 'Pending'
  | 'Approved'
  | 'Switched'
  | 'Declined'
  | 'Expired'
  | 'Blocked'
  | 'Failed'
  | 'Cancelled'
  | 'Unavailable'
  | 'Refused'
  | 'Unsupported'
export interface Usage {
  input: number
  output: number
  cost: number | null
}
export interface Turn {
  id: string
  time: number
  model: string
  reason: Reason | null
  outcome: Outcome
  target: string | null
  primary: Usage
  fallback: Usage | null
  detail: string
}
export interface Prompt {
  id: string
  model: string
  reason: Reason
  choices: string[]
  expires: number
  messages: number
  tools: number
  bytes: number
}
export interface Summary {
  count: number
  refusals: number
  switched: number
  cost: number
  unpriced: number
}
export interface Snapshot {
  demo: boolean
  project: string
  policy: Policy
  primary: string
  ready: boolean
  pending: Prompt[]
  summary: Summary
  series: Summary[]
  rows: Turn[]
  total: number
}
