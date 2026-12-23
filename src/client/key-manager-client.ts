/**
 * The browser half's client for the host's API-key manager.
 *
 * Every key fact — which references a provider lists, which label each carries,
 * which models each may serve, and whether the credential store actually holds a
 * value — is host state: the list is the plugin's own index file, the values live
 * in the credential store, and each key's model scope is the `models` field on
 * its index entry. All operations therefore ride ONE same-origin route
 * ({@link KEY_INDEX_PATH}), and the browser half only ever handles references,
 * labels, model ids, booleans and masked previews. It never sees a secret it did
 * not explicitly ask for: a key value is fetched one reference at a time through
 * the existing reveal route, on a click, and is never cached.
 *
 * Keys are listed in preference order, and every key that is switched ON is
 * active: a model reachable through several keys goes to the first one that
 * can serve it, and a model only one key lists sticks to that key. The per-key check on each row
 * ({@link KeyRow.enabled}) switches a key into or out of that pool — off is a
 * pause, not a deletion: the label, scope and protocol pin all stay.
 * A key's model scope is chosen from the models the route already offers
 * (never the provider's whole catalog), so no auto-discovery step is needed.
 *
 * Fails closed. A refused fence, a route that is not in the settings document,
 * a store that cannot be written, a network error — each answers `{ ok: false }`
 * (with the host's own wording when it sent one) and the panel says so; nothing
 * here invents success, and nothing here invents an error message either.
 *
 * @module dsh-model-think-level/client/key-manager-client
 */

import { KEY_INDEX_PATH, PROVIDER_KEY_PATH } from '../constants.js'
import { isRecord } from '../shared.js'
import { isRouteProtocol, type RouteProtocol } from '../key-refs.js'
import { loadKeyList, saveKeyList } from './key-list-store.js'

export interface KeyRow {
  /** Credential reference holding the value. */
  readonly ref: string
  /** Stored label; absent means "show the reference itself". */
  readonly alias?: string
  readonly enabled: boolean
  readonly configured: boolean | null
  readonly masked?: string
  /**
   * The model ids this key serves, picked from the route's own added models. Absent means
   * "unscoped": a catch-all that serves whatever is left.
   */
  readonly models?: readonly string[]
  /**
   * The wire protocol this key pins. Absent means "follow the provider's own protocol". A pinned
   * protocol makes this key speak a different API shape than the rest of the route (e.g. one
   * Anthropic key on an OpenAI route).
   */
  readonly protocol?: RouteProtocol
  /**
   * Whether the key's model scope was written by the probe rather than saved by hand. The panel
   * says so, because every probe rewrites the scope against what each key actually lists — an edit
   * here is honoured until the next sweep.
   */
  readonly auto?: boolean
}

export interface KeyEndpoints {
  readonly openai: string | null
  readonly anthropic: string | null
}

export interface KeyState {
  readonly ok: true
  readonly route: string
  readonly entries: readonly KeyRow[]
  /** The exact reference added or reused by an add operation. */
  readonly addedRef?: string
  /**
   * The models this route actually offers — the universe a key's scope is chosen from (the models
   * already added to the provider, never its whole catalog). Absent when the route declares none
   * yet.
   */
  readonly models?: readonly string[]
  readonly endpoints: KeyEndpoints
  readonly probing?: boolean
}

export interface KeyFailure {
  readonly ok: false
  readonly error?: string
}

export type KeyAnswer = KeyState | KeyFailure

export interface RouteEndpointsAnswer {
  readonly ok: boolean
  readonly endpoints?: { readonly openai: string | null; readonly anthropic: string | null }
}

export interface RouteBalanceAnswer {
  readonly ok: boolean
  readonly endpoint?: string | null
  readonly error?: string
}

export interface KeyListOptions {
  readonly preferCache?: boolean
}

export interface KeyManagerClient {
  list(route: string, options?: KeyListOptions): Promise<KeyAnswer>
  endpoints?(route: string): Promise<RouteEndpointsAnswer>
  balanceEndpoint?(route: string): Promise<RouteBalanceAnswer>
  cached?(route: string): KeyState | undefined
  add(route: string, value: string, alias: string | undefined): Promise<KeyAnswer>
  /** Relabel one listed reference (undefined clears the label). */
  rename(route: string, ref: string, alias: string | undefined): Promise<KeyAnswer>
  replace(route: string, ref: string, value: string): Promise<KeyAnswer>
  /** Forget one listed reference and its value. */
  remove(route: string, ref: string): Promise<KeyAnswer>
  setScope(route: string, ref: string, models: readonly string[] | undefined): Promise<KeyAnswer>
  reorder?(route: string, refs: readonly string[]): Promise<KeyAnswer>
  setEnabled(route: string, ref: string, enabled: boolean): Promise<KeyAnswer>
  setProtocol(route: string, ref: string, protocol: RouteProtocol | undefined): Promise<KeyAnswer>
  setEndpoints(route: string, openai: string | undefined, anthropic: string | undefined): Promise<KeyAnswer>
  /**
   * Kept apart from {@link setEndpoints}: the balance URL is display-only and must survive an
   * address write from another card, just as the addresses must survive a balance edit.
   */
  setBalanceEndpoint?(route: string, endpoint: string): Promise<KeyAnswer>
  probe(route: string): Promise<KeyAnswer>
  reveal(route: string, ref: string): Promise<string | undefined>
}

function messageOf(body: Record<string, unknown>): string | undefined {
  for (const field of ['error', 'message'] as const) {
    const value = body[field]
    if (typeof value === 'string' && value.length > 0) return value
  }
  return undefined
}

function modelsOf(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const models: string[] = []
  for (const model of value) {
    if (typeof model === 'string' && model.length > 0) models.push(model)
  }
  return models
}

function rowOf(value: unknown): KeyRow | undefined {
  if (!isRecord(value)) return undefined
  const ref = value['ref']
  if (typeof ref !== 'string' || ref.length === 0) return undefined
  const alias = value['alias']
  const configured = value['configured']
  const masked = value['masked']
  const models = modelsOf(value['models'])
  const protocol = value['protocol']
  const auto = value['auto']
  return {
    ref,
    ...(typeof alias === 'string' && alias.length > 0 ? { alias } : {}),
    enabled: value['enabled'] !== false,
    configured: typeof configured === 'boolean' ? configured : null,
    ...(typeof masked === 'string' && masked.length > 0 ? { masked } : {}),
    ...(models === undefined ? {} : { models }),
    ...(isRouteProtocol(protocol) ? { protocol } : {}),
    ...(auto === true ? { auto: true } : {}),
  }
}

function stateOf(body: Record<string, unknown>): KeyState | undefined {
  const entries = body['entries']
  if (!Array.isArray(entries)) return undefined
  const rows: KeyRow[] = []
  for (const entry of entries) {
    const row = rowOf(entry)
    if (row !== undefined) rows.push(row)
  }
  const addedRef = body['addedRef']
  const route = body['route']
  const routeModels = modelsOf(body['models'])
  const endpoints = body['endpoints']
  const openai = isRecord(endpoints) && typeof endpoints['openai'] === 'string' ? endpoints['openai'] : null
  const anthropic = isRecord(endpoints) && typeof endpoints['anthropic'] === 'string' ? endpoints['anthropic'] : null
  return {
    ok: true,
    route: typeof route === 'string' ? route : '',
    entries: rows,
    ...(typeof addedRef === 'string' && rows.some(row => row.ref === addedRef) ? { addedRef } : {}),
    ...(routeModels === undefined ? {} : { models: routeModels }),
    ...(body['probing'] === true ? { probing: true } : {}),
    endpoints: { openai, anthropic },
  }
}

async function answerOf(response: Response): Promise<KeyAnswer> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = undefined
  }
  if (!isRecord(body)) return { ok: false }
  if (body['ok'] === true) {
    const state = stateOf(body)
    if (state !== undefined) return state
  }
  const error = messageOf(body)
  return error === undefined ? { ok: false } : { ok: false, error }
}

async function request(route: string, payload?: Record<string, unknown>): Promise<KeyAnswer> {
  const url = `${KEY_INDEX_PATH}?route=${encodeURIComponent(route)}`
  try {
    const response = await fetch(
      url,
      payload === undefined
        ? { method: 'GET', cache: 'no-store', credentials: 'same-origin' }
        : {
            method: 'POST',
            cache: 'no-store',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          },
    )
    return await answerOf(response)
  } catch {
    return { ok: false }
  }
}

interface KeyListCache {
  state?: KeyState
  read?: Promise<KeyAnswer> | undefined
  updatedAt: number
  revision: number
}

/** Only normalised, masked list answers live here; revealed values never do. */
const KEY_LISTS = new Map<string, KeyListCache>()
const KEY_LIST_CACHE_LIMIT = 64
const KEY_LIST_FRESH_MS = 5_000

function listCache(route: string): KeyListCache {
  const known = KEY_LISTS.get(route)
  if (known !== undefined) return known
  if (KEY_LISTS.size >= KEY_LIST_CACHE_LIMIT) {
    const oldest = KEY_LISTS.keys().next().value
    if (oldest !== undefined) KEY_LISTS.delete(oldest)
  }
  const fresh: KeyListCache = { state: loadKeyList(route), updatedAt: 0, revision: 0 }
  KEY_LISTS.set(route, fresh)
  return fresh
}

/**
 * The panel paints this on mount and revalidates in the background, so a re-opened card never
 * waits on a fresh read to show something. Age is deliberately not consulted: a 60-second gate
 * here is what left an expansion past it staring at the loading line for as long as the fresh read
 * took, when the list it painted a minute ago is still the best available answer.
 */
function cachedList(route: string): KeyState | undefined {
  return listCache(route).state
}

function listKeys(route: string, options?: KeyListOptions): Promise<KeyAnswer> {
  const cached = listCache(route)
  const age = Date.now() - cached.updatedAt
  if (options?.preferCache === true && cached.state !== undefined && age >= 0 && age < KEY_LIST_FRESH_MS) {
    return Promise.resolve(cached.state)
  }
  if (cached.read !== undefined) return cached.read
  const revision = cached.revision
  const reading = request(route).then(answer => {
    // A read started before a write must never replace its successful answer.
    if (cached.revision !== revision) return cached.state ?? answer
    if (answer.ok) {
      cached.state = answer
      cached.updatedAt = Date.now()
      saveKeyList(route, answer)
    }
    return answer
  }).finally(() => {
    if (cached.read === reading) cached.read = undefined
  })
  cached.read = reading
  return reading
}

async function changeKeys(route: string, payload: Record<string, unknown>): Promise<KeyAnswer> {
  const cached = listCache(route)
  const revision = ++cached.revision
  cached.read = undefined
  const answer = await request(route, payload)
  if (answer.ok && cached.revision === revision) {
    cached.revision += 1
    cached.read = undefined
    cached.state = answer
    cached.updatedAt = Date.now()
    saveKeyList(route, answer)
  }
  return answer
}

async function routeEndpoints(route: string): Promise<RouteEndpointsAnswer> {
  try {
    const response = await fetch(
      `${KEY_INDEX_PATH}?route=${encodeURIComponent(route)}&op=endpoints`,
      { method: 'GET', cache: 'no-store', credentials: 'same-origin' },
    )
    if (!response.ok) return { ok: false }
    const body: unknown = await response.json().catch(() => undefined)
    if (!isRecord(body) || body['ok'] !== true) return { ok: false }
    const endpoints = body['endpoints']
    if (!isRecord(endpoints)) return { ok: true }
    return {
      ok: true,
      endpoints: {
        openai: typeof endpoints['openai'] === 'string' ? endpoints['openai'] : null,
        anthropic: typeof endpoints['anthropic'] === 'string' ? endpoints['anthropic'] : null,
      },
    }
  } catch {
    return { ok: false }
  }
}

async function routeBalance(route: string): Promise<RouteBalanceAnswer> {
  try {
    const response = await fetch(
      `${KEY_INDEX_PATH}?route=${encodeURIComponent(route)}&op=balance`,
      { method: 'GET', cache: 'no-store', credentials: 'same-origin' },
    )
    const body: unknown = await response.json().catch(() => undefined)
    if (!isRecord(body) || body['ok'] !== true) {
      const error = isRecord(body) ? messageOf(body) : undefined
      return error === undefined ? { ok: false } : { ok: false, error }
    }
    const endpoint = body['endpoint']
    return { ok: true, endpoint: typeof endpoint === 'string' && endpoint.length > 0 ? endpoint : null }
  } catch {
    return { ok: false }
  }
}

export const httpKeyManagerClient: KeyManagerClient = {
  list: listKeys,
  endpoints: routeEndpoints,
  balanceEndpoint: routeBalance,
  cached: cachedList,
  add: (route, value, alias) => changeKeys(route, { op: 'add', value, ...(alias === undefined ? {} : { alias }) }),
  rename: (route, ref, alias) => changeKeys(route, { op: 'rename', ref, ...(alias === undefined ? {} : { alias }) }),
  remove: (route, ref) => changeKeys(route, { op: 'remove', ref }),
  replace: (route, ref, value) => changeKeys(route, { op: 'value', ref, value }),
  setScope: (route, ref, models) =>
    changeKeys(route, { op: 'scope', ref, ...(models === undefined ? {} : { models }) }),
  reorder: (route, refs) => changeKeys(route, { op: 'reorder', refs }),
  setEnabled: (route, ref, enabled) => changeKeys(route, { op: 'enable', ref, enabled }),
  setProtocol: (route, ref, protocol) =>
    changeKeys(route, { op: 'protocol', ref, ...(protocol === undefined ? {} : { protocol }) }),
  setEndpoints: (route, openai, anthropic) =>
    changeKeys(route, { op: 'endpoints', openai: openai ?? '', anthropic: anthropic ?? '' }),
  setBalanceEndpoint: (route, endpoint) => changeKeys(route, { op: 'balance', endpoint }),
  probe: route => changeKeys(route, { op: 'probe' }),
  async reveal(route, ref) {
    try {
      const response = await fetch(
        `${PROVIDER_KEY_PATH}?route=${encodeURIComponent(route)}&ref=${encodeURIComponent(ref)}`,
        {
          method: 'GET',
          // A secret must not sit in the HTTP cache.
          cache: 'no-store',
          credentials: 'same-origin',
        },
      )
      if (!response.ok) return undefined
      const body = (await response.json()) as { ok?: unknown; key?: unknown }
      if (!isRecord(body) || body['ok'] !== true) return undefined
      const key = body['key']
      return typeof key === 'string' && key.length > 0 ? key : undefined
    } catch {
      return undefined
    }
  },
}
