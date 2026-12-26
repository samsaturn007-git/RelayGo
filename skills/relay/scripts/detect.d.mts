export function detect(
  stop: string | null,
  reply: string,
  usedTools?: boolean,
): 'API stop' | 'Text match' | null
