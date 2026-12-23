import { THINKING_LEVELS, type ReasoningEfforts, type ThinkingLevel } from '../knowledge.js'

export const LEVEL_ORDER: readonly ThinkingLevel[] = THINKING_LEVELS

export type DraftLevels = Record<ThinkingLevel, { on: boolean; wire: string }>

export type EffortIntent = ReasoningEfforts | false | undefined

export function draftFrom(efforts: EffortIntent): DraftLevels {
  const draft = {} as DraftLevels
  for (const level of LEVEL_ORDER) {
    if (efforts === undefined) {
      draft[level] = { on: false, wire: '' }
      continue
    }
    if (efforts === false) {
      draft[level] = level === 'off' ? { on: true, wire: '' } : { on: false, wire: '' }
      continue
    }
    const wire = efforts[level]
    draft[level] = {
      on: wire !== undefined,
      wire: wire === null ? '' : typeof wire === 'string' ? wire : '',
    }
  }
  return draft
}

export function buildIntent(draft: DraftLevels): EffortIntent {
  let off = false
  let thinking = false
  const out: ReasoningEfforts = {}
  for (const level of LEVEL_ORDER) {
    const cell = draft[level]
    if (!cell.on) continue
    if (level === 'off') {
      off = true
      const wire = cell.wire.trim()
      out.off = wire.length === 0 ? null : wire
      continue
    }
    thinking = true
    // A level switched on without a spelling defaults to its own name — the
    // convention every OpenAI-compatible endpoint follows.
    const wire = cell.wire.trim()
    out[level] = wire.length === 0 ? level : wire
  }
  if (thinking) return out
  return off ? false : undefined
}

export function sameEfforts(a: EffortIntent, b: EffortIntent): boolean {
  if (a === b) return true
  if (a === false || a === undefined || b === false || b === undefined) return false
  const aKeys = LEVEL_ORDER.filter(level => a[level] !== undefined)
  const bKeys = LEVEL_ORDER.filter(level => b[level] !== undefined)
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every(level => a[level] === b[level])
}
