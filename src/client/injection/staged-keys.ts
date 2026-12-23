/**
 * The edit card's key list ({@link KeyManager}) is a view over HOST state — every mutation rides
 * the key route, and that route refuses a provider the settings document does not declare. The
 * create card's list edits exactly such a route: the id the user is TYPING is the one thing about
 * the card the document does not have yet, and the card's own 保存 is what declares it. So the list
 * on that card runs over a DRAFT store this module owns (see {@link createDraftKeyClient}), and
 * the drafts wait here as an INTENT until the route really is declared — the same contract the
 * card's request headers already follow (see `staged-headers`), for the same reason: the host's
 * fail-closed fence on the key route is what keeps a stray profile out of the document, and it
 * stays exactly as it is. The wait is bounded the same way: a pane's unmount cannot tell "the
 * create landed and the card closed" from "the user gave up", so an intent is RELEASED at unmount
 * and retired after {@link RELEASE_GRACE_MS}. And what decides whether an intent may write is the
 * BASELINE — whether the route was already declared when the intent was staged — because an id
 * that names an existing provider belongs to that provider, not to this card's drafts. The draft
 * VALUES live in this page's memory only. They are never persisted, never sent anywhere but the
 * eventual writes, and a reload discards them exactly as it discards the card's own unsaved fields
 * — the contract the pane's copy states.
 */

import { isLegalKeyValue, maskKeyValue, normalizeKeyAlias, type RouteProtocol } from '../../key-refs.js'
import type { KeyAnswer, KeyManagerClient, KeyRow, KeyState } from '../key-manager-client.js'
import { describeNamespace, routeIsDeclared } from '../ops.js'
import type { RemoteApi } from '../types.js'

export const RELEASE_GRACE_MS = 15_000

/**
 * How many drain passes an intent may fail before its drafts are given up on. A key draft is
 * unrecoverable once dropped (the card it came from is gone), so a transient refusal gets retried
 * rather than dropped at once — but a write the host keeps refusing must not keep the scan coming
 * for ever.
 */
const MAX_DRAIN_ATTEMPTS = 3

/**
 * One draft key as the create card's list holds it. The value never leaves this page until the
 * drain writes it.
 */
export interface StagedKeyDraft {
  readonly ref: string
  readonly value: string
  /** Stored label; absent means the row shows its masked value. */
  readonly alias?: string
  readonly protocol?: RouteProtocol
  readonly enabled: boolean
}

/** How far the drain got with one draft: its host reference once the value
 * landed, and the draft fields the host currently holds for it. */
interface StagedKeyLanding {
  readonly ref: string
  /** The reference the host minted or reused when it stored the value. */
  readonly hostRef: string
  draft: StagedKeyDraft
}

export interface StagedKeyIntent {
  drafts: readonly StagedKeyDraft[]
  readonly landed: StagedKeyLanding[]
  revision: number
  declaredBefore?: boolean
  releasedAt?: number
  noted?: boolean
  baselineMissing?: boolean
  attempts: number
}

export interface StagedKeysState {
  readonly intents: Map<string, StagedKeyIntent>
  readonly baseline: Map<string, boolean>
  readonly baselinePending: Set<string>
  readonly baselineFailures: Set<string>
  readonly activeIntents: Map<string, StagedKeyIntent>
  draining: boolean
  drainAgain: boolean
}

export function createStagedKeysState(): StagedKeysState {
  return {
    intents: new Map(),
    baseline: new Map(),
    baselinePending: new Set(),
    baselineFailures: new Set(),
    activeIntents: new Map(),
    draining: false,
    drainAgain: false,
  }
}

/**
 * An empty list WITHDRAWS instead of staging: "no keys" is the state the route is already in, so
 * staging it would only arm a write that changes nothing. The stamps of a known intent are kept: a
 * list that changes after the pane is gone must not restart the grace window, and a list that
 * changes after its route was already declared is still one that route never belonged to.
 */
export function stageKeys(state: StagedKeysState, route: string, drafts: readonly StagedKeyDraft[]): void {
  if (route.length === 0) return
  if (drafts.length === 0) {
    withdrawKeys(state, route)
    return
  }
  const known = state.intents.get(route)
  if (known === undefined) {
    const active = state.activeIntents.get(route)
    state.intents.set(route, {
      drafts: [...drafts],
      landed: active?.landed ?? [],
      revision: 0,
      declaredBefore: state.baseline.get(route),
      attempts: 0,
    })
    if (state.draining) state.drainAgain = true
    return
  }
  if (sameDrafts(known.drafts, drafts)) return
  known.drafts = [...drafts]
  known.revision += 1
  known.baselineMissing = false
  if (state.draining) state.drainAgain = true
}

function sameDrafts(left: readonly StagedKeyDraft[], right: readonly StagedKeyDraft[]): boolean {
  return left.length === right.length && left.every((draft, index) => {
    const next = right[index]
    return next !== undefined
      && draft.ref === next.ref
      && draft.value === next.value
      && draft.alias === next.alias
      && draft.protocol === next.protocol
      && draft.enabled === next.enabled
  })
}

export function withdrawKeys(state: StagedKeysState, route: string): void {
  state.intents.delete(route)
  if (state.draining) state.drainAgain = true
}

/**
 * Mark one route's drafts as orphaned: the pane that staged them is gone and the card's own 保存 has
 * already been pressed or will never be.
 */
export function releaseKeys(state: StagedKeysState, route: string): void {
  const known = state.intents.get(route)
  if (known === undefined) return
  known.releasedAt = Date.now()
}

export function markKeysRouteBaseline(state: StagedKeysState, route: string, declared: boolean): void {
  if (route.length === 0) return
  // The first successful answer belongs to the card's pre-save decision; later
  // reads must not replace it with a route declaration created by this card.
  if (!state.baseline.has(route)) state.baseline.set(route, declared)
  state.baselinePending.delete(route)
  state.baselineFailures.delete(route)
  const known = state.intents.get(route)
  if (known !== undefined) {
    known.declaredBefore = state.baseline.get(route)
    known.baselineMissing = false
  }
  if (state.draining) state.drainAgain = true
}

export function beginKeysRouteBaseline(state: StagedKeysState, route: string): boolean {
  if (!needsKeysRouteBaseline(state, route)) return false
  state.baselinePending.add(route)
  return true
}

export function failKeysRouteBaseline(state: StagedKeysState, route: string): void {
  state.baselinePending.delete(route)
  if (!state.baseline.has(route)) state.baselineFailures.add(route)
  if (state.draining) state.drainAgain = true
}

export function needsKeysRouteBaseline(state: StagedKeysState, route: string): boolean {
  return route.length > 0
    && !state.baseline.has(route)
    && !state.baselinePending.has(route)
    && !state.baselineFailures.has(route)
}

/**
 * Runs on the debounced scan, beside the headers drain, which is the only place that already does
 * wire work. Each intent lands in two phases — every value first, then each row's protocol pin and
 * switch-off — because the host refuses to switch off the last enabled key, and a switch-off on
 * the FIRST key would race the second one's arrival. Which drafts have already landed is
 * remembered between passes, so a pass that fails half-way resumes without re-adding what the host
 * already stored. caller keeps the scan coming while that is non-zero.
 */
export async function flushStagedKeys(
  state: StagedKeysState,
  api: RemoteApi,
  client: KeyManagerClient,
): Promise<number> {
  if (state.draining) return waitingCount(state)
  if (state.intents.size === 0) return 0
  state.draining = true
  try {
    do {
      state.drainAgain = false
      const join = await describeNamespace(api)
      // The mirror can lag a write, so confirm a missing route against the document.
      let wire: Awaited<ReturnType<typeof describeNamespace>> | undefined
      const declaredNow = async (route: string): Promise<boolean> => {
        if (routeIsDeclared(join.namespace, route)) return true
        wire ??= await describeNamespace(api, { fresh: true })
        return routeIsDeclared(wire.namespace, route)
      }
      const now = Date.now()
      for (const [route, intent] of Array.from(state.intents)) {
        if (state.intents.get(route) !== intent) continue
        const revision = intent.revision
        state.activeIntents.set(route, intent)
        try {
          if (intent.declaredBefore === undefined) {
            if (state.baselinePending.has(route)) {
              if (intent.releasedAt !== undefined && now - intent.releasedAt > RELEASE_GRACE_MS) {
                state.intents.delete(route)
                console.error('[bre] deferred api keys: the pre-save baseline timed out; refusing to write held keys:', route)
              }
              continue
            }
            if (state.baselineFailures.has(route)) {
              // A retry may record a route as new only while it is still absent.
              // If it is present, that may be this card's save, so ownership is unknown.
              const exists = await declaredNow(route)
              if (state.intents.get(route) !== intent) continue
              if (intent.revision !== revision || intent.declaredBefore !== undefined) {
                state.drainAgain = true
                continue
              }
              if (!exists) {
                markKeysRouteBaseline(state, route, false)
                if (intent.releasedAt !== undefined && now - intent.releasedAt > RELEASE_GRACE_MS) {
                  state.intents.delete(route)
                  console.info('[bre] deferred api keys: gave up on drafts whose card closed first:', route)
                }
              } else {
                intent.baselineMissing = true
                if (intent.noted !== true) {
                  intent.noted = true
                  console.error('[bre] deferred api keys: the pre-save baseline failed and this route now exists; refusing to guess ownership:', route)
                }
                if (intent.releasedAt !== undefined && now - intent.releasedAt > RELEASE_GRACE_MS) {
                  state.intents.delete(route)
                  console.error('[bre] deferred api keys: the pre-save baseline remained unknown; refusing to write held keys:', route)
                }
              }
              continue
            }
            intent.baselineMissing = true
            if (intent.noted !== true) {
              intent.noted = true
              console.error('[bre] deferred api keys: no pre-save baseline is available; refusing to write held keys:', route)
            }
            if (intent.releasedAt !== undefined && now - intent.releasedAt > RELEASE_GRACE_MS) {
              state.intents.delete(route)
            }
            continue
          }
          if (intent.declaredBefore) {
            // This route belonged to an existing provider before the card opened.
            state.intents.delete(route)
            continue
          }
          const exists = await declaredNow(route)
          if (state.intents.get(route) !== intent) continue
          if (intent.revision !== revision) {
            state.drainAgain = true
            continue
          }
          if (!exists) {
            if (intent.releasedAt !== undefined && now - intent.releasedAt > RELEASE_GRACE_MS) {
              state.intents.delete(route)
              console.info('[bre] deferred api keys: gave up on drafts whose card closed first:', route)
            }
            continue
          }
          const landed = await drainIntent(state, route, intent, client)
          if (state.intents.get(route) !== intent || intent.revision !== revision) continue
          if (landed) {
            state.intents.delete(route)
            console.info('[bre] deferred api keys: the route is declared, saved the held key list:', route)
          }
        } finally {
          if (state.activeIntents.get(route) === intent) state.activeIntents.delete(route)
        }
      }
    } while (state.drainAgain && state.intents.size > 0)
  } catch (error) {
    // A scan that cannot read settings must not cost the session its held drafts.
    console.error('[bre] deferred api keys: could not read the settings document:', error)
  } finally {
    state.draining = false
  }
  return waitingCount(state)
}

async function drainIntent(
  state: StagedKeysState,
  route: string,
  intent: StagedKeyIntent,
  client: KeyManagerClient,
): Promise<boolean> {
  const revision = intent.revision
  const drafts = [...intent.drafts]
  let failed = false
  let progressed = false
  const stopIfStale = (): boolean => {
    if (state.intents.get(route) !== intent) return true
    if (intent.revision !== revision) {
      state.drainAgain = true
      return true
    }
    return false
  }
  const refuse = (): void => {
    failed = true
    intent.attempts += 1
  }

  // Phase one: all values and aliases land before any key is switched off.
  for (const draft of drafts) {
    if (stopIfStale()) return false
    let landing = intent.landed.find(entry => entry.ref === draft.ref)
    if (landing === undefined) {
      const answer = await client.add(route, draft.value, draft.alias)
      if (!answer.ok) {
        if (stopIfStale()) return false
        refuse()
        break
      }
      const explicitRef = answer.addedRef !== undefined
        && answer.entries.some(entry => entry.ref === answer.addedRef)
        ? answer.addedRef
        : undefined
      const hostRef = explicitRef ?? answer.entries.map(entry => entry.ref).find(
        ref => !intent.landed.some(entry => entry.hostRef === ref),
      )
      if (hostRef === undefined) {
        if (stopIfStale()) return false
        refuse()
        break
      }
      const hostEntry = answer.entries.find(entry => entry.ref === hostRef)
      const { alias: _desiredAlias, protocol: _desiredProtocol, ...draftBase } = draft
      landing = {
        ref: draft.ref,
        hostRef,
        draft: {
          ...draftBase,
          ...(hostEntry?.alias === undefined ? {} : { alias: hostEntry.alias }),
          ...(hostEntry?.protocol === undefined ? {} : { protocol: hostEntry.protocol }),
          enabled: hostEntry?.enabled ?? true,
        },
      }
      intent.landed.push(landing)
      progressed = true
      if (stopIfStale()) return false
      continue
    }

    if (landing.draft.value !== draft.value) {
      const answer = await client.replace(route, landing.hostRef, draft.value)
      if (!answer.ok) {
        if (stopIfStale()) return false
        refuse()
        break
      }
      landing.draft = { ...landing.draft, value: draft.value }
      progressed = true
      if (stopIfStale()) return false
    }
    if (landing.draft.alias !== draft.alias) {
      const { alias: _previous, ...rest } = landing.draft
      const answer = await client.rename(route, landing.hostRef, draft.alias)
      if (!answer.ok) {
        if (stopIfStale()) return false
        refuse()
        break
      }
      landing.draft = { ...rest, ...(draft.alias === undefined ? {} : { alias: draft.alias }) }
      progressed = true
      if (stopIfStale()) return false
    }
  }
  if (!failed) {
    // Phase two: apply all protocol pins, then enable before switching anything off.
    for (const draft of drafts) {
      if (stopIfStale()) return false
      const landing = intent.landed.find(entry => entry.ref === draft.ref)
      if (landing === undefined || landing.draft.protocol === draft.protocol) continue
      const answer = await client.setProtocol(route, landing.hostRef, draft.protocol)
      if (!answer.ok) {
        if (stopIfStale()) return false
        refuse()
        break
      }
      const { protocol: _previous, ...rest } = landing.draft
      landing.draft = { ...rest, ...(draft.protocol === undefined ? {} : { protocol: draft.protocol }) }
      progressed = true
      if (stopIfStale()) return false
    }
  }
  if (!failed) {
    for (const enabled of [true, false]) {
      for (const draft of drafts) {
        if (stopIfStale()) return false
        if (draft.enabled !== enabled) continue
        const landing = intent.landed.find(entry => entry.ref === draft.ref)
        if (landing === undefined || landing.draft.enabled === enabled) continue
        const answer = await client.setEnabled(route, landing.hostRef, enabled)
        if (!answer.ok) {
          if (stopIfStale()) return false
          refuse()
          break
        }
        landing.draft = { ...landing.draft, enabled }
        progressed = true
        if (stopIfStale()) return false
      }
      if (failed) break
    }
  }
  if (!failed) {
    intent.attempts = 0
    return !stopIfStale()
  }
  // Progress buys another retry; a pass that only failed counts toward the bound.
  if (progressed) intent.attempts = 0
  if (intent.attempts >= MAX_DRAIN_ATTEMPTS) {
    console.error('[bre] deferred api keys: the write was refused; giving up on the held key list:', route)
    return true
  }
  return false
}

function waitingCount(state: StagedKeysState): number {
  let waiting = 0
  for (const intent of state.intents.values()) {
    if (intent.releasedAt !== undefined) waiting += 1
  }
  return waiting
}

export interface DraftKeyStore {
  drafts: StagedKeyDraft[]
}

type Translator = (key: string, params?: Record<string, string | number>) => string

export interface DraftKeyClientDeps {
  readonly t: Translator
  readonly onChange: (drafts: readonly StagedKeyDraft[]) => void
}

const NO_ENDPOINTS: KeyState['endpoints'] = { openai: null, anthropic: null }

function nextDraftRef(drafts: readonly StagedKeyDraft[]): string {
  const taken = new Set(drafts.map(draft => draft.ref))
  for (let n = 1; n <= 999; n += 1) {
    const candidate = `key-${n}`
    if (!taken.has(candidate)) return candidate
  }
  return `key-${Date.now()}`
}

export function createDraftKeyClient(store: DraftKeyStore, deps: DraftKeyClientDeps): KeyManagerClient {
  const answer = (): KeyState => ({
    ok: true,
    route: '',
    entries: store.drafts.map((draft): KeyRow => ({
      ref: draft.ref,
      ...(draft.alias === undefined ? {} : { alias: draft.alias }),
      enabled: draft.enabled,
      configured: true,
      masked: maskKeyValue(draft.value),
      ...(draft.protocol === undefined ? {} : { protocol: draft.protocol }),
    })),
    endpoints: NO_ENDPOINTS,
  })

  const changed = (addedRef?: string): KeyAnswer => {
    deps.onChange(store.drafts)
    return { ...answer(), ...(addedRef === undefined ? {} : { addedRef }) }
  }

  const findDraft = (ref: string): StagedKeyDraft | undefined =>
    store.drafts.find(draft => draft.ref === ref)

  const replaceAt = (ref: string, next: StagedKeyDraft): KeyAnswer => {
    store.drafts = store.drafts.map(draft => (draft.ref === ref ? next : draft))
    return changed()
  }

  return {
    list: async () => answer(),
    cached: () => answer(),
    add: async (_route, value, alias) => {
      if (!isLegalKeyValue(value)) return { ok: false, error: deps.t('keysAddIllegal') }
      const ref = nextDraftRef(store.drafts)
      store.drafts = [...store.drafts, { ref, value, enabled: true, ...(alias === undefined ? {} : { alias }) }]
      return changed(ref)
    },
    rename: async (_route, ref, alias) => {
      const draft = findDraft(ref)
      if (draft === undefined) return { ok: false }
      // undefined clears the label, so the old key comes OFF the draft.
      const { alias: _previous, ...rest } = draft
      return replaceAt(ref, { ...rest, ...(alias === undefined ? {} : { alias }) })
    },
    replace: async (_route, ref, value) => {
      const draft = findDraft(ref)
      if (draft === undefined || !isLegalKeyValue(value)) return { ok: false, error: deps.t('keysAddIllegal') }
      return replaceAt(ref, { ...draft, value })
    },
    remove: async (_route, ref) => {
      store.drafts = store.drafts.filter(draft => draft.ref !== ref)
      return changed()
    },
    // No route exists to scope a key by: the models the chips would offer are
    // the provider's own, and the provider does not exist yet.
    setScope: async () => answer(),
    setEnabled: async (_route, ref, enabled) => {
      const draft = findDraft(ref)
      if (draft === undefined) return { ok: false }
      // The host's own rule, kept here so the draft cannot stage a list the
      // drain could only half-write: the last enabled key stays on.
      if (!enabled && !store.drafts.some(other => other.ref !== ref && other.enabled)) {
        return { ok: false, error: deps.t('keysLastEnabledOff') }
      }
      return replaceAt(ref, { ...draft, enabled })
    },
    setProtocol: async (_route, ref, protocol) => {
      const draft = findDraft(ref)
      if (draft === undefined) return { ok: false }
      // undefined restores the automatic wire, so the old pin comes OFF the draft.
      const { protocol: _previous, ...rest } = draft
      return replaceAt(ref, { ...rest, ...(protocol === undefined ? {} : { protocol }) })
    },
    setEndpoints: async () => answer(),
    // A draft has no route, so there is nothing to probe; the panel hides the
    // button on a draft list and never asks.
    probe: async () => answer(),
    reveal: async (_route, ref) => findDraft(ref)?.value,
  }
}
