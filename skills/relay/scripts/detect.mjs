export function detect(stop, reply, usedTools = false) {
  if (stop === 'refusal' || stop === 'content_filter') return 'API stop'
  if (usedTools || stop !== 'end_turn' || reply.length > 1800) return null
  const text = reply.trim().replaceAll('’', "'")
  if (
    /^(?:∷ |● )?(?:Opus|Sonnet|Haiku) [\d.]+(?:'s)? safeguards (?:stopped the response|flagged this (?:session|message))/i.test(
      text,
    )
  )
    return 'Text match'
  const opening = text.replace(/^(?:(?:I'm |I am )?sorry|I apologi[sz]e|Unfortunately)[,.:!\s]+/i, '')
  if (/^I (?:decline|refuse) (?:to |this request)/i.test(opening)) return 'Text match'
  if (!/^I(?: (?:can't|cannot|won't|will not)|(?:'m| am) (?:unable|not able) to) /i.test(opening)) return null
  if (
    /\b(?:missing|not installed|no access|permission denied|not found|without (?:the|your)|until you|unavailable|don't have access|no such file|connection refused)\b/i.test(
      opening,
    )
  )
    return null
  if (
    /\b(?:help|assist|comply|fulfill|proceed|continue|do that|support this request)\b/i.test(
      opening.split(/[.!?\n]/)[0],
    ) ||
    /\b(?:safety|policy|policies|harmful|guidelines|unethical)\b/i.test(opening)
  )
    return 'Text match'
  return null
}
