import type { ReasoningEfforts } from '../knowledge.js'

export type DefaultWireRisk =
  | 'thinking-disabled'
  /** `enable_thinking: false` -- rejected only where the upstream requires thinking on. */
  | 'enable-thinking-false'

export function defaultWireRisk(
  declared: ReasoningEfforts | false | undefined,
  thinkingFormat: string | undefined,
): DefaultWireRisk | undefined {
  if (declared === undefined || declared === false) return undefined
  if ('off' in declared) return undefined
  if (thinkingFormat === 'zai' || thinkingFormat === 'deepseek') return 'thinking-disabled'
  if (thinkingFormat === 'qwen') return 'enable-thinking-false'
  return undefined
}
