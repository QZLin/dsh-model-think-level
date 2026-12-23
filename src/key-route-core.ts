/**
 * The pure half of multi-key routing: given the ordered keys a provider route
 * may authenticate with and the model a request names, decide WHICH key signs
 * the request.
 *
 * Routing rules:
 *  - Keys are listed in preference order; index 0 is the default.
 *  - A model reachable through several keys goes to the FIRST key that can
 *    serve it.
 *  - A model only one key can serve sticks to that key.
 *  - Each request is signed and sent once with the chosen key (no automatic
 *    failover or cooldown).
 *
 * "Can serve" is read from TWO different kinds of knowledge, which are never
 * mixed up:
 *  - an ASSIGNMENT ({@link KeyCandidate.models}): the user's own scope. A scope
 *    that lists the model can serve it; a scope that does not is an exact
 *    denial; an UNSCOPED key is a catch-all that serves whatever is left
 *    (the state before a key has been scoped, and the way a user says "this
 *    key takes whatever is left");
 *  - an OBSERVATION ({@link ServingKnowledge}): what each key's `/models`
 *    listing advertised the last time it answered. Keys on one route can sit
 *    in different upstream groups, so "key B lists this model, key A does not"
 *    is a real fact about the pair — but only when a sibling DOES list it: a
 *    failed listing is not an empty one, and a key nobody probed stays a
 *    candidate. This is the case a per-key scope cannot express, because the
 *    user never assigned anything and the first key is a catch-all.
 *
 * Eligible keys keep their list order, so the "both can serve -> first key"
 * and "only one can -> that key" rules both fall out of a single filter. If NO
 * key is eligible (a stale or empty scope across the board), every key is
 * returned as a last resort so a wrong scope can never strand a model the
 * first key could in fact reach.
 *
 * This module performs no I/O and knows nothing about credentials: the host
 * fills in each candidate's `value`, and the wire seam consumes the answer.
 *
 * On top of the model scope, two further signals decide the dispatch order:
 *
 *  - WIRE FIT: a key is ranked by how much translation the model needs (its own
 *    family first, the route's default second, a different vendor's family
 *    last), so a claude model on an OpenAI-speaking route reaches a key that
 *    can speak the Anthropic wire before paying for a translated round trip.
 *    A key PINNED to a protocol always speaks it; an UNPINNED key is automatic
 *    ({@link autoWireOf}) — it speaks the model family's own wire against that
 *    family's address when the key carries one, and the route's default
 *    otherwise;
 *  - HONOUR: a pin that crosses wire families without that family's endpoint
 *    cannot re-dispatch, so it trails the keys that can (it is never dropped: a
 *    lone key must still sign the request).
 *
 * The wire seam alone ranks by wire, because only it can act on a pin.
 *
 * @module dsh-model-think-level/key-route-core
 */

import { endpointFamilyOf, type EndpointFamily, type RouteProtocol } from './key-refs.js'

export interface KeyCandidate {
  /** Stable credential reference (for diagnostics and de-duplication). */
  readonly ref: string
  readonly value: string
  readonly models?: readonly string[]
  /**
   * The wire protocol this key must speak, when it is pinned to one. `undefined` means AUTOMATIC:
   * the request speaks whichever wire the model's own family names — an Anthropic-family endpoint
   * for claude models, the route's default for everything else — as far as the key carries that
   * family's address in {@link endpoints}. A concrete value makes the wire seam re-dispatch the
   * request through that protocol's API implementation (a true protocol switch), using {@link
   * endpoint}.
   */
  readonly protocol?: RouteProtocol
  readonly endpoint?: string
  readonly endpoints?: Readonly<Partial<Record<EndpointFamily, string>>>
}

/**
 * A listing says what an account's upstream group actually carries; an assignment says what the
 * user ordered. They answer different questions, so they travel separately: an assignment always
 * wins, and an observation only decides between keys the user left unscoped.
 */
export interface ServingKnowledge {
  /**
   * Each reference's last successful listing: the model ids that key's
   * `/models` answer advertised. A reference with NO entry never answered and
   * is therefore unknown — never "serves nothing", because a failed listing must
   * not be read as an empty one.
   */
  readonly listed: ReadonlyMap<string, readonly string[]>
}

export function canServe(key: KeyCandidate, model: string | undefined, knowledge?: ServingKnowledge): boolean {
  // An unknown model (the body was unreadable) cannot be used to exclude any
  // key, so every key stays eligible and list order alone decides.
  if (model === undefined) return true
  const models = key.models
  // The user's assignment is the authority: it excludes a model exactly the way
  // it includes one.
  if (models !== undefined) return models.includes(model)
  // An unscoped key is a catch-all until something observes otherwise.
  if (knowledge === undefined) return true
  const listed = knowledge.listed.get(key.ref)
  // Never probed: unknown, so it keeps the benefit of the doubt.
  if (listed === undefined) return true
  if (listed.includes(model)) return true
  // This key's listing does not name the model. That is only evidence of a
  // refusal when a SIBLING key's listing does name it: several keys of one route
  // can sit in different upstream groups, and "key B carries it, key A does not"
  // is exactly the pair this rule exists for. When nobody lists it, no
  // observation is decisive and the key stays a candidate.
  for (const [ref, other] of knowledge.listed) {
    if (ref !== key.ref && other.includes(model)) return false
  }
  return true
}

/**
 * Order the keys that may sign a request for `model`, most-preferred first.
 *
 * Eligible keys retain their list order. Scopes and observations constrain
 * capability, never priority. If no scope claims a model, retry the enabled
 * pool in list order so stale catalogs do not strand custom model aliases.
 * @param keys - the route's keys in preference order (may be empty).
 * @param model - the model id the request names, or undefined when unknown.
 * @param knowledge - what the route's keys were last observed serving.
 * @returns the ordered candidates to try.
 */
export function keysForModel(
  keys: readonly KeyCandidate[],
  model: string | undefined,
  knowledge?: ServingKnowledge,
): KeyCandidate[] {
  if (model === undefined) return [...keys]
  const eligible = keys.filter(key => canServe(key, model, knowledge))
  if (eligible.length === 0) return [...keys]
  return eligible

}

export type WireFamily = 'anthropic' | 'openai'

export function wireFamilyOf(protocol: RouteProtocol): WireFamily {
  if (protocol === 'anthropic-messages') return 'anthropic'
  return 'openai'
}

const ANTHROPIC_MODEL_ID = /(?:^|[/:._-])(?:claude|anthropic)(?:$|[/:._-])/i
const OPENAI_MODEL_ID = /(?:^|[/:._-])(?:gpt|chatgpt|codex)(?:$|[/:._-])|(?:^|[/:._-])o[1-9](?:$|[/:._-])/i

export function modelWireFamily(modelId: string | undefined): WireFamily | undefined {
  if (modelId === undefined) return undefined
  if (ANTHROPIC_MODEL_ID.test(modelId)) return 'anthropic'
  if (OPENAI_MODEL_ID.test(modelId)) return 'openai'
  return undefined
}

export function modelWireHint(modelId: string | undefined): RouteProtocol | undefined {
  const family = modelWireFamily(modelId)
  if (family === 'anthropic') return 'anthropic-messages'
  return undefined
}

/**
 * The model's own family decides: a claude id speaks the Anthropic wire against the Anthropic
 * address — but only when the key actually carries that family's address; any other model (or a
 * family the route itself serves) keeps the route's default wire, which is the one dispatch that
 * always works.
 */
export function autoWireOf(
  candidate: Pick<KeyCandidate, 'endpoints'>,
  api: RouteProtocol,
  model: string | undefined,
): RouteProtocol {
  if (model === undefined) return api
  const family = modelWireFamily(model)
  // The route's own family has no separate address to switch to; the OpenAI
  // family has two wires and no id can single one out, so both stay on `api`.
  if (family === undefined || family === endpointFamilyOf(api)) return api
  if (candidate.endpoints?.[family] === undefined) return api
  return family === 'anthropic' ? 'anthropic-messages'
    : 'openai-completions'
}

/**
 * An unpinned key resolves automatically per model ({@link autoWireOf}). A pin is honoured when it
 * names the route's own family (a same-family switch needs no other address) or when it carries
 * the endpoint of its family, which is what lets a true protocol switch happen. A cross-family pin
 * with no endpoint cannot be honoured — the route's base URL carries the route family's paths — so
 * the key still signs on the route's own wire rather than being sent to an address it does not
 * own.
 */
export function wireOf(
  candidate: KeyCandidate,
  api: RouteProtocol,
  model?: string | undefined,
): RouteProtocol {
  const pinned = candidate.protocol
  if (pinned === undefined) return autoWireOf(candidate, api, model)
  const crossesFamilies = endpointFamilyOf(pinned) !== endpointFamilyOf(api)
  return crossesFamilies && candidate.endpoint === undefined ? api : pinned
}

export function isHonoured(candidate: KeyCandidate, api: RouteProtocol): boolean {
  const pinned = candidate.protocol
  if (pinned === undefined) return true
  return endpointFamilyOf(pinned) === endpointFamilyOf(api) || candidate.endpoint !== undefined
}

export type WireFit = 0 | 1 | 2

export function protocolFit(
  candidate: KeyCandidate,
  api: RouteProtocol,
  modelId: string | undefined,
): WireFit {
  const wire = wireOf(candidate, api, modelId)
  const keyFamily = wireFamilyOf(wire)
  const targetFamily = modelWireFamily(modelId) ?? wireFamilyOf(api)
  if (keyFamily !== targetFamily) return 2
  // The route's own wire is the request the caller already made: nothing moves.
  if (wire === api) return 0
  return wire === modelWireHint(modelId) ? 0 : 1
}

function partition<T>(items: readonly T[], keep: (item: T) => boolean): T[] {
  const first: T[] = []
  const rest: T[] = []
  for (const item of items) (keep(item) ? first : rest).push(item)
  return [...first, ...rest]
}

/**
 * Order keys by wire fit alone, keeping list order inside each rank.
 *
 * A model whose family no key shares leaves every key at the same rank, so the
 * caller's order survives untouched: ranking can reorder, never drop.
 * @param candidates - the route's keys in preference order.
 * @param api - the protocol the route speaks.
 * @param modelId - the model id the request names, or undefined.
 * @returns a new array, stable within each rank.
 */
export function sortByFit(
  candidates: readonly KeyCandidate[],
  api: RouteProtocol,
  modelId: string | undefined,
): KeyCandidate[] {
  return candidates
    .map(candidate => ({ candidate, fit: protocolFit(candidate, api, modelId) }))
    .sort((a, b) => a.fit - b.fit)
    .map(entry => entry.candidate)
}

export interface PlannedKey {
  readonly candidate: KeyCandidate
  readonly wire: RouteProtocol
  readonly fit: WireFit
  readonly honoured: boolean
}

export interface KeyPlan {
  readonly ordered: readonly KeyCandidate[]
  readonly entries: readonly PlannedKey[]
  readonly pool: readonly KeyCandidate[]
  readonly aside: readonly KeyCandidate[]
  readonly wire: RouteProtocol | undefined
}

export interface PlanOptions {
  readonly api: RouteProtocol
  readonly model?: string
}

/**
 * Decide which key and wire the wire seam dispatches for one request:
 *  1. wire fit — least translation first ({@link protocolFit});
 *  2. honour — keys whose pin can be dispatched before keys that cannot;
 *  3. pooling — the starting wire's keys first, other wires appended after them.
 * @param candidates - the keys the resolver returned, in preference order.
 * @param options - the route's wire and the model.
 * @returns the ranked plan; `ordered[0]` is the key that signs the request.
 */
export function planKeys(candidates: readonly KeyCandidate[], options: PlanOptions): KeyPlan {
  const api = options.api
  const model = options.model
  const entries = candidates.map((candidate): PlannedKey => ({
    candidate,
    wire: wireOf(candidate, api, model),
    fit: protocolFit(candidate, api, model),
    honoured: isHonoured(candidate, api),
  }))
  const byFit = [...entries].sort((a, b) => a.fit - b.fit)
  const byHonour = partition(byFit, entry => entry.honoured)
  const poolWire = byHonour.find(entry => entry.honoured)?.wire
  const pool = byHonour.filter(entry => entry.honoured && entry.wire === poolWire)
  const aside = byHonour.filter(entry => !(entry.honoured && entry.wire === poolWire))
  const ordered = [...pool, ...aside]
  return {
    ordered: ordered.map(entry => entry.candidate),
    entries: ordered,
    pool: pool.map(entry => entry.candidate),
    aside: aside.map(entry => entry.candidate),
    wire: ordered[0]?.wire,
  }
}

export interface PlannedKeyTrace {
  readonly ref: string
  readonly wire: RouteProtocol
  readonly fit: WireFit
  readonly honoured: boolean
}

export interface RoutePlanTrace {
  readonly at: number
  readonly route: string
  readonly model: string | undefined
  readonly wire: RouteProtocol | undefined
  readonly keys: readonly PlannedKeyTrace[]
}

const PLAN_TRACE_LIMIT = 16
const planTraces: RoutePlanTrace[] = []

/**
 * Remember a plan for diagnostics. Only references and ranks are kept — never a key value —
 * because the probe route prints these entries to the browser.
 */
export function recordRoutePlan(
  route: string,
  plan: KeyPlan,
  options?: { readonly model?: string; readonly now?: number },
): void {
  planTraces.push({
    at: options?.now ?? Date.now(),
    route,
    model: options?.model,
    wire: plan.wire,
    keys: plan.entries.map(entry => ({
      ref: entry.candidate.ref,
      wire: entry.wire,
      fit: entry.fit,
      honoured: entry.honoured,
    })),
  })
  if (planTraces.length > PLAN_TRACE_LIMIT) planTraces.splice(0, planTraces.length - PLAN_TRACE_LIMIT)
}

export function readRoutePlans(limit = PLAN_TRACE_LIMIT): readonly RoutePlanTrace[] {
  return planTraces.slice(Math.max(0, planTraces.length - limit))
}

export function resetRoutePlans(): void {
  planTraces.length = 0
}

/**
 * pi-ai's provider has ALREADY set the auth header from the route's configured key by the time a
 * request reaches the fetch seam; this only swaps the value so the chosen key takes effect without
 * re-deriving the scheme. If neither header is present (a transport that auths elsewhere), a
 * Bearer `authorization` is added. The opposite scheme's header is cleared so two credentials can
 * never ride along together.
 */
export function applyKeyToHeaders(headers: Headers, value: string): void {
  const usesGoogle = headers.has('x-goog-api-key')
  const usesApiKey = headers.has('x-api-key')
  const usesBearer = headers.has('authorization')
  if (usesGoogle) headers.set('x-goog-api-key', value)
  if (usesApiKey) headers.set('x-api-key', value)
  if (usesBearer) headers.set('authorization', `Bearer ${value}`)
  // A request that carried no credential header at all: default to Bearer.
  if (!usesGoogle && !usesApiKey && !usesBearer) headers.set('authorization', `Bearer ${value}`)
  // Never let another scheme's (stale) credential linger. A request that named
  // the google scheme carries the only credential that scheme understands, so
  // the other two are cleared together; otherwise an api-key outranks a Bearer.
  if (usesGoogle) {
    headers.delete('authorization')
    headers.delete('x-api-key')
  } else if (usesApiKey && usesBearer) {
    headers.delete('authorization')
  }
}

const AUTH_HEADERS = ['authorization', 'x-api-key', 'x-goog-api-key'] as const

export const CREDENTIAL_HEADERS: readonly string[] = AUTH_HEADERS

/**
 * Marker the wire seam (headers-pi-ai) stamps on requests it dispatched: it
 * chose that request's key, wire protocol and endpoint, so the fetch seam
 * (headers-fetch) must apply only its header patch and leave the signature and
 * the failover alone — the two seams rank keys differently on purpose, and a
 * re-signing fetch layer would put a different key's credential on a body
 * encoded for the wire seam's choice. Carries a constant value only (never a
 * reference or secret) and is stripped before the request leaves the fetch
 * wrapper.
 */
export const WIRE_DISPATCH_HEADER = 'x-dsh-model-think-level-wire'
