import { describe, expect, it } from 'vitest'
import {
  isHonoured,
  modelWireFamily,
  modelWireHint,
  planKeys,
  protocolFit,
  readRoutePlans,
  recordRoutePlan,
  resetRoutePlans,
  wireOf,
  type KeyCandidate,
} from '../src/key-route-core.js'

const openaiKey: KeyCandidate = { ref: 'OPENAI', value: 'sk-openai' }
const chatKey: KeyCandidate = { ref: 'CHAT', value: 'sk-chat', protocol: 'openai-completions' }
const responsesKey: KeyCandidate = { ref: 'RESP', value: 'sk-resp', protocol: 'openai-responses' }
const anthropicKey: KeyCandidate = {
  ref: 'ANTHROPIC',
  value: 'sk-anthropic',
  protocol: 'anthropic-messages',
  endpoint: 'https://api.example.com/anthropic',
}
const barePin: KeyCandidate = { ref: 'BARE', value: 'sk-bare', protocol: 'anthropic-messages' }
/** An unpinned key whose provider addressed the Anthropic family. */
const autoKey: KeyCandidate = {
  ref: 'AUTO',
  value: 'sk-auto',
  endpoints: {
    anthropic: 'https://relay.example.com/anthropic',
  },
}

describe('modelWireFamily', () => {
  it('reads the vendor from a prefixed or bare id', () => {
    expect(modelWireFamily('anthropic/claude-opus-5.5')).toBe('anthropic')
    expect(modelWireFamily('claude-sonnet-5.5')).toBe('anthropic')
    expect(modelWireFamily('gpt-6.1-sol')).toBe('openai')
    expect(modelWireFamily('o3-mini')).toBe('openai')
    expect(modelWireFamily('openai/codex-1')).toBe('openai')
  })

  it('leaves gemini and gemma ids with no family of their own', () => {
    // There is no native Gemini wire any more: those models run wherever the
    // route runs them (an OpenAI-compatible gateway most often), so their id
    // claims no family.
    expect(modelWireFamily('gemini-2.5-flash')).toBeUndefined()
    expect(modelWireFamily('gemini-3-pro-preview')).toBeUndefined()
    expect(modelWireFamily('google/gemini-2.5-pro')).toBeUndefined()
    expect(modelWireFamily('gemma-4-31b-it')).toBeUndefined()
    // A look-alike token inside another word is not a family claim.
    expect(modelWireFamily('xgemini-pro')).toBeUndefined()
  })

  it('leaves a relay id that names no vendor unknown', () => {
    expect(modelWireFamily('tierflow_pro')).toBeUndefined()
    expect(modelWireFamily('deepseek-v4.1')).toBeUndefined()
    expect(modelWireFamily(undefined)).toBeUndefined()
  })

  it('hints a concrete wire for the single-wire family', () => {
    expect(modelWireHint('claude-sonnet-5.5')).toBe('anthropic-messages')
    // The OpenAI family has two wires, so no id can single one out — and a
    // gemini id names no family at all.
    expect(modelWireHint('gemini-2.5-flash')).toBeUndefined()
    expect(modelWireHint('gpt-6.1-sol')).toBeUndefined()
  })
})

describe('wireOf and isHonoured', () => {
  it('keeps the route wire for an unpinned key', () => {
    expect(wireOf(openaiKey, 'openai-completions')).toBe('openai-completions')
    expect(isHonoured(openaiKey, 'openai-completions')).toBe(true)
  })

  it('honours a same-family pin on the route address', () => {
    expect(wireOf(responsesKey, 'openai-completions')).toBe('openai-responses')
    expect(isHonoured(responsesKey, 'openai-completions')).toBe(true)
  })

  it('honours a cross-family pin only when it carries its own endpoint', () => {
    expect(wireOf(anthropicKey, 'openai-completions')).toBe('anthropic-messages')
    expect(isHonoured(anthropicKey, 'openai-completions')).toBe(true)
    // The route base URL owns the route family's paths: an OpenAI body sent
    // there is rejected before the model runs, so the pin cannot be honoured.
    expect(wireOf(barePin, 'openai-completions')).toBe('openai-completions')
    expect(isHonoured(barePin, 'openai-completions')).toBe(false)
  })

})

describe('automatic wire resolution (no pin)', () => {
  it('sends a claude model through the anthropic address and leaves gemini ids on the route wire', () => {
    expect(wireOf(autoKey, 'openai-completions', 'claude-sonnet-5.5')).toBe('anthropic-messages')
    // No native Gemini wire exists: those models ride the route wire like
    // any other id that claims no family.
    expect(wireOf(autoKey, 'openai-completions', 'google/gemini-2.5-pro')).toBe('openai-completions')
  })

  it('keeps the route wire for models of the route family and ids that name none', () => {
    expect(wireOf(autoKey, 'openai-completions', 'gpt-6.1-sol')).toBe('openai-completions')
    expect(wireOf(autoKey, 'openai-completions', 'tierflow_pro')).toBe('openai-completions')
    expect(wireOf(autoKey, 'openai-completions', undefined)).toBe('openai-completions')
  })

  it('falls back to the route wire when the model family has no address', () => {
    expect(wireOf(openaiKey, 'openai-completions', 'claude-sonnet-5.5')).toBe('openai-completions')
  })

  it('resolves the openai family to Chat Completions when the route speaks another family', () => {
    const onAnthropicRoute: KeyCandidate = { ...autoKey, endpoints: { openai: 'https://relay.example.com/v1' } }
    expect(wireOf(onAnthropicRoute, 'anthropic-messages', 'gpt-6.1-sol')).toBe('openai-completions')
  })

  it('ranks the automatic resolution as native for the model it names', () => {
    expect(protocolFit(autoKey, 'openai-completions', 'claude-sonnet-5.5')).toBe(0)
  })

  it('is honoured whatever it resolves to: the resolution always dispatches', () => {
    expect(isHonoured(autoKey, 'openai-completions')).toBe(true)
  })

  it('plans an automatic key ahead for the model family it can serve natively', () => {
    const plan = planKeys([chatKey, autoKey], { api: 'openai-completions', model: 'claude-sonnet-5.5' })
    expect(plan.ordered.map(key => key.ref)).toEqual(['AUTO', 'CHAT'])
    expect(plan.wire).toBe('anthropic-messages')
  })
})

describe('protocolFit', () => {
  it('ranks the route wire as native and the model wire as native', () => {
    expect(protocolFit(chatKey, 'openai-completions', 'gpt-6.1-sol')).toBe(0)
    expect(protocolFit(anthropicKey, 'openai-completions', 'claude-sonnet-5.5')).toBe(0)
  })

  it('ranks a same-family protocol switch as one translation', () => {
    expect(protocolFit(responsesKey, 'openai-completions', 'gpt-6.1-sol')).toBe(1)
  })

  it('ranks another family last', () => {
    expect(protocolFit(anthropicKey, 'openai-completions', 'gpt-6.1-sol')).toBe(2)
    expect(protocolFit(chatKey, 'openai-completions', 'claude-sonnet-5.5')).toBe(2)
  })
})

describe('planKeys', () => {
  it('keeps the resolver order when every key is equally fitted', () => {
    const plan = planKeys([openaiKey, chatKey], { api: 'openai-completions', model: 'tierflow_pro' })
    expect(plan.ordered.map(key => key.ref)).toEqual(['OPENAI', 'CHAT'])
    expect(plan.wire).toBe('openai-completions')
    expect(plan.pool.map(key => key.ref)).toEqual(['OPENAI', 'CHAT'])
    expect(plan.aside).toEqual([])
  })

  it('tries the key on the model wire first and keeps the other wire for later', () => {
    const plan = planKeys([openaiKey, anthropicKey], { api: 'openai-completions', model: 'claude-sonnet-5.5' })
    expect(plan.ordered.map(key => key.ref)).toEqual(['ANTHROPIC', 'OPENAI'])
    expect(plan.pool.map(key => key.ref)).toEqual(['ANTHROPIC'])
    expect(plan.aside.map(key => key.ref)).toEqual(['OPENAI'])
    expect(plan.wire).toBe('anthropic-messages')
    expect(plan.entries[0]?.fit).toBe(0)
    expect(plan.entries[1]?.fit).toBe(2)
  })

  it('drains the starting wire before a better-fitted other wire', () => {
    // Both OpenAI-format keys share the starting wire; the Anthropic key would
    // need a translated round trip, so it is appended after them.
    const plan = planKeys([openaiKey, chatKey, anthropicKey], {
      api: 'openai-completions',
      model: 'tierflow_pro',
    })
    expect(plan.ordered.map(key => key.ref)).toEqual(['OPENAI', 'CHAT', 'ANTHROPIC'])
    expect(plan.pool.map(key => key.ref)).toEqual(['OPENAI', 'CHAT'])
    expect(plan.aside.map(key => key.ref)).toEqual(['ANTHROPIC'])
  })

  it('puts a same-family wire switch behind the pool too', () => {
    // Responses differs from the route's wire: its body shape differs, so it is
    // not drained as "the same attempt"; it follows the pool.
    const plan = planKeys([openaiKey, chatKey, responsesKey], {
      api: 'openai-completions',
      model: 'gpt-6.1-sol',
    })
    expect(plan.pool.map(key => key.ref)).toEqual(['OPENAI', 'CHAT'])
    expect(plan.aside.map(key => key.ref)).toEqual(['RESP'])
    expect(plan.ordered.map(key => key.ref)).toEqual(['OPENAI', 'CHAT', 'RESP'])
  })

  it('demotes a pin it cannot honour below a key it can', () => {
    const plan = planKeys([barePin, chatKey], { api: 'openai-completions', model: 'tierflow_pro' })
    expect(plan.ordered.map(key => key.ref)).toEqual(['CHAT', 'BARE'])
    expect(plan.entries[1]?.honoured).toBe(false)
    expect(plan.entries[1]?.wire).toBe('openai-completions')
  })

  it('returns an idle plan for an empty candidate list', () => {
    const plan = planKeys([], { api: 'openai-completions' })
    expect(plan.ordered).toEqual([])
    expect(plan.wire).toBeUndefined()
  })
})

describe('route plan trace', () => {
  it('records what a plan decided without recording the secret', () => {
    resetRoutePlans()
    const plan = planKeys([chatKey, anthropicKey], { api: 'openai-completions', model: 'claude-sonnet-5.5' })
    recordRoutePlan('beta', plan, { model: 'claude-sonnet-5.5', now: 1_000 })
    const [trace] = readRoutePlans()
    expect(trace?.route).toBe('beta')
    expect(trace?.wire).toBe('anthropic-messages')
    expect(trace?.keys.map(entry => entry.ref)).toEqual(['ANTHROPIC', 'CHAT'])
    expect(JSON.stringify(trace)).not.toContain('sk-')
    resetRoutePlans()
  })

  it('keeps only the most recent plans, newest last', () => {
    resetRoutePlans()
    const plan = planKeys([chatKey], { api: 'openai-completions' })
    for (let index = 0; index < 20; index += 1) recordRoutePlan(`route-${index}`, plan)
    const traces = readRoutePlans(2)
    expect(traces.map(trace => trace.route)).toEqual(['route-18', 'route-19'])
    resetRoutePlans()
  })
})
