/**
 * Default-guard decision: which effort-less calls may take the vendor default instead of the
 * wire's off-equivalent (issue #2). Pi-ai always emits a thinking parameter for reasoning models,
 * so an effort-less call to a forced-thinking ladder (no `off` key) becomes `thinking: {type:
 * disabled}` / `enable_thinking: false` -- a guaranteed 400 on upstreams that cannot switch
 * thinking off. Rewriting exactly that class into the ladder's vendor default produces bytes
 * identical to the user picking the level by hand, a request class that already works.
 */

import type { ReasoningEfforts, ThinkingLevel } from './knowledge.js'

export interface GuardInput {
  declared: ReasoningEfforts | false | undefined
  vendorDefault?: ThinkingLevel
  profileDefault?: string
  requested?: string
}

export function resolveGuardEffort(input: GuardInput): string | undefined {
  if (input.requested !== undefined) return undefined
  const declared = input.declared
  if (declared === undefined || declared === false) return undefined
  if ('off' in declared) return undefined
  if (input.profileDefault !== undefined) return undefined
  const fallback = input.vendorDefault
  if (fallback === undefined || !(fallback in declared)) return undefined
  return fallback
}
